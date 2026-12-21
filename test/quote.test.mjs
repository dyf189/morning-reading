import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import quotesD from "../data/hitokoto/d.json" with { type: "json" };
import quotesI from "../data/hitokoto/i.json" with { type: "json" };
import quotesK from "../data/hitokoto/k.json" with { type: "json" };

const localTexts = new Set(
  [...quotesD, ...quotesI, ...quotesK].map((item) => item.hitokoto.trim()),
);

test("本地一言句子库非空且不含空白句子", () => {
  assert.ok(quotesD.length > 1000);
  assert.ok(quotesI.length > 400);
  assert.ok(quotesK.length > 150);
  for (const list of [quotesD, quotesI, quotesK]) {
    for (const item of list) {
      const text = item.hitokoto.trim();
      assert.ok(text.length >= 6 && text.length <= 64, `长度异常: ${text}`);
      assert.match(text, /[\u4e00-\u9fff]/);
    }
  }
});

test("GET /api/quote 从本地句子库随机返回且不请求外部网络", async () => {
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
    assert.ok(localTexts.has(data.quote.text));
    assert.equal(typeof data.quote.from, "string");
    assert.equal(typeof data.quote.fromWho, "string");
    assert.equal(typeof data.quote.uuid, "string");
    assert.ok(data.quote.uuid.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("多次请求本地一言接口能返回不同句子", async () => {
  const texts = new Set();
  for (let i = 0; i < 20; i += 1) {
    const response = await worker.fetch(
      new Request("https://example.test/api/quote"),
      {},
    );
    const data = await response.json();
    texts.add(data.quote.text);
  }
  assert.ok(texts.size >= 2);
});

test("POST /api/quote 返回 405", async () => {
  const response = await worker.fetch(
    new Request("https://example.test/api/quote", { method: "POST" }),
    {},
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});
