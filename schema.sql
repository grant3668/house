-- 购房阶段表
CREATE TABLE IF NOT EXISTS phases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    order_number INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 步骤表
CREATE TABLE IF NOT EXISTS steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phase_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    estimated_duration TEXT,
    order_number INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (phase_id) REFERENCES phases(id)
);

-- 费用项目表
CREATE TABLE IF NOT EXISTS cost_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    step_id INTEGER,
    phase_id INTEGER,
    name TEXT NOT NULL,
    description TEXT,
    estimated_cost_min INTEGER,
    estimated_cost_max INTEGER,
    currency TEXT DEFAULT 'JPY',
    is_optional BOOLEAN DEFAULT 0,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (step_id) REFERENCES steps(id),
    FOREIGN KEY (phase_id) REFERENCES phases(id)
);

-- 用户进度追踪表
CREATE TABLE IF NOT EXISTS user_progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    step_id INTEGER NOT NULL,
    status TEXT DEFAULT 'pending', -- pending, in_progress, completed
    actual_cost INTEGER,
    notes TEXT,
    started_at DATETIME,
    completed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (step_id) REFERENCES steps(id)
);

-- 用户实际费用记录表
CREATE TABLE IF NOT EXISTS user_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    cost_item_id INTEGER NOT NULL,
    actual_amount INTEGER NOT NULL,
    payment_date DATE,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (cost_item_id) REFERENCES cost_items(id)
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_steps_phase ON steps(phase_id);
CREATE INDEX IF NOT EXISTS idx_cost_items_step ON cost_items(step_id);
CREATE INDEX IF NOT EXISTS idx_cost_items_phase ON cost_items(phase_id);
CREATE INDEX IF NOT EXISTS idx_user_progress_user ON user_progress(user_id);
CREATE INDEX IF NOT EXISTS idx_user_progress_step ON user_progress(step_id);
CREATE INDEX IF NOT EXISTS idx_user_costs_user ON user_costs(user_id);
