-- AI 个股分析：舆情量化数据快照（股吧评论多空统计）
ALTER TABLE stock_analysis_report ADD COLUMN sentiment_json TEXT NULL COMMENT '舆情量化数据快照（JSON）' AFTER risk_json;
