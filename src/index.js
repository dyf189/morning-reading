import quotesA from "../data/hitokoto/a.json" with { type: "json" };
import quotesB from "../data/hitokoto/b.json" with { type: "json" };
import quotesC from "../data/hitokoto/c.json" with { type: "json" };
import quotesD from "../data/hitokoto/d.json" with { type: "json" };
import quotesE from "../data/hitokoto/e.json" with { type: "json" };
import quotesF from "../data/hitokoto/f.json" with { type: "json" };
import quotesG from "../data/hitokoto/g.json" with { type: "json" };
import quotesH from "../data/hitokoto/h.json" with { type: "json" };
import quotesI from "../data/hitokoto/i.json" with { type: "json" };
import quotesJ from "../data/hitokoto/j.json" with { type: "json" };
import quotesK from "../data/hitokoto/k.json" with { type: "json" };
import quotesL from "../data/hitokoto/l.json" with { type: "json" };
import {
  SESSION_COOKIE,
  clearSessionCookie,
  makeSessionCookie,
  openSession,
  pbkdf2MaxIterations,
  readCookie,
  sealSession,
  sessionTtlMinutes,
  verifyPassword,
} from "./auth.js";

const MAX_TASKS = 6;
const MAX_TASK_CONTENT_LENGTH = 200;
const MAX_JSON_BODY_BYTES = 16 * 1024;
const MAX_PASSWORD_LENGTH = 256;
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
// 学校按北京时间（Asia/Shanghai，无夏令时）判断“今天”，与 migration 的 '+8 hours' 一致。
const SCHOOL_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// 大屏“每日金句”选择一言时，默认从随项目内置、经筛选的本地句子库（data/hitokoto）随机返回；
// 也可按请求参数 source=cloud 从一言服务器获取对应类型金句。
const QUOTE_TYPE_CODES = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
const DEFAULT_QUOTE_TYPES = ["d", "i", "k"];
const QUOTE_MAX_LENGTH = 200;
const HITOKOTO_API_URL = "https://v1.hitokoto.cn/";
const HITOKOTO_TIMEOUT_MS = 4000;

// D1 兜底限流参数（仅在两个 Rate Limiting Binding 都不存在时使用）。
const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
const LOGIN_MAX_FAILURES_PER_IP = 10;
const LOGIN_MAX_FAILURES_PER_USER = 5;

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

function json(data, status = 200, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "same-origin");
  headers.set("X-Frame-Options", "DENY");
  return new Response(JSON.stringify(data), { status, headers });
}

function apiError(status, code, message, extraHeaders = {}) {
  return json({ error: message, code }, status, extraHeaders);
}

function methodNotAllowed(allow) {
  return apiError(405, "METHOD_NOT_ALLOWED", "请求方法不支持。", { Allow: allow });
}

function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (origin === null) return true; // curl / 非浏览器客户端
  try {
    return origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function hasJsonContentType(request) {
  const contentType = request.headers.get("Content-Type") || "";
  return contentType.toLowerCase().startsWith("application/json");
}

async function readJsonBody(request) {
  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
    return { error: apiError(413, "PAYLOAD_TOO_LARGE", "请求内容过大。") };
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_JSON_BODY_BYTES) {
    return { error: apiError(413, "PAYLOAD_TOO_LARGE", "请求内容过大。") };
  }

  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { error: apiError(400, "INVALID_JSON", "请求格式不正确。") };
    }
    return { body };
  } catch {
    return { error: apiError(400, "INVALID_JSON", "请求格式不正确。") };
  }
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function normalizeUsername(value) {
  if (typeof value !== "string") return null;
  const username = value.trim().toLowerCase();
  return USERNAME_PATTERN.test(username) ? username : null;
}

