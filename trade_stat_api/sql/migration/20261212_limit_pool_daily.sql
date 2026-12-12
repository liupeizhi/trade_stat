-- 连板梯队原始池按日归档（ZT=涨停池 / ZB=炸板池 / DT=跌停池）
CREATE TABLE IF NOT EXISTS limit_pool_daily (
    id BIGINT NOT NULL AUTO_INCREMENT,
    day DATE NOT NULL,
    pool_type VARCHAR(4) NOT NULL,
    code VARCHAR(10) NOT NULL,
    market TINYINT DEFAULT NULL,
    name VARCHAR(64) DEFAULT NULL,
    price DECIMAL(12,3) DEFAULT NULL,
    change_pct DECIMAL(10,3) DEFAULT NULL,
    boards INT DEFAULT NULL COMMENT 'ZT: 连板数 lbc / DT: 连跌天数 days',
    industry VARCHAR(64) DEFAULT NULL,
    seal_fund DECIMAL(20,2) DEFAULT NULL,
    first_seal_time INT DEFAULT NULL COMMENT 'HHMMSS',
    last_seal_time INT DEFAULT NULL,
    broken_times INT DEFAULT NULL,
    zt_days INT DEFAULT NULL,
    zt_count INT DEFAULT NULL,
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_day_type_code (day, pool_type, code),
    KEY idx_day_type (day, pool_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='连板梯队原始池（按日持久化）';
