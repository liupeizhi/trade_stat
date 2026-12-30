-- ---------------------------------------------------------------------
-- 20261227 选股器全市场特征日缓存
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS screener_feature_snapshot (
    day VARCHAR(10) NOT NULL,
    data LONGTEXT NOT NULL,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='选股器全市场特征日缓存（JSON）';

