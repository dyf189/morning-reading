-- 任务改为按日期布置。
-- 现有任务归到 migration 执行当天（Asia/Shanghai，UTC+8）。
-- 重建表是为了加入 plan_date NOT NULL 约束和新的日期索引。

CREATE TABLE tasks_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_date TEXT NOT NULL CHECK (length(plan_date) = 10),
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 200),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

INSERT INTO tasks_v2 (id, plan_date, content, position, active, updated_at, updated_by)
SELECT
  id,
  date('now', '+8 hours'),
  content,
  position,
  active,
  updated_at,
  updated_by
FROM tasks;

DROP TABLE tasks;

ALTER TABLE tasks_v2 RENAME TO tasks;

-- 大屏/编辑页共同的主查询：
-- WHERE active = 1 AND plan_date = ? ORDER BY position, id
CREATE INDEX IF NOT EXISTS idx_tasks_date_position
  ON tasks (active, plan_date, position, id);

-- 编辑页右侧日期列表：
-- SELECT plan_date, COUNT(*) FROM tasks WHERE active = 1 GROUP BY plan_date
CREATE INDEX IF NOT EXISTS idx_tasks_active_date
  ON tasks (active, plan_date);
