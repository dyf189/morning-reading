import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(path.join(root, "public/index.html"), "utf8");

test("设置弹层包含“个性化 / 通用 / 关于”三个页面", () => {
  assert.match(html, /data-tab="personalize">个性化<\/button>/);
  assert.match(html, /data-tab="general"[^>]*>通用<\/button>/);
  assert.match(html, /data-tab="about"[^>]*>关于<\/button>/);
  assert.match(html, /id="settingsPanelGeneral"[^>]*role="tabpanel"/);
});

test("通用页包含分贝检测同步开始早读计时开关，默认开启", () => {
  assert.match(html, /分贝检测开始时同步开始早读计时/);
  assert.match(html, /id="decibelSyncTimerToggle"[^>]*checked/);
  assert.match(html, /decibelSyncTimer:true/);
  assert.match(html, /settingsPanels=\{personalize:[^}]*general:[^}]*about:/);
});

test("分贝检测启动路径接入早读计时同步函数", () => {
  assert.match(html, /function startTimerFromDecibel\(\)/);
  assert.ok((html.match(/startTimerFromDecibel\(\);/g) || []).length >= 2);
  assert.match(html, /if\(!settings\.decibelSyncTimer\|\|timerRunning\)return;/);
});

test("“混合”采用完全随机：来源顺序与句子均随机，不新增选项", () => {
  assert.doesNotMatch(html, /完全随机<\/option>/);
  assert.doesNotMatch(html, /value="random"/);
  assert.match(html, /const QUOTE_SOURCES=\['hitokoto','renmin','english','mix'\];/);
  assert.match(html, /const pickRandom=source==='mix';/);
  assert.match(html, /mode=MIX_SEQUENCE\[Math\.floor\(Math\.random\(\)\*MIX_SEQUENCE\.length\)\];/);
  assert.match(html, /function renderLocalQuote\(advance,pickRandom\)/);
  assert.match(html, /function renderEnglishQuote\(advance,pickRandom\)/);
  assert.doesNotMatch(html, /mixStep/);
});