function todayInShanghai() {
  return new Date(Date.now() + SCHOOL_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

function isValidDateString(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * 规范化任务文本：NFC、去首尾空白、把连续空白（含换行）压成单个空格。
 * 页面只以 textContent 渲染，按字符（码点）限制 200，避免把 emoji 误算成两个字符。
 */
function normalizeTaskContent(value) {
  if (typeof value !== "string") return null;
  const content = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (content.length === 0) return null;
  if ([...content].length > MAX_TASK_CONTENT_LENGTH) return null;
  return content;
}

function getSessionSecret(env) {
  const secret = env.SESSION_SECRET;
  if (typeof secret !== "string" || secret.length < 32) {
    throw new ConfigError("SESSION_SECRET 未配置或长度不足 32 个字符");
  }
  return secret;
}

function isHttps(request) {
  return new URL(request.url).protocol === "https:";
}

function publicTeacher(teacher) {
  return { username: teacher.username, displayName: teacher.displayName };
}

/**
 * 校验加密 Cookie + teachers 表中的 session_version。
 * 不维护 Session 表；session_version 递增可立即使该老师全部旧 Cookie 失效。
 */
async function authenticate(request, env) {
  const secret = getSessionSecret(env);
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;

  const payload = await openSession(token, secret);
  if (!payload) return null;

  const now = Math.floor(Date.now() / 1000);
  if (payload.exp <= now) return null;

  const row = await env.DB.prepare(
    "SELECT id, username, display_name, session_version FROM teachers WHERE id = ? AND username = ?",
  )
    .bind(payload.tid, payload.sub)
    .first();

  if (!row || row.session_version !== payload.sv) return null;

  return {
    secret,
    sessionVersion: row.session_version,
    teacher: {
      id: row.id,
      username: row.username,
      displayName: row.display_name || row.username,
    },
  };
}

/**
 * 签发新 Cookie；成功登录/鉴权后调用即实现“不活动 30 分钟过期”的滑动续期。
 */
async function createSessionCookie(env, request, teacher, sessionVersion, secret) {
  const ttlSeconds = sessionTtlMinutes(env) * 60;
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    v: 1,
    tid: teacher.id,
    sub: teacher.username,
    name: teacher.displayName,
    sv: sessionVersion,
    iat: now,
    exp: now + ttlSeconds,
  };
  const token = await sealSession(payload, secret);
  return {
    cookie: makeSessionCookie(token, ttlSeconds, isHttps(request)),
    expiresAt: new Date(payload.exp * 1000).toISOString(),
  };
}

async function authorizeMutation(request, env) {
  const auth = await authenticate(request, env);
  if (!auth) {
    return { response: apiError(401, "UNAUTHORIZED", "请先登录老师账号。") };
  }
  if (!isSameOrigin(request)) {
    return { response: apiError(403, "FORBIDDEN_ORIGIN", "请求来源不受信任。") };
  }
  return { auth };
}

async function refreshSession(env, request, auth) {
  return createSessionCookie(env, request, auth.teacher, auth.sessionVersion, auth.secret);
}

function requireJsonRequest(request) {
  if (!hasJsonContentType(request)) {
    return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "请求需使用 application/json。");
  }
  return null;
}

async function currentAuth(request, env) {
  const auth = await authenticate(request, env);
  return auth;
}

async function listActiveTasks(env, planDate) {
  const result = await env.DB.prepare(
    "SELECT id, content, position, updated_at FROM tasks WHERE active = 1 AND plan_date = ? ORDER BY position ASC, id ASC",
  )
    .bind(planDate)
    .all();
  return (result.results || []).map((row) => ({
    id: row.id,
    content: row.content,
    position: row.position,
    updatedAt: row.updated_at,
  }));
}

async function listTaskDates(env) {
  const result = await env.DB.prepare(
    "SELECT plan_date AS date, COUNT(*) AS count FROM tasks WHERE active = 1 GROUP BY plan_date ORDER BY plan_date ASC",
  ).all();
  return (result.results || []).map((row) => ({ date: row.date, count: row.count }));
}

function serializeTasks(tasks) {
  return tasks.map((task) => ({
    id: task.id,
    content: task.content,
    position: task.position,
    updatedAt: task.updatedAt,
  }));
}

/**
 * 登录限流：
 * 1) 优先 Workers Rate Limiting Binding（每节点近似计数，本 Worker 每次登录请求消费 1 次）。
 * 2) 两个 Binding 都没有时，退回 D1 的 login_limits 固定窗口失败计数。
 */
async function checkLoginRateLimit(request, env, username) {
  const ip = clientIp(request);
  const ipLimiter = env.LOGIN_IP_LIMITER;
  const userLimiter = env.LOGIN_USER_LIMITER;

  if (ipLimiter || userLimiter) {
    if (ipLimiter) {
      const { success } = await ipLimiter.limit({ key: `login:ip:${ip}` });
      if (!success) return { response: rateLimitedResponse() };
    }
    if (userLimiter && username) {
      const { success } = await userLimiter.limit({ key: `login:user:${username}` });
      if (!success) return { response: rateLimitedResponse() };
    }
    return { useD1Fallback: false };
  }

  const now = Math.floor(Date.now() / 1000);
  const keys = [{ key: `login:ip:${ip}`, max: LOGIN_MAX_FAILURES_PER_IP }];
  if (username) keys.push({ key: `login:user:${username}`, max: LOGIN_MAX_FAILURES_PER_USER });

  const placeholders = keys.map(() => "?").join(", ");
  const result = await env.DB.prepare(
    `SELECT key, window_start, failures FROM login_limits WHERE key IN (${placeholders})`,
  )
    .bind(...keys.map((item) => item.key))
    .all();
  const rowsByKey = new Map((result.results || []).map((row) => [row.key, row]));

  for (const item of keys) {
    const row = rowsByKey.get(item.key);
    if (row && now - row.window_start < LOGIN_FAILURE_WINDOW_SECONDS && row.failures >= item.max) {
      return { response: rateLimitedResponse() };
    }
  }
  return { useD1Fallback: true };
}

function rateLimitedResponse() {
  return apiError(429, "RATE_LIMITED", "登录尝试过于频繁，请稍后再试。", { "Retry-After": "60" });
}

async function recordD1LoginFailure(env, request, username) {
  const now = Math.floor(Date.now() / 1000);
  const keys = [`login:ip:${clientIp(request)}`];
  if (username) keys.push(`login:user:${username}`);

  const statements = keys.map((key) =>
    env.DB.prepare(
      `INSERT INTO login_limits (key, window_start, failures)
       VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET
         failures = CASE
           WHEN excluded.window_start - login_limits.window_start >= ? THEN 1
           ELSE login_limits.failures + 1
         END,
         window_start = CASE
           WHEN excluded.window_start - login_limits.window_start >= ? THEN excluded.window_start
           ELSE login_limits.window_start
         END`,
    ).bind(key, now, LOGIN_FAILURE_WINDOW_SECONDS, LOGIN_FAILURE_WINDOW_SECONDS),
  );
  await env.DB.batch(statements);
}

async function clearD1UserFailures(env, username) {
  if (!username) return;
  await env.DB.prepare("DELETE FROM login_limits WHERE key = ?").bind(`login:user:${username}`).run();
}

async function handleLogin(request, env) {
  const originError = isSameOrigin(request) ? null : apiError(403, "FORBIDDEN_ORIGIN", "请求来源不受信任。");
  if (originError) return originError;
  const contentTypeError = requireJsonRequest(request);
  if (contentTypeError) return contentTypeError;

  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;

  const rawUsername = parsed.body.username;
  const password = parsed.body.password;
  if (typeof rawUsername !== "string" || typeof password !== "string") {
    return apiError(400, "INVALID_REQUEST", "请输入用户名和密码。");
  }
  if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return apiError(401, "INVALID_CREDENTIALS", "用户名或密码错误。");
  }

  const username = normalizeUsername(rawUsername);
  const passwordSafe = password;
  const rateCheck = await checkLoginRateLimit(request, env, username);
  if (rateCheck.response) return rateCheck.response;

  // 统一错误文案；无效用户名也返回 401，避免把“账号不存在”单独暴露出来。
  if (!username) {
    if (rateCheck.useD1Fallback) await recordD1LoginFailure(env, request, null);
    return apiError(401, "INVALID_CREDENTIALS", "用户名或密码错误。");
  }

  const teacher = await env.DB.prepare(
    "SELECT id, username, display_name, password_hash, session_version FROM teachers WHERE username = ?",
  )
    .bind(username)
    .first();

  if (!teacher) {
    if (rateCheck.useD1Fallback) await recordD1LoginFailure(env, request, username);
    return apiError(401, "INVALID_CREDENTIALS", "用户名或密码错误。");
  }

  const verification = await verifyPassword(
    passwordSafe,
    teacher.password_hash,
    pbkdf2MaxIterations(env),
  );
  // 供部署后用 wrangler tail 观察 PBKDF2 部分耗时；不要记录密码、哈希或 Cookie。
  console.log(
    JSON.stringify({
      event: "pbkdf2_verify",
      iterations: verification.iterations,
      durationMs: Math.round(verification.durationMs * 100) / 100,
    }),
  );

  if (!verification.ok) {
    if (rateCheck.useD1Fallback) await recordD1LoginFailure(env, request, username);
    return apiError(401, "INVALID_CREDENTIALS", "用户名或密码错误。");
  }

  if (rateCheck.useD1Fallback) await clearD1UserFailures(env, username);

  const secret = getSessionSecret(env);
  const teacherView = {
    id: teacher.id,
    username: teacher.username,
    displayName: teacher.display_name || teacher.username,
  };
  const session = await createSessionCookie(env, request, teacherView, teacher.session_version, secret);
  return json(
    {
      ok: true,
      authenticated: true,
      teacher: publicTeacher(teacherView),
      expiresAt: session.expiresAt,
    },
    200,
    { "Set-Cookie": session.cookie },
  );
}

