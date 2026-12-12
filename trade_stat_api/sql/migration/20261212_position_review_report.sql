-- 清仓复盘报告（每笔清仓记录一份，key = code + open_time）
CREATE TABLE IF NOT EXISTS position_review_report (
    id VARCHAR(32) NOT NULL,
    code VARCHAR(10) NOT NULL COMMENT '股票代码',
    term VARCHAR(32) DEFAULT NULL COMMENT '持仓期数（开仓日期）',
    open_time DATETIME NOT NULL COMMENT '开仓时间',
    close_time DATETIME DEFAULT NULL COMMENT '清仓时间',
    content MEDIUMTEXT COMMENT 'AI 复盘正文（markdown）',
    peak_market_value DECIMAL(20,2) DEFAULT NULL COMMENT '最大持仓市值（收益率分母）',
    profit_rate DECIMAL(12,6) DEFAULT NULL COMMENT '收益率 = 最终收益 / 最大持仓市值',
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_code_open (code, open_time),
    KEY idx_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='清仓交易 AI 复盘';
