-- 历史清仓交易评分（v2 口径）
-- 见 HistoryScoreService：超额收益25 / 收益率20 / 风险控制20 / 执行质量15 / 绝对盈亏10 / 成本磨损10
ALTER TABLE stock_history_position
    ADD COLUMN score         DECIMAL(5, 1) NULL COMMENT '交易评分 0-100（v2 口径）',
    ADD COLUMN score_detail  TEXT         NULL COMMENT '六维得分与指标明细 JSON',
    ADD COLUMN score_version VARCHAR(8)   NULL COMMENT '评分口径版本，如 v2',
    ADD COLUMN scored_at     DATETIME     NULL COMMENT '评分时间';

ALTER TABLE stock_history_position ADD INDEX idx_score (score);
