-- 当前持仓当日分时盈亏快照（每交易日逐分钟持久化，供后期分析）
CREATE TABLE IF NOT EXISTS intraday_profit_minute (
    id BIGINT NOT NULL AUTO_INCREMENT,
    day DATE NOT NULL,
    minute VARCHAR(5) NOT NULL,
    total_profit DECIMAL(16,2) DEFAULT NULL COMMENT '当日盈亏（含已实现）',
    current_profit DECIMAL(16,2) DEFAULT NULL COMMENT '相对持仓成本的当前盈亏',
    market_value DECIMAL(18,2) DEFAULT NULL COMMENT '当前持仓市值',
    position_count INT DEFAULT NULL,
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_day_minute (day, minute),
    KEY idx_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='分时盈亏快照';
