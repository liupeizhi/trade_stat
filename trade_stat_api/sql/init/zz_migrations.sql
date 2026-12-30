-- =====================================================================
-- 增量迁移汇总（在 trade_memo.sql 之后执行，文件名 zz_ 前缀保证排序靠后）
--
-- 背景：
--   sql/init/trade_memo.sql 是 2022 年的基础库 dump，后续新增的表/字段
--   只记录在 sql/migration/ 里。docker-compose 仅挂载 sql/init 目录，
--   导致全新数据库缺少这些对象，后端启动后大量 "Table doesn't exist"。
--
-- 本文件把 sql/migration/ 中「trade_memo.sql 尚未包含」的内容合并为一份
-- 可重复执行的脚本（幂等）：
--   - 建表统一使用 CREATE TABLE IF NOT EXISTS
--   - 加字段/索引通过 information_schema 判断后再 ALTER
-- 新库由 docker-entrypoint-initdb.d 自动执行；存量库可手动执行本文件或
-- scripts/apply_migrations.sh。
-- =====================================================================

CREATE DATABASE IF NOT EXISTS trade_memo;
USE trade_memo;

-- ---------------------------------------------------------------------
-- 幂等加列 / 加索引的辅助存储过程
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS ts_add_column;
DROP PROCEDURE IF EXISTS ts_add_index;

DELIMITER $$
CREATE PROCEDURE ts_add_column(IN p_table VARCHAR(64), IN p_column VARCHAR(64), IN p_ddl TEXT)
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
    ) THEN
        SET @ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_ddl);
        PREPARE stmt FROM @ddl;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END$$

CREATE PROCEDURE ts_add_index(IN p_table VARCHAR(64), IN p_index VARCHAR(64), IN p_ddl TEXT)
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
    ) THEN
        SET @ddl = CONCAT('ALTER TABLE `', p_table, '` ADD ', p_ddl);
        PREPARE stmt FROM @ddl;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END$$
DELIMITER ;

-- ---------------------------------------------------------------------
-- 2026-11-30 历史清仓交易评分（v2 口径）
-- ---------------------------------------------------------------------
CALL ts_add_column('stock_history_position', 'score', "DECIMAL(5,1) NULL COMMENT '交易评分 0-100（v2 口径）'");
CALL ts_add_column('stock_history_position', 'score_detail', "TEXT NULL COMMENT '六维得分与指标明细 JSON'");
CALL ts_add_column('stock_history_position', 'score_version', "VARCHAR(8) NULL COMMENT '评分口径版本，如 v2'");
CALL ts_add_column('stock_history_position', 'scored_at', "DATETIME NULL COMMENT '评分时间'");
CALL ts_add_index('stock_history_position', 'idx_score', 'INDEX `idx_score` (`score`)');