async function handleLogout(request, env) {
  if (!isSameOrigin(request)) {
    return apiError(403, "FORBIDDEN_ORIGIN", "请求来源不受信任。");
  }

  let auth = null;
  try {
    auth = await authenticate(request, env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    // 即使密钥未配置，也要完成浏览器端 Cookie 清理。
  }

  if (auth) {
    // 递增该老师的 session_version：所有设备上的旧 Cookie 立即失效。
    await env.DB.prepare(
      "UPDATE teachers SET session_version = session_version + 1, updated_at = ? WHERE id = ?",
    )
      .bind(Date.now(), auth.teacher.id)
      .run();
  }

  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(isHttps(request)) });
}

async function handleSession(request, env) {
  const auth = await currentAuth(request, env);
  if (!auth) return json({ authenticated: false, teacher: null, expiresAt: null });
  const session = await refreshSession(env, request, auth);
  return json(
    {
      authenticated: true,
      teacher: publicTeacher(auth.teacher),
      expiresAt: session.expiresAt,
    },
    200,
    { "Set-Cookie": session.cookie },
  );
}

async function handleGetTasks(request, env) {
  const rawDate = new URL(request.url).searchParams.get("date");
  const date = rawDate === null || rawDate === "" ? todayInShanghai() : rawDate;
  if (!isValidDateString(date)) {
    return apiError(400, "INVALID_DATE", "日期格式需为 YYYY-MM-DD。");
  }
  const tasks = await listActiveTasks(env, date);
  return json({ date, today: todayInShanghai(), tasks: serializeTasks(tasks) });
}

