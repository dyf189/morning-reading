import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) => readFileSync(path.join(root, relativePath), "utf8");

test("本项目 MIT 许可证注明作者 dyf189 且页面全文文件一致", () => {
  const license = read("LICENSE");
  const publicLicense = read("public/licenses/mit.txt");

  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 dyf189/);
  assert.match(license, /Permission is hereby granted, free of charge/);
  assert.equal(publicLicense, license);
});

test("一言 AGPL-3.0 许可证全文完整可用", () => {
  const agpl = read("public/licenses/agpl-3.0.txt");
  assert.match(agpl, /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(agpl, /Version 3, 19 November 2007/);
  assert.ok(agpl.length > 30000);
  assert.match(agpl, /<https:\/\/www\.gnu\.org\/licenses\/>/);
});

test("关于页包含开源许可证菜单与站内全文查看入口", () => {
  const html = read("public/index.html");
  assert.match(html, /开源许可证/);
  assert.match(html, /data-license="mit"/);
  assert.match(html, /data-license="agpl"/);
  assert.match(html, /MIT License · 作者 dyf189/);
  assert.match(html, /AGPL-3\.0/);
  assert.match(html, /id="licenseOverlay"/);
  assert.match(html, /\/licenses\/mit\.txt/);
  assert.match(html, /\/licenses\/agpl-3\.0\.txt/);
});
