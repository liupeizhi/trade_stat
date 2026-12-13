-- 市场看板 v2：全市场日 K（趋势/量能计算）、股票池、行业成分
CREATE TABLE IF NOT EXISTS stock_daily_kline (
    code VARCHAR(10) NOT NULL,
    day DATE NOT NULL,
    open DECIMAL(12,3) DEFAULT NULL,
    high DECIMAL(12,3) DEFAULT NULL,
    low DECIMAL(12,3) DEFAULT NULL,
    close DECIMAL(12,3) DEFAULT NULL,
    volume DECIMAL(20,0) DEFAULT NULL,
    amount DECIMAL(20,2) DEFAULT NULL,
    PRIMARY KEY (code, day),
    KEY idx_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='全市场日K（同花顺批量历史 + 每日快照）';

CREATE TABLE IF NOT EXISTS market_stock_universe (
    code VARCHAR(10) NOT NULL,
    name VARCHAR(64) DEFAULT NULL,
    updated_day DATE DEFAULT NULL,
    PRIMARY KEY (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='市场看板股票池（最近一次全市场快照）';

CREATE TABLE IF NOT EXISTS industry_member (
    industry_code VARCHAR(12) NOT NULL,
    industry_name VARCHAR(64) DEFAULT NULL,
    stock_code VARCHAR(10) NOT NULL,
    stock_name VARCHAR(64) DEFAULT NULL,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (industry_code, stock_code),
    KEY idx_stock (stock_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='同花顺二级行业成分（8811xx/8812xx）';
