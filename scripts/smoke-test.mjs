#!/usr/bin/env node
/**
 * 本地冒烟测试：静态页、登录、会话、按日期读取/写入/删除任务、退出后旧 Cookie 失效。
 *
 * 为避免误改线上数据：仅允许访问 localhost / 127.0.0.1 / ::1，
 * 并且需要显式提供 SMOKE_USERNAME + SMOKE_PASSWORD（或 SMOKE_PASSWORD_FILE）。
 * 测试只会在一个远期测试日期上读写任务，不改动今天的真实任务。
 *
 * 用法：
 *   SMOKE_USERNAME=demo SMOKE_PASSWORD='...' npm run test:smoke
 *   SMOKE_USERNAME=demo SMOKE_PASSWORD_FILE=.wrangler/local-demo-teacher.txt npm run test:smoke
 *
 * SMOKE_PASSWORD_FILE 可以是只含密码的文件，也可以直接是 create-teacher 的完整输出文件
 * （例如 .wrangler/local-demo-teacher.txt，脚本会读取“一次性随机密码”后的那一行）。
 * 可用 SMOKE_TEST_DATE 指定测试日期，默认 2099-12-30。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import process from "node:process";

const baseUrl = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const parsedUrl = new URL(baseUrl);
const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
if (!localHosts.has(parsedUrl.hostname)) {
  console.error("错误：冒烟测试只允许在本地地址运行，避免误改线上任务数据。");
  process.exit(1);
}

const username = (process.env.SMOKE_USERNAME || "").trim().toLowerCase();
const testDate = process.env.SMOKE_TEST_DATE || "2099-12-30";
if (!/^\d{4}-\d{2}-\d{2}$/.test(testDate)) {
  console.error("错误：SMOKE_TEST_DATE 需为 YYYY-MM-DD。");
  process.exit(1);
}
let password = process.env.SMOKE_PASSWORD || "";
if (!password && process.env.SMOKE_PASSWORD_FILE) {
  try {
    const fileText = readFileSync(process.env.SMOKE_PASSWORD_FILE, "utf8");
    const lines = fileText.split(/\r?\n/);
    const marker = lines.findIndex((line) => line.includes("一次性随机密码"));
    password =
      marker === -1
        ? fileText.trim()
        : lines.slice(marker + 1).find((line) => line.trim().length > 0)?.trim() || "";
  } catch (error) {
    console.error(`错误：无法读取 SMOKE_PASSWORD_FILE：${error.message}`);
    process.exit(1);
  }
}
if (!username || !password) {
  console.error("错误：请设置 SMOKE_USERNAME 与 SMOKE_PASSWORD（或 SMOKE_PASSWORD_FILE）。");
  console.error('示例：SMOKE_USERNAME=demo SMOKE_PASSWORD="..." npm run test:smoke');
  process.exit(1);
}

let cookie = null;
let cookieInvalidated = false;
const cleanupIds = new Set();

async function call(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.cookie) headers.set("Cookie", options.cookie);
  const response = await fetch(baseUrl + path, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // 静态页或 HTML 错误页不是 JSON
  }
  return { response, status: response.status, data, text };
}

function cookieFromResponse(response) {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) return null;
  return setCookie.split(";")[0];
}

async function cleanupTestDateTasks() {
  if (!cookie || cookieInvalidated) return;
  for (const id of [...cleanupIds]) {
    try {
      const result = await call(`/api/tasks/${id}`, { method: "DELETE", cookie });
      if (result.status === 200 || result.status === 404) cleanupIds.delete(id);
    } catch {
      // 清理失败不覆盖原始测试失败信息
    }
  }
}

async function main() {
  console.log(`目标：${baseUrl}`);
  console.log(`按日期测试日期：${testDate}`);

  const root = await fetch(baseUrl + "/");
  assert.equal(root.status, 200, "根页面应返回 200");
  assert.match(await root.text(), /今日早读/, "根页面应包含早读页面标题");
  console.log("PASS 大屏静态页面可访问");

  const editPage = await fetch(baseUrl + "/edit");
  assert.equal(editPage.status, 200, "编辑页应返回 200");
  assert.match(await editPage.text(), /布置早读任务/, "编辑页应包含任务布置界面");
  console.log("PASS 独立编辑页 /edit 可访问");

  const todayBefore = await call("/api/tasks");
  assert.equal(todayBefore.status, 200, "GET /api/tasks 应返回 200");
  assert.equal(typeof todayBefore.data?.date, "string", "应返回当前日期");
  assert.ok(Array.isArray(todayBefore.data?.tasks), "应返回任务数组");
  const todayContentsBefore = todayBefore.data.tasks.map((task) => task.content);
  console.log(`PASS GET /api/tasks（${todayBefore.data.date}，${todayContentsBefore.length} 条）`);

  const invalidDate = await call("/api/tasks?date=2099-99-99");
  assert.equal(invalidDate.status, 400, "非法日期应返回 400");
  console.log("PASS 非法日期返回 400");

  const unauthSave = await call("/api/tasks", {
    method: "PUT",
    body: { date: testDate, tasks: [{ content: "不应被创建" }] },
  });
  assert.equal(unauthSave.status, 401, "未登录写接口必须返回 401");
  console.log("PASS 未登录写入返回 401");

  const unauthCreate = await call("/api/tasks", {
    method: "POST",
    body: { date: testDate, content: "不应被创建" },
  });
  assert.equal(unauthCreate.status, 401, "未登录新建任务必须返回 401");
  console.log("PASS 未登录新建返回 401");

  const unauthDates = await call("/api/task-dates");
  assert.equal(unauthDates.status, 401, "未登录读取日期列表必须返回 401");
  console.log("PASS 未登录读取日期列表返回 401");

  const wrong = await call("/api/auth/login", {
    method: "POST",
    body: { username, password: `${password}-wrong` },
  });
  assert.equal(wrong.status, 401, "错误密码应返回 401");
  console.log("PASS 错误密码被拒绝");

  const login = await call("/api/auth/login", {
    method: "POST",
    body: { username, password },
  });
  assert.equal(login.status, 200, `登录失败：${login.text}`);
  assert.equal(login.data?.authenticated, true);
  assert.match(login.response.headers.get("set-cookie") || "", /HttpOnly/);
  assert.match(login.response.headers.get("set-cookie") || "", /SameSite=Lax/);
  cookie = cookieFromResponse(login.response);
  assert.ok(cookie, "登录应返回会话 Cookie");
  console.log("PASS 老师登录成功，Cookie 属性正确");

  const session = await call("/api/auth/session", { cookie });
  assert.equal(session.status, 200);
  assert.equal(session.data?.authenticated, true, "登录后会话应有效");
  const refreshedCookie = cookieFromResponse(session.response);
  if (refreshedCookie) cookie = refreshedCookie;
  console.log("PASS 会话校验与续期");

  const dates = await call("/api/task-dates", { cookie });
  assert.equal(dates.status, 200, `日期列表失败：${dates.text}`);
  assert.equal(dates.data?.today, todayBefore.data.date, "日期列表应返回服务器认为的今天");
  assert.ok(Array.isArray(dates.data?.dates), "应返回日期数组");
  console.log("PASS 已登录可读取日期列表");

  // 在远期测试日期上保存两条任务；绝不改动今天的任务。
  const saved = await call("/api/tasks", {
    method: "PUT",
    cookie,
    body: {
      date: testDate,
      tasks: [{ content: "冒烟测试任务一" }, { content: "冒烟测试任务二" }],
    },
  });
  assert.equal(saved.status, 200, `按日期保存失败：${saved.text}`);
  assert.equal(saved.data?.date, testDate);
  assert.deepEqual(
    saved.data?.tasks?.map((task) => task.content),
    ["冒烟测试任务一", "冒烟测试任务二"],
  );
  assert.equal(saved.data?.tasks?.length, 2);
  for (const task of saved.data.tasks) cleanupIds.add(task.id);
  const savedCookie = cookieFromResponse(saved.response);
  if (savedCookie) cookie = savedCookie;
  console.log(`PASS 按日期 ${testDate} 保存两条任务`);

  const savedRead = await call(`/api/tasks?date=${testDate}`);
  assert.equal(savedRead.status, 200);
  assert.deepEqual(
    savedRead.data?.tasks?.map((task) => task.content),
    ["冒烟测试任务一", "冒烟测试任务二"],
  );
  console.log("PASS 按日期读取返回对应任务");

  const todayAfter = await call("/api/tasks");
  assert.deepEqual(
    todayAfter.data?.tasks?.map((task) => task.content),
    todayContentsBefore,
    "保存其他日期不应影响今天的任务",
  );
  console.log("PASS 按日期隔离：保存测试日期不影响今天");

  const created = await call("/api/tasks", {
    method: "POST",
    cookie,
    body: { date: testDate, content: "冒烟测试任务三" },
  });
  assert.equal(created.status, 201, `新建任务失败：${created.text}`);
  const createdId = created.data?.task?.id;
  assert.ok(createdId, "新建任务应返回 ID");
  cleanupIds.add(createdId);
  console.log("PASS 新建日期任务（CRUD Create）");

  const updated = await call(`/api/tasks/${createdId}`, {
    method: "PUT",
    cookie,
    body: { content: "冒烟测试任务三（已更新）" },
  });
  assert.equal(updated.status, 200, `单条更新失败：${updated.text}`);
  console.log("PASS 单条更新任务（CRUD Update）");

  const afterUpdate = await call(`/api/tasks?date=${testDate}`);
  assert.ok(
    afterUpdate.data?.tasks?.some((task) => task.id === createdId && task.content.includes("已更新")),
    "按日期读取应包含刚更新的任务",
  );
  console.log("PASS 按日期读取反映新建/更新");

  const datesAfterSave = await call("/api/task-dates", { cookie });
  assert.ok(
    datesAfterSave.data?.dates?.some((item) => item.date === testDate && item.count === 3),
    "日期列表应包含测试日期和任务数量",
  );
  console.log("PASS 日期列表反映测试日期的任务数量");

  const deleted = await call(`/api/tasks/${createdId}`, { method: "DELETE", cookie });
  assert.equal(deleted.status, 200, `删除任务失败：${deleted.text}`);
  cleanupIds.delete(createdId);
  const afterDelete = await call(`/api/tasks?date=${testDate}`);
  assert.ok(!afterDelete.data?.tasks?.some((task) => task.id === createdId), "删除后任务不应再出现");
  console.log("PASS 删除任务（CRUD Delete）");

  await cleanupTestDateTasks();
  const datesAfterCleanup = await call("/api/task-dates", { cookie });
  assert.ok(
    !datesAfterCleanup.data?.dates?.some((item) => item.date === testDate),
    "测试日期清空后不应再出现在日期列表中",
  );
  console.log("PASS 测试日期已清空");

  const logout = await call("/api/auth/logout", { method: "POST", cookie });
  assert.equal(logout.status, 200, `退出登录失败：${logout.text}`);
  cookieInvalidated = true;
  console.log("PASS 退出登录");

  const oldCookieSave = await call("/api/tasks", {
    method: "PUT",
    cookie,
    body: { date: testDate, tasks: [{ content: "退出后不应写入" }] },
  });
  assert.equal(oldCookieSave.status, 401, "退出后旧 Cookie 必须立即失效");
  console.log("PASS 退出后旧 Cookie 不能写入（401）");

  console.log("\n全部冒烟测试通过。");
}

main().catch(async (error) => {
  await cleanupTestDateTasks();
  console.error("\n冒烟测试失败：");
  console.error(error?.stack || String(error));
  process.exitCode = 1;
});
