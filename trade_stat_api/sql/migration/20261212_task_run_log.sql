-- 定时任务运行记录（任务管理页展示最近执行情况）
CREATE TABLE IF NOT EXISTS task_run_log (
    id BIGINT NOT NULL AUTO_INCREMENT,
    task_key VARCHAR(64) NOT NULL,
    started_at DATETIME NOT NULL,
    finished_at DATETIME DEFAULT NULL,
    status VARCHAR(16) NOT NULL COMMENT 'RUNNING / SUCCESS / FAILED',
    message VARCHAR(500) DEFAULT NULL,
    duration_ms BIGINT DEFAULT NULL,
    PRIMARY KEY (id),
    KEY idx_key_time (task_key, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='定时任务运行记录';
