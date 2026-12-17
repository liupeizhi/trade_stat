-- 自选股「持有过」标记 + 历史清仓存量补入（可重复执行）
SET @col_exists = (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'stock_watchlist' AND column_name = 'ever_held');
SET @ddl = IF(@col_exists = 0,
    "ALTER TABLE stock_watchlist ADD COLUMN ever_held TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否持有过（历史清仓/清仓自动加入）'",
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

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
