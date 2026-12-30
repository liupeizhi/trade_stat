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

