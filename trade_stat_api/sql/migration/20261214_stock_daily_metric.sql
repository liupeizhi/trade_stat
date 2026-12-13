-- 每日个股指标快照（换手率/量比/涨跌幅），供看板指标下钻明细使用
CREATE TABLE IF NOT EXISTS stock_daily_metric (
    day DATE NOT NULL,
    code VARCHAR(10) NOT NULL,
    pct DECIMAL(10,3) DEFAULT NULL,
    turnover_rate DECIMAL(10,3) DEFAULT NULL,
    vol_ratio DECIMAL(10,3) DEFAULT NULL,
    PRIMARY KEY (day, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='每日个股换手/量比/涨跌幅快照';
