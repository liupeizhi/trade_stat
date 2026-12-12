-- AI 个股分析报告（新增表，不改动现有数据）
CREATE TABLE IF NOT EXISTS stock_analysis_report (
    id VARCHAR(32) NOT NULL COMMENT '主键',
    code VARCHAR(10) NOT NULL COMMENT '股票代码',
    name VARCHAR(64) DEFAULT NULL COMMENT '股票名称',
    focus VARCHAR(500) DEFAULT NULL COMMENT '用户关注点',
    content MEDIUMTEXT COMMENT 'AI 报告正文（markdown）',
    summary VARCHAR(500) DEFAULT NULL COMMENT '关键价位摘要',
    close_price DECIMAL(12,3) DEFAULT NULL COMMENT '生成时收盘价',
    levels_json TEXT COMMENT '关键价位快照（JSON）',
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    PRIMARY KEY (id),
    KEY idx_created (created_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI 个股分析报告';