async function handleTaskDates(request, env) {
  const auth = await authenticate(request, env);
  if (!auth) return apiError(401, "UNAUTHORIZED", "请先登录老师账号。");

  const dates = await listTaskDates(env);
  const session = await refreshSession(env, request, auth);
  return json(
    { today: todayInShanghai(), dates, expiresAt: session.expiresAt },
    200,
    { "Set-Cookie": session.cookie },
  );
}

async function handleCreateTask(request, env) {
  const guard = await authorizeMutation(request, env);
  if (guard.response) return guard.response;
  const contentTypeError = requireJsonRequest(request);
  if (contentTypeError) return contentTypeError;

  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;

  const date = parsed.body.date;
  if (!isValidDateString(date)) {
    return apiError(400, "INVALID_DATE", "请提供 YYYY-MM-DD 格式的布置日期。");
  }

  const content = normalizeTaskContent(parsed.body.content);
  if (!content) {
    return apiError(400, "INVALID_CONTENT", "任务内容不能为空，且不能超过 200 个字符。");
  }

  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM tasks WHERE active = 1 AND plan_date = ?",
  )
    .bind(date)
    .first();
  if ((countRow?.count || 0) >= MAX_TASKS) {
    return apiError(409, "TOO_MANY_TASKS", `每个日期最多保留 ${MAX_TASKS} 条任务。`);
  }

  const positionRow = await env.DB.prepare(
    "SELECT COALESCE(MAX(position), -1) + 1 AS nextPosition FROM tasks WHERE active = 1 AND plan_date = ?",
  )
    .bind(date)
    .first();
  const position = positionRow?.nextPosition ?? 0;
  const now = Date.now();
  const inserted = await env.DB.prepare(
    "INSERT INTO tasks (plan_date, content, position, active, updated_at, updated_by) VALUES (?, ?, ?, 1, ?, ?)",
  )
    .bind(date, content, position, now, guard.auth.teacher.username)
    .run();
  const id = inserted.meta?.last_row_id;
  if (!id) throw new Error("D1 未返回新任务 ID");

  const session = await refreshSession(env, request, guard.auth);
  return json(
    { date, task: { id, content, position, updatedAt: now }, expiresAt: session.expiresAt },
    201,
    { "Set-Cookie": session.cookie },
  );
}

