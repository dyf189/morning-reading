-- 早读 Worker 初始结构
-- 应用：wrangler d1 migrations apply zaodu-db --local|--remote

CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE CHECK (length(username) BETWEEN 3 AND 32),
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL CHECK (length(password_hash) > 20),
  -- 递增此值可使该老师的全部旧会话立即失效（退出登录 / 重置密码）。
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 200),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

-- 大屏只读查询：WHERE active = 1 ORDER BY position, id
CREATE INDEX IF NOT EXISTS idx_tasks_active_position
  ON tasks (active, position, id);

-- 仅在未配置 Workers Rate Limiting Binding 时使用的低成本兜底限流表。
CREATE TABLE IF NOT EXISTS login_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  failures INTEGER NOT NULL CHECK (failures >= 0)
);

-- 初始三条任务，与原静态页面保持一致。
INSERT OR IGNORE INTO tasks (id, content, position, active, updated_at, updated_by) VALUES
  (1, '前两单元四篇课文，精读细读', 0, 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000, ''),
  (2, '周六周天两套测试卷的应用文范文', 1, 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000, ''),
  (3, '复习笔记', 2, 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000, '');
