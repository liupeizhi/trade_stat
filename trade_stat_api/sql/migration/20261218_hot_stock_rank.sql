-- ---------------------------------------------------------------------
-- 20261218 人气热股日快照
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hot_stock_rank (
    id BIGINT NOT NULL AUTO_INCREMENT,
    platform VARCHAR(32) NOT NULL,
    day VARCHAR(10) NOT NULL,
    rank_no INT NOT NULL,
    code VARCHAR(10) NOT NULL,
    name VARCHAR(64) DEFAULT NULL,
    price DECIMAL(12,3) DEFAULT NULL,
    pct DECIMAL(10,3) DEFAULT NULL,
    heat_text VARCHAR(64) DEFAULT NULL,
    rank_chg INT DEFAULT NULL,
    industry VARCHAR(64) DEFAULT NULL,
    concepts VARCHAR(500) DEFAULT NULL,
    tag VARCHAR(255) DEFAULT NULL,
    extra VARCHAR(500) DEFAULT NULL,
    fetched_time DATETIME NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_platform_day_rank (platform, day, rank_no),
    KEY idx_platform_day (platform, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='人气热股每日快照（各平台 Top 100）';