/**
 * PUT /api/tasks —— 按日期整体保存某个日期的任务（编辑页的“保存并布置”）。
 * 旧任务软删除，新内容重新插入；D1 batch 在同一事务中完成，不影响其他日期。
 */
async function handleSaveTasks(request, env) {
  const guard = await authorizeMutation(request, env);
  if (guard.response) return guard.response;
  const contentTypeError = requireJsonRequest(request);
  if (contentTypeError) return contentTypeError;

  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;

  const date = parsed.body.date;
  if (!isValidDateString(date)) {
    return apiError(400, "INVALID_DATE", "请提供 YYYY-MM-DD 格式的布置日期。");
  }

  const input = parsed.body.tasks;
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_TASKS) {
    return apiError(400, "INVALID_TASKS", `每个日期需填写 1 到 ${MAX_TASKS} 条任务。`);
  }

  const prepared = [];
  for (const item of input) {
    if (!item || typeof item !== "object") {
      return apiError(400, "INVALID_TASKS", "任务格式不正确。");
    }
    const content = normalizeTaskContent(item.content);
    if (!content) {
      return apiError(400, "INVALID_CONTENT", "任务内容不能为空，且不能超过 200 个字符。");
    }
    prepared.push(content);
  }

  const now = Date.now();
  const username = guard.auth.teacher.username;
  const statements = [
    env.DB.prepare(
      "UPDATE tasks SET active = 0, updated_at = ?, updated_by = ? WHERE active = 1 AND plan_date = ?",
    ).bind(now, username, date),
    ...prepared.map((content, index) =>
      env.DB.prepare(
        "INSERT INTO tasks (plan_date, content, position, active, updated_at, updated_by) VALUES (?, ?, ?, 1, ?, ?)",
      ).bind(date, content, index, now, username),
    ),
  ];
  await env.DB.batch(statements);

  const tasks = await listActiveTasks(env, date);
  const session = await refreshSession(env, request, guard.auth);
  return json(
    { date, tasks: serializeTasks(tasks), expiresAt: session.expiresAt },
    200,
    { "Set-Cookie": session.cookie },
  );
}

