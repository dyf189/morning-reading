import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  PBKDF2_DEFAULT_ITERATIONS,
  PBKDF2_MAX_ITERATIONS,
  clearSessionCookie,
  hashPassword,
  makeSessionCookie,
  openSession,
  parsePasswordHash,
  pbkdf2MaxIterations,
  readCookie,
  sealSession,
  sessionTtlMinutes,
  verifyPassword,
} from "../src/auth.js";

test("密码哈希为 pbkdf2$迭代$salt$hash 且可校验", async () => {
  const password = randomBytes(32).toString("base64url");
  const stored = await hashPassword(password, 5000);

  assert.match(stored, /^pbkdf2\$5000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  const parsed = parsePasswordHash(stored);
  assert.ok(parsed);
  assert.equal(parsed.iterations, 5000);
  assert.equal(parsed.salt.length, 16);
  assert.equal(parsed.hash.length, 32);

  const good = await verifyPassword(password, stored);
  assert.equal(good.ok, true);
  assert.equal(good.iterations, 5000);

  const bad = await verifyPassword(`${password}x`, stored);
  assert.equal(bad.ok, false);
});

test("哈希格式、长度和运行时迭代上限校验", async () => {
  const password = randomBytes(32).toString("base64url");
  const stored = await hashPassword(password, 5000);
  const [algorithm, iterations, salt, hash] = stored.split("$");

  assert.equal(parsePasswordHash(stored)?.iterations, 5000);
  assert.equal(parsePasswordHash(`${algorithm}$1000$${salt}$${hash}`)?.iterations, 1000);
  assert.equal(parsePasswordHash(`${algorithm}$999$${salt}$${hash}`), null);
  assert.equal(parsePasswordHash(stored.replace(algorithm, "scrypt")), null);
  assert.equal(parsePasswordHash(`${stored}$extra`), null);
  assert.equal(parsePasswordHash("not-a-hash"), null);

  const capped = await verifyPassword(password, stored, 4999);
  assert.equal(capped.ok, false);
  assert.equal(capped.iterations, 5000);
});

test("默认迭代次数与官方免费版 CPU 限制下的保守默认值一致", () => {
  assert.equal(PBKDF2_DEFAULT_ITERATIONS, 5000);
  assert.equal(PBKDF2_MAX_ITERATIONS, 5000);
  assert.equal(pbkdf2MaxIterations({}), 5000);
  assert.equal(pbkdf2MaxIterations({ PBKDF2_MAX_ITERATIONS: "1000" }), 1000);
  assert.equal(pbkdf2MaxIterations({ PBKDF2_MAX_ITERATIONS: "999999" }), 5000);
});

test("AES-GCM 会话可往返，篡改和错误密钥均失败", async () => {
  const secret = randomBytes(32).toString("base64url");
  const payload = {
    v: 1,
    tid: 7,
    sub: "liu",
    name: "刘老师",
    sv: 3,
    iat: 1760000000,
    exp: 1760001800,
  };

  const token = await sealSession(payload, secret);
  assert.match(token, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(await openSession(token, secret), payload);

  // 翻转密文标签首字符：末位字符可能只影响 base64 填充位，改末位未必改变解码后的字节。
  const [version, iv, tag] = token.split(".");
  const tampered = `${version}.${iv}.${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
  assert.equal(await openSession(tampered, secret), null);
  assert.equal(await openSession(token, randomBytes(32).toString("base64url")), null);
  assert.equal(await openSession(`v2${token.slice(2)}`, secret), null);
  assert.equal(await openSession("", secret), null);
});

test("Cookie 属性与读取", () => {
  const request = new Request("https://example.workers.dev/", {
    headers: { Cookie: "other=1; zaodu_session=abc.def.ghi" },
  });
  assert.equal(readCookie(request, "zaodu_session"), "abc.def.ghi");
  assert.equal(readCookie(request, "missing"), null);

  const cookie = makeSessionCookie("abc.def.ghi", 1800, true);
  assert.match(cookie, /^zaodu_session=abc\.def\.ghi;/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=1800/);
  assert.match(cookie, /Secure/);

  const localCookie = makeSessionCookie("abc.def.ghi", 1800, false);
  assert.doesNotMatch(localCookie, /Secure/);

  const cleared = clearSessionCookie(true);
  assert.match(cleared, /^zaodu_session=;/);
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /Secure/);
  assert.match(cleared, /HttpOnly/);
});

test("会话时长限制在 5-60 分钟", () => {
  assert.equal(sessionTtlMinutes({}), 30);
  assert.equal(sessionTtlMinutes({ SESSION_TTL_MINUTES: "45" }), 45);
  assert.equal(sessionTtlMinutes({ SESSION_TTL_MINUTES: "999" }), 60);
  assert.equal(sessionTtlMinutes({ SESSION_TTL_MINUTES: "1" }), 5);
  assert.equal(sessionTtlMinutes({ SESSION_TTL_MINUTES: "abc" }), 30);
});
