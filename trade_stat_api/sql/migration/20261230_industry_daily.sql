-- ---------------------------------------------------------------------
-- 20261230 行业每日快照（成分股日K聚合，供行业分析页面与 RPS 轮动）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS industry_daily (
    day DATE NOT NULL,
    code VARCHAR(12) NOT NULL,
    name VARCHAR(64) DEFAULT NULL,
    pct DECIMAL(10,3) DEFAULT NULL,
    amount DECIMAL(20,2) DEFAULT NULL,
    up_count INT DEFAULT NULL,
    down_count INT DEFAULT NULL,
    flat_count INT DEFAULT NULL,
    member_count INT DEFAULT NULL,
    leader_name VARCHAR(64) DEFAULT NULL,
    leader_code VARCHAR(10) DEFAULT NULL,
    leader_pct DECIMAL(10,3) DEFAULT NULL,
    heat_score DECIMAL(10,2) DEFAULT NULL,
    risk_score DECIMAL(10,2) DEFAULT NULL,
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (day, code),
    KEY idx_code_day (code, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='行业每日快照（成分股日K聚合）';
