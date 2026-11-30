/**
 * 交易评分的展示辅助。
 *
 * 评分本体已经迁到后端（`HistoryScoreService`），口径为：
 *   超额收益 25 / 收益率 20 / 风险控制 20 / 执行质量 15 / 绝对盈亏 10 / 成本磨损 10
 * 前端只负责展示，不再本地计算分数。
 */

/** 总分配色：>=80 绿 / >=60 橙 / 其余红 */
export function scoreTone(total: number): 'bull' | 'warning' | 'bear' {
  if (total >= 80) return 'bull'
  if (total >= 60) return 'warning'
  return 'bear'
}