async function handleUpdateTask(request, env, taskId) {
  const guard = await authorizeMutation(request, env);
  if (guard.response) return guard.response;
  const contentTypeError = requireJsonRequest(request);
  if (contentTypeError) return contentTypeError;

  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;

  const content = normalizeTaskContent(parsed.body.content);
  if (!content) {
    return apiError(400, "INVALID_CONTENT", "任务内容不能为空，且不能超过 200 个字符。");
  }

  const existence = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND active = 1")
    .bind(taskId)
    .first();
  if (!existence) return apiError(404, "TASK_NOT_FOUND", "任务不存在。");

  const now = Date.now();
  await env.DB.prepare(
    "UPDATE tasks SET content = ?, updated_at = ?, updated_by = ? WHERE id = ? AND active = 1",
  )
    .bind(content, now, guard.auth.teacher.username, taskId)
    .run();

  const session = await refreshSession(env, request, guard.auth);
  return json(
    { task: { id: taskId, content, updatedAt: now }, expiresAt: session.expiresAt },
    200,
    { "Set-Cookie": session.cookie },
  );
}

async function handleDeleteTask(request, env, taskId) {
  const guard = await authorizeMutation(request, env);
  if (guard.response) return guard.response;

  const existence = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND active = 1")
    .bind(taskId)
    .first();
  if (!existence) return apiError(404, "TASK_NOT_FOUND", "任务不存在。");

  const session = await refreshSession(env, request, guard.auth);
  await env.DB.prepare(
    "UPDATE tasks SET active = 0, updated_at = ?, updated_by = ? WHERE id = ? AND active = 1",
  )
    .bind(Date.now(), guard.auth.teacher.username, taskId)
    .run();

  return json(
    { ok: true, expiresAt: session.expiresAt },
    200,
    { "Set-Cookie": session.cookie },
  );
}

const QUOTE_SOURCES_BY_TYPE = {
  a: quotesA,
  b: quotesB,
  c: quotesC,
  d: quotesD,
  e: quotesE,
  f: quotesF,
  g: quotesG,
  h: quotesH,
  i: quotesI,
  j: quotesJ,
  k: quotesK,
  l: quotesL,
};

function buildLocalQuoteLibrary() {
  const byType = {};
  const seen = new Set();
  for (const type of QUOTE_TYPE_CODES) {
    const list = [];
    for (const item of QUOTE_SOURCES_BY_TYPE[type]) {
      const text = typeof item?.hitokoto === "string" ? item.hitokoto.trim().slice(0, QUOTE_MAX_LENGTH) : "";
      if (!text || seen.has(text)) continue;
      seen.add(text);
      list.push({
        text,
        from: typeof item.from === "string" ? item.from.trim().slice(0, 100) : "",
        fromWho: typeof item.from_who === "string" ? item.from_who.trim().slice(0, 100) : "",
        uuid: typeof item.uuid === "string" ? item.uuid : "",
      });
    }
    byType[type] = list;
  }
  return byType;
}

const LOCAL_QUOTES_BY_TYPE = buildLocalQuoteLibrary();

function toPublicQuote(quote) {
  return {
    text: quote.text,
    from: quote.from,
    fromWho: quote.fromWho,
    uuid: quote.uuid,
  };
}

function parseQuoteTypes(raw) {
  if (raw === null) return DEFAULT_QUOTE_TYPES.slice();
  const types = [];
  for (const part of raw.split(",")) {
    const type = part.trim().toLowerCase();
    if (!type) continue;
    if (!QUOTE_TYPE_CODES.includes(type)) return null;
    if (!types.includes(type)) types.push(type);
  }
  return types.length ? types : DEFAULT_QUOTE_TYPES.slice();
}

function pickLocalQuote(types) {
  const lists = [];
  let total = 0;
  for (const type of types) {
    const list = LOCAL_QUOTES_BY_TYPE[type];
    if (list && list.length) {
      lists.push(list);
      total += list.length;
    }
  }
  if (!total) return null;
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  let index = random[0] % total;
  for (const list of lists) {
    if (index < list.length) return list[index];
    index -= list.length;
  }
  return null;
}

