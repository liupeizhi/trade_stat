-- =====================================================================
-- 行情落库：为 stock_condition 增加 fqt（复权类型）与唯一索引
--
-- 背景：
--   1. 行情现在会缓存到 stock_condition，历史 K 线命中缓存后不再联网
--   2. 同一只股票同一天在不同复权类型下价格不同，必须用 fqt 区分
--   3. 唯一索引 (code, day, fqt) 让落库可以用 ON DUPLICATE KEY UPDATE 幂等 upsert
--
-- 新库无需执行（sql/init/trade_memo.sql 已包含）。
-- 重复执行会报 Duplicate column / Duplicate key name，可忽略。
-- =====================================================================

ALTER TABLE `stock_condition`
    ADD COLUMN `fqt` TINYINT NOT NULL DEFAULT 0
        COMMENT '复权类型 0=不复权 1=前复权 2=后复权';

ALTER TABLE `stock_condition`
    ADD UNIQUE KEY `uk_code_day_fqt` (`code`, `day`, `fqt`);

-- 校验
-- SHOW COLUMNS FROM stock_condition LIKE 'fqt';
-- SHOW INDEX FROM stock_condition WHERE Key_name = 'uk_code_day_fqt';
