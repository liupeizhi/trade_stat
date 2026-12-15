-- AI 个股分析：排雷量化数据快照
ALTER TABLE stock_analysis_report ADD COLUMN risk_json TEXT NULL COMMENT '排雷量化数据快照（JSON）' AFTER levels_json;
