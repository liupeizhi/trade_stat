-- 分钟级分时归档（从部署日起逐日累积，支持回看历史某天的分时）
CREATE TABLE IF NOT EXISTS stock_intraday_minute (
    id BIGINT NOT NULL AUTO_INCREMENT,
    code VARCHAR(10) NOT NULL COMMENT '股票代码',
    day DATE NOT NULL COMMENT '交易日',
    minute VARCHAR(5) NOT NULL COMMENT '时间 HH:mm',
    price DECIMAL(12,3) NOT NULL COMMENT '最新价',
    pre_close DECIMAL(12,3) DEFAULT NULL COMMENT '当日昨收',
    volume BIGINT DEFAULT NULL COMMENT '成交量（手）',
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_code_day_minute (code, day, minute),
    KEY idx_code_day (code, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='分钟分时归档';
