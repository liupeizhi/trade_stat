-- AI 分析任务执行记录（每次流式请求都记一条，含失败与耗时）
CREATE TABLE IF NOT EXISTS ai_task_log (
    id BIGINT NOT NULL AUTO_INCREMENT,
    task_type VARCHAR(16) NOT NULL COMMENT 'stock=个股分析 review=清仓复盘',
    code VARCHAR(10) NOT NULL,
    name VARCHAR(64) DEFAULT NULL,
    term VARCHAR(32) DEFAULT NULL,
    status VARCHAR(16) NOT NULL COMMENT 'RUNNING / SUCCESS / FAILED',
    started_at DATETIME NOT NULL,
    finished_at DATETIME DEFAULT NULL,
    duration_ms BIGINT DEFAULT NULL,
    message VARCHAR(500) DEFAULT NULL,
    report_id VARCHAR(32) DEFAULT NULL COMMENT '成功时对应报告 id',
    content_chars INT DEFAULT NULL,
    prompt_tokens INT DEFAULT NULL,
    completion_tokens INT DEFAULT NULL,
    total_tokens INT DEFAULT NULL,
    PRIMARY KEY (id),
    KEY idx_type_time (task_type, started_at),
    KEY idx_time (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI 分析任务执行记录';

-- 回填历史报告（一次性；已存在则跳过）
INSERT INTO ai_task_log (task_type, code, name, term, status, started_at, finished_at, report_id, content_chars)
SELECT 'stock', r.code, r.name, NULL, 'SUCCESS', r.created_time, r.created_time, r.id, CHAR_LENGTH(r.content)
FROM stock_analysis_report r
WHERE NOT EXISTS (SELECT 1 FROM ai_task_log l WHERE l.report_id = r.id);

INSERT INTO ai_task_log (task_type, code, name, term, status, started_at, finished_at, report_id, content_chars)
SELECT 'review', p.code, NULL, p.term, 'SUCCESS', COALESCE(p.created_time, p.updated_time),
       COALESCE(p.updated_time, p.created_time), p.id, CHAR_LENGTH(p.content)
FROM position_review_report p
WHERE NOT EXISTS (SELECT 1 FROM ai_task_log l WHERE l.report_id = p.id);
