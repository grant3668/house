-- 创建用户期望数据表
CREATE TABLE IF NOT EXISTS user_expectations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL UNIQUE,
    family_members INTEGER,
    desired_area REAL,
    desired_rooms INTEGER,
    down_payment INTEGER,
    loan_years INTEGER,
    total_budget INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

-- 为user_id创建唯一索引
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_expectations_user_id ON user_expectations(user_id);
