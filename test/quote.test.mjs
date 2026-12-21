import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import worker from "../src/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
const localByType = {};
const allLocalTexts = new Set();

for (const type of TYPES) {
  const rows = JSON.parse(
    readFileSync(path.join(root, "data", "hitokoto", `${type}.json`), "utf8"),
  );
  localByType[type] = rows;
  for (const row of rows) allLocalTexts.add(row.hitokoto.trim());
}

test("本地一言句子库覆盖 a-l 全部类型且句子有效", () => {
  let total = 0;
  for (const type of TYPES) {
    const rows = localByType[type];
    assert.ok(rows.length > 0, `${type} 类型不应为空`);
    total += rows.length;
    for (const item of rows) {
      const text = item.hitokoto.trim();
      assert.ok(text.length >= 6 && text.length <= 64, `长度异常: ${text}`);
      assert.match(text, /[\u4e00-\u9fff]/);
    }
  }
  assert.ok(total > 7000);
});

test("GET /api/quote 默认从本地句子库随机返回且不请求外部网络", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("本地一言接口不应请求外部网络");
  };
  try {
    const response = await worker.fetch(
      new Request("https://example.test/api/quote"),
      {},
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");

    const data = await response.json();
    assert.equal(typeof data.quote.text, "string");
    assert.ok(allLocalTexts.has(data.quote.text));
    assert.equal(typeof data.quote.from, "string");
    assert.equal(typeof data.quote.fromWho, "string");
    assert.equal(typeof data.quote.uuid, "string");
    assert.ok(data.quote.uuid.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GET /api/quote?types=c 只返回所选类型", async () => {
  const cTexts = new Set(localByType.c.map((item) => item.hitokoto.trim()));
  for (let i = 0; i < 20; i += 1) {
    const response = await worker.fetch(
      new Request("https://example.test/api/quote?source=local&types=c"),
      {},
    );
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.ok(cTexts.has(data.quote.text));
  }
});

test("GET /api/quote?source=cloud 代理请求一言服务器并透传所选类型", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(
      JSON.stringify({
        hitokoto: "云端返回的测试金句，用于验证代理。",
        from: "测试作品",
        from_who: "测试作者",
        uuid: "cloud-test-uuid",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const response = await worker.fetch(
      new Request("https://example.test/api/quote?source=cloud&types=a,c"),
      {},
    );
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.deepEqual(data, {
      quote: {
        text: "云端返回的测试金句，用于验证代理。",
        from: "测试作品",
        fromWho: "测试作者",
        uuid: "cloud-test-uuid",
      },
    });
    assert.equal(calls.length, 1);
    const upstream = new URL(calls[0].url);
    assert.equal(`${upstream.origin}${upstream.pathname}`, "https://v1.hitokoto.cn/");
    assert.deepEqual(upstream.searchParams.getAll("c"), ["a", "c"]);
    assert.equal(upstream.searchParams.get("encode"), "json");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("云端一言异常时返回 502", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("upstream error", { status: 503 });
  try {
    const response = await worker.fetch(
      new Request("https://example.test/api/quote?source=cloud&types=d"),
      {},
    );
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.equal(data.code, "QUOTE_UPSTREAM_ERROR");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("无效类型、无效来源与 POST 均返回对应错误", async () => {
  const invalidTypes = await worker.fetch(
    new Request("https://example.test/api/quote?types=z"),
    {},
  );
  assert.equal(invalidTypes.status, 400);
  assert.equal((await invalidTypes.json()).code, "INVALID_TYPES");

  const invalidSource = await worker.fetch(
    new Request("https://example.test/api/quote?source=remote"),
    {},
  );
  assert.equal(invalidSource.status, 400);
  assert.equal((await invalidSource.json()).code, "INVALID_SOURCE");

  const post = await worker.fetch(
    new Request("https://example.test/api/quote", { method: "POST" }),
    {},
  );
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET");
});
