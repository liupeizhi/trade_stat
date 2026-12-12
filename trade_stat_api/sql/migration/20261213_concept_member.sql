-- 概念成分股（持久化，避免每次请求外部接口）
CREATE TABLE IF NOT EXISTS concept_member (
    id BIGINT NOT NULL AUTO_INCREMENT,
    concept_code VARCHAR(10) NOT NULL,
    stock_code VARCHAR(10) NOT NULL,
    stock_name VARCHAR(64) DEFAULT NULL,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_concept_stock (concept_code, stock_code),
    KEY idx_concept (concept_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='概念成分股';
