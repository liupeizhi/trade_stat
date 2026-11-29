-- =====================================================================
-- 为存量库补充 stock_info.status 与索引
--
-- 背景：/stockInfo/syncAll 需要 status 字段来标记「疑似退市」，
--       并靠 (code, market) 索引加速同步时的比对。
--
-- 新库无需执行（sql/init/trade_memo.sql 里已包含）。
-- 执行一次即可，重复执行会报 Duplicate column，可忽略。
-- =====================================================================

ALTER TABLE `stock_info`
    ADD COLUMN `status` TINYINT NOT NULL DEFAULT 1
        COMMENT '1=正常 0=疑似退市（同步时未出现在最新快照）';

ALTER TABLE `stock_info`
    ADD INDEX `idx_code_market` (`code`, `market`);

-- 校验
-- SHOW COLUMNS FROM stock_info LIKE 'status';
-- SHOW INDEX FROM stock_info WHERE Key_name = 'idx_code_market';
