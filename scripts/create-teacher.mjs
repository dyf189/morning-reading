#!/usr/bin/env node
/**
 * 管理员手动创建/重置老师账号（无公开注册）。
 *
 * 用法：
 *   node scripts/create-teacher.mjs --username liu --name "刘老师" --iterations 5000
 *
 * 输出：
 *   - 终端打印一次随机密码（不写入 SQL 文件）
 *   - .wrangler/teacher-sql/create-<username>.sql（只包含 PBKDF2 哈希）
 * 然后手动执行生成的 SQL：
 *   npx wrangler d1 execute zaodu-db --local  --file=.wrangler/teacher-sql/create-<username>.sql
 *   npx wrangler d1 execute zaodu-db --remote --file=.wrangler/teacher-sql/create-<username>.sql
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  PBKDF2_DEFAULT_ITERATIONS,
  PBKDF2_MAX_ITERATIONS,
  PBKDF2_MIN_ITERATIONS,
  hashPassword,
} from "../src/auth.js";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function fail(message) {
  console.error(`错误：${message}`);
  process.exit(1);
}

function sqlString(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

function printHelp() {
  console.log(`管理员手动创建老师账号（不会开放公开注册）

用法：
  npm run teacher:new -- --username <用户名> [--name <显示名>] [--iterations 5000] [--out <SQL路径>]

说明：
  --username    3-32 位，只允许小写字母、数字、点、下划线、连字符；首字符必须是字母或数字。
  --name        可选，显示名，默认同用户名。
  --iterations  可选，PBKDF2 迭代次数，范围 ${PBKDF2_MIN_ITERATIONS}-${PBKDF2_MAX_ITERATIONS}，默认 ${PBKDF2_DEFAULT_ITERATIONS}（需实测，不建议低于 5,000）。
  --out         可选，生成的 SQL 路径，默认 .wrangler/teacher-sql/create-<用户名>.sql。

随机密码会在终端只显示一次，请私密交给老师；SQL 文件只保存哈希。`);
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        username: { type: "string", short: "u" },
        name: { type: "string", short: "n" },
        iterations: { type: "string", short: "i" },
        out: { type: "string", short: "o" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    fail(`${error.message}\n可运行 npm run teacher:new -- --help 查看用法。`);
  }

  const { values } = parsed;
  if (values.help) {
    printHelp();
    return;
  }
  if (!values.username) fail("缺少 --username。");

  const username = values.username.trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) {
    fail("用户名需为 3-32 位小写字母、数字、点、下划线或连字符，且以字母或数字开头。");
  }

  const rawName = (values.name || username).trim().replace(/\s+/g, " ");
  if ([...rawName].length < 1 || [...rawName].length > 48) {
    fail("显示名需为 1-48 个字符。");
  }

  const envIterations = process.env.PBKDF2_DEFAULT_ITERATIONS;
  const iterationsText = values.iterations ?? envIterations ?? String(PBKDF2_DEFAULT_ITERATIONS);
  if (!/^\d+$/.test(iterationsText)) fail("--iterations 必须是整数。");
  const iterations = Number(iterationsText);
  if (
    !Number.isSafeInteger(iterations) ||
    iterations < PBKDF2_MIN_ITERATIONS ||
    iterations > PBKDF2_MAX_ITERATIONS
  ) {
    fail(`迭代次数需在 ${PBKDF2_MIN_ITERATIONS}-${PBKDF2_MAX_ITERATIONS} 之间。`);
  }

  // 32 随机字节 = 256 位熵；base64url 后 43 个字符。
  const password = randomBytes(32).toString("base64url");
  const passwordHash = await hashPassword(password, iterations);

  const outputPath = path.resolve(
    PROJECT_ROOT,
    values.out || path.join(".wrangler", "teacher-sql", `create-${username}.sql`),
  );
  mkdirSync(path.dirname(outputPath), { recursive: true });

  const now = Date.now();
  const sql = `-- 老师账号：${username}。只包含 PBKDF2 哈希，不包含明文密码。
-- 重新执行会重置密码，并递增 session_version，使该老师现有会话立即失效。
INSERT INTO teachers (username, display_name, password_hash, created_at, updated_at)
VALUES (${sqlString(username)}, ${sqlString(rawName)}, ${sqlString(passwordHash)}, ${now}, ${now})
ON CONFLICT(username) DO UPDATE SET
  display_name = excluded.display_name,
  password_hash = excluded.password_hash,
  session_version = session_version + 1,
  updated_at = excluded.updated_at;
`;
  writeFileSync(outputPath, sql, { encoding: "utf8", mode: 0o600 });

  console.log("");
  console.log("老师账号已生成（不会开放公开注册）");
  console.log(`  用户名：${username}`);
  console.log(`  显示名：${rawName}`);
  console.log(`  PBKDF2 迭代：${iterations}`);
  console.log(`  SQL 文件：${path.relative(PROJECT_ROOT, outputPath)}`);
  console.log("");
  console.log("一次性随机密码（只显示这一次，请立即私密保存并交给老师）：");
  console.log(`  ${password}`);
  console.log("");
  console.log("写入本地 D1：");
  console.log(
    `  npx wrangler d1 execute zaodu-db --local --file=${path.relative(PROJECT_ROOT, outputPath)}`,
  );
  console.log("写入线上 D1：");
  console.log(
    `  npx wrangler d1 execute zaodu-db --remote --file=${path.relative(PROJECT_ROOT, outputPath)}`,
  );
  console.log("");
}

main().catch((error) => {
  console.error("生成老师账号失败：", error.message);
  process.exit(1);
});
