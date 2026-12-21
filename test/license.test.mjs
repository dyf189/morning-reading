import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) => readFileSync(path.join(root, relativePath), "utf8");

test("本项目与一言句子库均采用 AGPL-3.0 且全文一致", () => {
  const license = read("LICENSE");
  const publicLicense = read("public/licenses/agpl-3.0.txt");

  assert.equal(license, publicLicense);
  assert.match(license, /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(license, /Version 3, 19 November 2007/);
  assert.match(license, /13\. Remote Network Interaction/);
  assert.match(license, /<https:\/\/www\.gnu\.org\/licenses\/>/);
  assert.ok(license.length > 30000);
});

test("package.json 许可证标识与许可证文件同步", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.license, "AGPL-3.0-only");
});

test("关于页包含开源许可证菜单与站内全文查看入口", () => {
  const html = read("public/index.html");
  assert.match(html, /开源许可证/);
  assert.match(html, /data-license="project"/);
  assert.match(html, /data-license="hitokoto"/);
  assert.match(html, /AGPL-3\.0 · 作者 dyf189/);
  assert.match(html, /AGPL-3\.0 · GNU Affero General Public License v3\.0/);
  assert.match(html, /id="licenseOverlay"/);
  assert.match(html, /\/licenses\/agpl-3\.0\.txt/);
  assert.doesNotMatch(html, /MIT License/);
});
