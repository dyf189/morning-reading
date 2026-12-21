import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, "data", "hitokoto");
const outFile = path.join(root, "public", "hitokoto-data.js");
const TYPES = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];

const result = {};
let total = 0;
for (const type of TYPES) {
  const rows = JSON.parse(readFileSync(path.join(dataDir, `${type}.json`), "utf8"));
  const seen = new Set();
  const list = [];
  for (const row of rows) {
    const text = String(row.hitokoto ?? "").replace(/\s+/g, " ").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    list.push([
      text,
      String(row.from ?? "").trim(),
      String(row.from_who ?? "").trim(),
    ]);
  }
  result[type] = list;
  total += list.length;
}

const banner = "/* 由 scripts/build-quote-data.mjs 根据 data/hitokoto/*.json 生成；请勿手动编辑。 */\n";
writeFileSync(
  outFile,
  `${banner}window.ZAODU_HITOKOTO_DATA=${JSON.stringify(result)};\n`,
  "utf8",
);
console.log(`generated ${path.relative(root, outFile)}: ${total} quotes, ${(Buffer.byteLength(readFileSync(outFile)) / 1024).toFixed(1)} KiB`);
