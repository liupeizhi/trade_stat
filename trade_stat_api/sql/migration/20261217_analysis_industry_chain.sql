-- AI 个股分析：产业链与行业地位数据快照（行业/同行对比/市占率样本）
ALTER TABLE stock_analysis_report ADD COLUMN industry_chain_json TEXT NULL COMMENT '产业链与行业地位数据快照（JSON）' AFTER sentiment_json;
