/**
 * 认证相关的纯加密/编解码工具。
 * 不访问 D1、不依赖 Node.js API，可直接在 Workers 和 Node 22 测试中运行。
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const SESSION_COOKIE = "zaodu_session";
export const PBKDF2_ALGORITHM = "SHA-256";
// 默认 5,000 次是在免费版 10ms CPU 限制下的保守取值。
// 2026-12-17 线上 tail 实测：5k 的 CPU 时间为 2-6ms，10k 最高 9ms、20k 单次 8ms；
// 为保留至少约 3-4ms 余量，最终上限固定为 5,000。以后如需复测更高值，
// 必须同时临时提高这里的常量、Worker 的 PBKDF2_MAX_ITERATIONS 并重新实测。
// 密码由 256 位随机数生成；只有 5,000 次仍触发 CPU 限流时，才考虑降到 1,000。
export const PBKDF2_DEFAULT_ITERATIONS = 5000;
export const PBKDF2_MIN_ITERATIONS = 1000;
export const PBKDF2_MAX_ITERATIONS = 5000;
export const SESSION_TTL_DEFAULT_MINUTES = 30;
export const SESSION_TTL_MAX_MINUTES = 60;

const SESSION_AAD = encoder.encode("zaodu-session-v1");
const SESSION_VERSION = 1;

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("invalid base64url");
  }
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * PBKDF2 参数校验。哈希格式：pbkdf2$迭代次数$salt(base64url)$hash(base64url)
 * 固定使用 HMAC-SHA-256、16 字节 salt、32 字节输出。
 */
export function parsePasswordHash(stored) {
  if (typeof stored !== "string") return null;
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2" || !/^\d+$/.test(parts[1])) {
    return null;
  }
  const iterations = Number(parts[1]);
  if (!Number.isSafeInteger(iterations) || iterations < 1000) return null;

  try {
    const salt = base64UrlToBytes(parts[2]);
    const hash = base64UrlToBytes(parts[3]);
    if (salt.length !== 16 || hash.length !== 32) return null;
    return { iterations, salt, hash };
  } catch {
    return null;
  }
}

export async function hashPassword(password, iterations = PBKDF2_DEFAULT_ITERATIONS, salt = null) {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("password must be a non-empty string");
  }
  if (!Number.isSafeInteger(iterations) || iterations < PBKDF2_MIN_ITERATIONS || iterations > PBKDF2_MAX_ITERATIONS) {
    throw new Error(`iterations must be between ${PBKDF2_MIN_ITERATIONS} and ${PBKDF2_MAX_ITERATIONS}`);
  }
  const saltBytes = salt || crypto.getRandomValues(new Uint8Array(16));
  if (saltBytes.length !== 16) throw new Error("salt must be 16 bytes");

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: PBKDF2_ALGORITHM, salt: saltBytes, iterations },
      keyMaterial,
      256,
    ),
  );

  return `pbkdf2$${iterations}$${bytesToBase64Url(saltBytes)}$${bytesToBase64Url(derived)}`;
}

/**
 * 返回 { ok, iterations, durationMs }，durationMs 仅用于登录耗时日志。
 */
export async function verifyPassword(password, stored, maxIterations = PBKDF2_MAX_ITERATIONS) {
  if (typeof password !== "string" || password.length === 0) {
    return { ok: false, iterations: null, durationMs: 0 };
  }
  const parsed = parsePasswordHash(stored);
  if (!parsed || parsed.iterations > maxIterations) {
    return { ok: false, iterations: parsed?.iterations ?? null, durationMs: 0 };
  }

  const startedAt = performance.now();
  try {
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const actual = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: PBKDF2_ALGORITHM, salt: parsed.salt, iterations: parsed.iterations },
        keyMaterial,
        256,
      ),
    );
    return {
      ok: timingSafeEqualBytes(actual, parsed.hash),
      iterations: parsed.iterations,
      durationMs: performance.now() - startedAt,
    };
  } catch {
    return { ok: false, iterations: parsed.iterations, durationMs: performance.now() - startedAt };
  }
}

function validateSecret(secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters");
  }
}

// 同一 isolate 内复用派生密钥。SESSION_SECRET 变化（或部署新版本）时自动重新派生。
let cachedSecret = null;
let cachedKey = null;

async function sessionKey(secret) {
  validateSecret(secret);
  if (cachedSecret === secret && cachedKey) return cachedKey;
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  const key = await crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  cachedSecret = secret;
  cachedKey = key;
  return key;
}

function validSessionPayload(payload) {
  return Boolean(
    payload &&
      typeof payload === "object" &&
      payload.v === SESSION_VERSION &&
      Number.isSafeInteger(payload.tid) &&
      typeof payload.sub === "string" &&
      Number.isSafeInteger(payload.sv) &&
      Number.isSafeInteger(payload.iat) &&
      Number.isSafeInteger(payload.exp) &&
      payload.exp > payload.iat,
  );
}

/**
 * 加密会话载荷为 Cookie 值：v1.<iv>.<ciphertext>，AES-256-GCM（带完整性校验）。
 */
export async function sealSession(payload, secret) {
  const key = await sessionKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: SESSION_AAD }, key, plaintext),
  );
  return `v1.${bytesToBase64Url(iv)}.${bytesToBase64Url(ciphertext)}`;
}

/**
 * 解密失败（篡改、换密钥、格式错误）统一返回 null。
 */
export async function openSession(token, secret) {
  if (typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;

  try {
    const key = await sessionKey(secret);
    const iv = base64UrlToBytes(parts[1]);
    const ciphertext = base64UrlToBytes(parts[2]);
    if (iv.length !== 12 || ciphertext.length < 17) return null;
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: SESSION_AAD },
      key,
      ciphertext,
    );
    const payload = JSON.parse(decoder.decode(plaintext));
    return validSessionPayload(payload) ? payload : null;
  } catch {
    return null;
  }
}

export function readCookie(request, name) {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    if (value) return value;
  }
  return null;
}

export function makeSessionCookie(token, maxAgeSeconds, secure) {
  const attributes = [
    `Path=/`,
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    `Expires=${new Date(Date.now() + maxAgeSeconds * 1000).toUTCString()}`,
  ];
  if (secure) attributes.push("Secure");
  return `${SESSION_COOKIE}=${token}; ${attributes.join("; ")}`;
}

export function clearSessionCookie(secure) {
  const attributes = [
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (secure) attributes.push("Secure");
  return `${SESSION_COOKIE}=; ${attributes.join("; ")}`;
}

export function sessionTtlMinutes(env) {
  const parsed = Number.parseInt(env?.SESSION_TTL_MINUTES ?? "", 10);
  if (!Number.isFinite(parsed)) return SESSION_TTL_DEFAULT_MINUTES;
  return Math.min(SESSION_TTL_MAX_MINUTES, Math.max(5, parsed));
}

export function pbkdf2MaxIterations(env) {
  const parsed = Number.parseInt(env?.PBKDF2_MAX_ITERATIONS ?? "", 10);
  if (!Number.isFinite(parsed)) return PBKDF2_MAX_ITERATIONS;
  return Math.min(PBKDF2_MAX_ITERATIONS, Math.max(1000, parsed));
}

export { bytesToBase64Url, base64UrlToBytes, timingSafeEqualBytes };
