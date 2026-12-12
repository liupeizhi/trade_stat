-- 分红送转 / 除权除息事件（每天首次查询行情时检测）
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
