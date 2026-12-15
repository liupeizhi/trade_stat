-- 选股器：个股每日指标补充市值（亿元）
ALTER TABLE stock_daily_metric ADD COLUMN total_mv DECIMAL(14,2) NULL COMMENT '总市值（亿元）' AFTER vol_ratio;
ALTER TABLE stock_daily_metric ADD COLUMN float_mv DECIMAL(14,2) NULL COMMENT '流通市值（亿元）' AFTER total_mv;