async function handleCloudQuote(types) {
  const upstreamUrl = new URL(HITOKOTO_API_URL);
  upstreamUrl.searchParams.set("encode", "json");
  for (const type of types) upstreamUrl.searchParams.append("c", type);

  let upstream;
  try {
    upstream = await fetch(upstreamUrl.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(HITOKOTO_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("quote_fetch_error", error instanceof Error ? error.message : String(error));
    return apiError(502, "QUOTE_UPSTREAM_ERROR", "一言服务暂时不可用，请稍后重试。");
  }
  if (!upstream.ok) {
    return apiError(502, "QUOTE_UPSTREAM_ERROR", "一言服务暂时不可用，请稍后重试。");
  }
  let data;
  try {
    data = await upstream.json();
  } catch {
    return apiError(502, "QUOTE_INVALID", "一言返回内容异常。");
  }
  const text = typeof data?.hitokoto === "string" ? data.hitokoto.trim().slice(0, QUOTE_MAX_LENGTH) : "";
  if (!text) {
    return apiError(502, "QUOTE_INVALID", "一言返回内容异常。");
  }
  const from = typeof data.from === "string" ? data.from.trim().slice(0, 100) : "";
  const fromWho = typeof data.from_who === "string" ? data.from_who.trim().slice(0, 100) : "";
  return json({
    quote: {
      text,
      from,
      fromWho,
      uuid: typeof data.uuid === "string" ? data.uuid : "",
    },
  });
}

async function handleQuote(request) {
  const url = new URL(request.url);
  const source = url.searchParams.get("source") || "local";
  if (source !== "local" && source !== "cloud") {
    return apiError(400, "INVALID_SOURCE", "source 参数仅支持 local 或 cloud。");
  }
  const types = parseQuoteTypes(url.searchParams.get("types"));
  if (!types) {
    return apiError(400, "INVALID_TYPES", "金句类型参数无效，仅支持 a-l。");
  }
  if (source === "cloud") {
    return handleCloudQuote(types);
  }
  const quote = pickLocalQuote(types);
  if (!quote) {
    return apiError(503, "QUOTE_UNAVAILABLE", "所选类型暂无本地一言金句。");
  }
  return json({ quote: toPublicQuote(quote) });
}

function parseTaskId(pathname) {
  const match = pathname.match(/^\/api\/tasks\/([1-9]\d*)$/);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

async function routeApi(request, env) {
  const { pathname } = new URL(request.url);
  const method = request.method;

  if (pathname === "/api/auth/login") {
    if (method !== "POST") return methodNotAllowed("POST");
    return handleLogin(request, env);
  }
  if (pathname === "/api/auth/logout") {
    if (method !== "POST") return methodNotAllowed("POST");
    return handleLogout(request, env);
  }
  if (pathname === "/api/auth/session") {
    if (method !== "GET") return methodNotAllowed("GET");
    return handleSession(request, env);
  }

  if (pathname === "/api/tasks") {
    if (method === "GET") return handleGetTasks(request, env);
    if (method === "POST") return handleCreateTask(request, env);
    if (method === "PUT") return handleSaveTasks(request, env);
    return methodNotAllowed("GET, POST, PUT");
  }
  if (pathname === "/api/task-dates") {
    if (method !== "GET") return methodNotAllowed("GET");
    return handleTaskDates(request, env);
  }
  if (pathname === "/api/quote") {
    if (method !== "GET") return methodNotAllowed("GET");
    return handleQuote(request);
  }

  const taskId = parseTaskId(pathname);
  if (taskId !== null) {
    if (method === "PUT") return handleUpdateTask(request, env, taskId);
    if (method === "DELETE") return handleDeleteTask(request, env, taskId);
    return methodNotAllowed("PUT, DELETE");
  }

  return apiError(404, "NOT_FOUND", "接口不存在。");
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    try {
      return await routeApi(request, env);
    } catch (error) {
      if (error instanceof ConfigError) {
        return apiError(
          503,
          "SERVER_NOT_CONFIGURED",
          "服务器尚未配置会话密钥，请联系管理员设置 SESSION_SECRET。",
        );
      }
      console.error("api_error", error instanceof Error ? error.stack : String(error));
      return apiError(500, "INTERNAL_ERROR", "服务器内部错误，请稍后重试。");
    }
  },
};
