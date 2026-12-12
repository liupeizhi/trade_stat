-- 概念每日快照（概念分析日期回看 + RPS 轮动）
CREATE TABLE IF NOT EXISTS concept_daily (
    id BIGINT NOT NULL AUTO_INCREMENT,
    day DATE NOT NULL,
    code VARCHAR(10) NOT NULL,
    name VARCHAR(64) DEFAULT NULL,
    pct DECIMAL(10,3) DEFAULT NULL,
    amount DECIMAL(20,2) DEFAULT NULL,
    main_inflow DECIMAL(20,2) DEFAULT NULL,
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
    PRIMARY KEY (id),
    UNIQUE KEY uk_day_code (day, code),
    KEY idx_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='概念每日快照';