-- ---------------------------------------------------------------------
-- 20261212 AI 厂商配置
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_setting (
    provider VARCHAR(32) NOT NULL COMMENT '厂商标识：deepseek/glm/qwen/moonshot/openai/custom',
    base_url VARCHAR(255) NOT NULL COMMENT 'OpenAI 兼容 base url',
    api_key VARCHAR(255) DEFAULT NULL COMMENT 'API Key',
    model VARCHAR(64) NOT NULL COMMENT '模型名',
    active TINYINT NOT NULL DEFAULT 0 COMMENT '是否当前使用（全局只有一个 1）',
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI 厂商配置';

-- ---------------------------------------------------------------------
-- 20261212 AI 个股分析报告（含 20261215 的 risk_json / sentiment_json、20261217 的 industry_chain_json）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_analysis_report (
    id VARCHAR(32) NOT NULL COMMENT '主键',
    code VARCHAR(10) NOT NULL COMMENT '股票代码',
    name VARCHAR(64) DEFAULT NULL COMMENT '股票名称',
    focus VARCHAR(500) DEFAULT NULL COMMENT '用户关注点',
    content MEDIUMTEXT COMMENT 'AI 报告正文（markdown）',
    summary VARCHAR(500) DEFAULT NULL COMMENT '关键价位摘要',
    close_price DECIMAL(12,3) DEFAULT NULL COMMENT '生成时收盘价',
    levels_json TEXT COMMENT '关键价位快照（JSON）',
    risk_json TEXT NULL COMMENT '排雷量化数据快照（JSON）',
    sentiment_json TEXT NULL COMMENT '舆情量化数据快照（JSON）',
    industry_chain_json TEXT NULL COMMENT '产业链与行业地位数据快照（JSON）',
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    PRIMARY KEY (id),
    KEY idx_created (created_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI 个股分析报告';

-- 兼容已存在旧版表（只有 levels_json）的库
CALL ts_add_column('stock_analysis_report', 'risk_json', "TEXT NULL COMMENT '排雷量化数据快照（JSON）'");
CALL ts_add_column('stock_analysis_report', 'sentiment_json', "TEXT NULL COMMENT '舆情量化数据快照（JSON）'");
CALL ts_add_column('stock_analysis_report', 'industry_chain_json', "TEXT NULL COMMENT '产业链与行业地位数据快照（JSON）'");

-- ---------------------------------------------------------------------
-- 20261212 清仓复盘报告
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS position_review_report (
    id VARCHAR(32) NOT NULL,
    code VARCHAR(10) NOT NULL COMMENT '股票代码',
    term VARCHAR(32) DEFAULT NULL COMMENT '持仓期数（开仓日期）',
    open_time DATETIME NOT NULL COMMENT '开仓时间',
    close_time DATETIME DEFAULT NULL COMMENT '清仓时间',
    content MEDIUMTEXT COMMENT 'AI 复盘正文（markdown）',
    peak_market_value DECIMAL(20,2) DEFAULT NULL COMMENT '最大持仓市值（收益率分母）',
    profit_rate DECIMAL(12,6) DEFAULT NULL COMMENT '收益率 = 最终收益 / 最大持仓市值',
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_code_open (code, open_time),
    KEY idx_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='清仓交易 AI 复盘';

-- ---------------------------------------------------------------------
-- 20261212 AI 分析任务执行记录
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_task_log (
    id BIGINT NOT NULL AUTO_INCREMENT,
    task_type VARCHAR(16) NOT NULL COMMENT 'stock=个股分析 review=清仓复盘',
    code VARCHAR(10) NOT NULL,
    name VARCHAR(64) DEFAULT NULL,
    term VARCHAR(32) DEFAULT NULL,
    status VARCHAR(16) NOT NULL COMMENT 'RUNNING / SUCCESS / FAILED',
    started_at DATETIME NOT NULL,
    finished_at DATETIME DEFAULT NULL,
    duration_ms BIGINT DEFAULT NULL,
    message VARCHAR(500) DEFAULT NULL,
    report_id VARCHAR(32) DEFAULT NULL COMMENT '成功时对应报告 id',
    content_chars INT DEFAULT NULL,
    prompt_tokens INT DEFAULT NULL,
    completion_tokens INT DEFAULT NULL,
    total_tokens INT DEFAULT NULL,
    PRIMARY KEY (id),
    KEY idx_type_time (task_type, started_at),
    KEY idx_time (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI 分析任务执行记录';

-- ---------------------------------------------------------------------
-- 20261212 概念每日快照
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 20261212 分时盈亏快照
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 20261212 连板梯队原始池
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 20261212 分红送转事件
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_corporate_action (
    id BIGINT NOT NULL AUTO_INCREMENT,
    code VARCHAR(10) NOT NULL,
    ex_date DATE NOT NULL COMMENT '除权除息日',
    cash_div_per10 DECIMAL(12,4) DEFAULT NULL COMMENT '每10股派息（元，税前）',
    bonus_ratio_per10 DECIMAL(12,4) DEFAULT NULL COMMENT '每10股送转（股）',
    plan_profile VARCHAR(255) DEFAULT NULL COMMENT '分配方案原文',
    report_date DATE DEFAULT NULL COMMENT '报告期',
    detected_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_code_ex (code, ex_date),
    KEY idx_ex_date (ex_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='分红送转事件';

-- ---------------------------------------------------------------------
-- 20261212 分钟分时归档
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 20261212 自选股
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_watchlist (
    id BIGINT NOT NULL AUTO_INCREMENT,
    code VARCHAR(10) NOT NULL,
    name VARCHAR(64) DEFAULT NULL,
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='自选股';

-- ---------------------------------------------------------------------
-- 20261212 定时任务运行记录
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task_run_log (
    id BIGINT NOT NULL AUTO_INCREMENT,
    task_key VARCHAR(64) NOT NULL,
    started_at DATETIME NOT NULL,
    finished_at DATETIME DEFAULT NULL,
    status VARCHAR(16) NOT NULL COMMENT 'RUNNING / SUCCESS / FAILED',
    message VARCHAR(500) DEFAULT NULL,
    duration_ms BIGINT DEFAULT NULL,
    PRIMARY KEY (id),
    KEY idx_key_time (task_key, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='定时任务运行记录';

-- ---------------------------------------------------------------------
-- 20261213 概念成分股
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 20261213 数据源开关 / Key 配置
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS data_source_setting (
    source_key VARCHAR(32) NOT NULL,
    enabled TINYINT NOT NULL DEFAULT 1,
    api_key VARCHAR(255) DEFAULT NULL,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (source_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='数据源配置';

-- ---------------------------------------------------------------------
-- 20261213 市场看板每日快照 + 自定义布局
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS market_dashboard_daily (
    day DATE NOT NULL,
    data_json MEDIUMTEXT NOT NULL,
    created_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='市场看板每日快照';

CREATE TABLE IF NOT EXISTS dashboard_layout (
    id TINYINT NOT NULL DEFAULT 1,
    layout_json TEXT NOT NULL,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='市场看板自定义布局';

-- ---------------------------------------------------------------------
-- 20261214 市场看板可配置项
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dashboard_setting (
    k VARCHAR(64) NOT NULL,
    v MEDIUMTEXT NOT NULL,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (k)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='市场看板配置（情绪评分权重/区间等）';

-- ---------------------------------------------------------------------
-- 20261214 市场看板 v2：全市场日 K / 股票池 / 行业成分
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 20261214 每日个股指标（含 20261215 的 total_mv / float_mv）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_daily_metric (
    day DATE NOT NULL,
    code VARCHAR(10) NOT NULL,
    pct DECIMAL(10,3) DEFAULT NULL,
    turnover_rate DECIMAL(10,3) DEFAULT NULL,
    vol_ratio DECIMAL(10,3) DEFAULT NULL,
    total_mv DECIMAL(14,2) NULL COMMENT '总市值（亿元）',
    float_mv DECIMAL(14,2) NULL COMMENT '流通市值（亿元）',
    PRIMARY KEY (day, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='每日个股换手/量比/涨跌幅快照';

-- 兼容已存在旧版表（无 total_mv / float_mv）的库
CALL ts_add_column('stock_daily_metric', 'total_mv', "DECIMAL(14,2) NULL COMMENT '总市值（亿元）'");
CALL ts_add_column('stock_daily_metric', 'float_mv', "DECIMAL(14,2) NULL COMMENT '流通市值（亿元）'");

-- ---------------------------------------------------------------------
-- 20261217 自选股「持有过」标记 + 历史清仓补入
-- ---------------------------------------------------------------------
CALL ts_add_column('stock_watchlist', 'ever_held', "TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否持有过（历史清仓/清仓自动加入）'");

INSERT INTO stock_watchlist (code, name, ever_held)
SELECT h.code, COALESCE(MAX(mu.name), MAX(si.name)), 1
FROM (SELECT DISTINCT code FROM stock_history_position WHERE code IS NOT NULL AND code <> '') h
LEFT JOIN stock_info si ON si.code = h.code
    AND si.market IN ('sh', 'sz') AND si.type IN ('GP-A', 'QDII-ETF', 'ETF', 'GP-A-KCB')
LEFT JOIN market_stock_universe mu ON mu.code = h.code
GROUP BY h.code
ON DUPLICATE KEY UPDATE ever_held = 1, name = COALESCE(VALUES(name), stock_watchlist.name);

-- 历史补入时可能取到同名错配的旧名称，用股票池名称校正「持有过」股票
UPDATE stock_watchlist w
JOIN market_stock_universe mu ON mu.code = w.code
SET w.name = mu.name
WHERE w.ever_held = 1 AND mu.name IS NOT NULL AND mu.name <> '';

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

-- ---------------------------------------------------------------------
-- 20261227 选股器全市场特征日缓存
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS screener_feature_snapshot (
    day VARCHAR(10) NOT NULL,
    data LONGTEXT NOT NULL,
    updated_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='选股器全市场特征日缓存（JSON）';

-- ---------------------------------------------------------------------
-- 20261227 自选股加入/删除历史（K线标记用）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_watchlist_history (
    id BIGINT NOT NULL AUTO_INCREMENT,
    code VARCHAR(10) NOT NULL,
    event_type VARCHAR(8) NOT NULL COMMENT 'ADD / REMOVE',
    event_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_code_time (code, event_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='自选股加入/删除历史';

-- 存量自选股补一条加入记录（仅当历史表无该股票记录时）
INSERT INTO stock_watchlist_history (code, event_type, event_time)
SELECT w.code, 'ADD', w.created_time
FROM stock_watchlist w
LEFT JOIN stock_watchlist_history h ON h.code = w.code
WHERE h.id IS NULL;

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

-- 清理辅助存储过程
DROP PROCEDURE IF EXISTS ts_add_column;
DROP PROCEDURE IF EXISTS ts_add_index;
