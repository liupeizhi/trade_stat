/**
 * 交易评分计算 —— 纯前端计算，不调用后端。
 *
 * 完全照搬旧版 `position/history/components/StockTable` 的 calculateScore：
 *   收益评分     满分 40，按 profitRate 分档
 *   持仓时间评分 满分 20，按 holdDays 分档
 *   时机评分     满分 20，按 opt + profitRate 分档
 *   风险控制评分 满分 20，按 |profitRate| 分档
 * 总分 = 四项之和，并按阈值生成说明文字。
 */

export interface ScoreInput {
  code: string
  tradeTime: string
  opt: number
  profitRate?: number | null
  holdDays?: number | null
}

export interface ScoreResult extends ScoreInput {
  totalScore: number
  dimensionScores: Record<string, number>
  scoreDescription: string
}

/** 字符串哈希（旧版用它生成 tradeId） */
export function hashCode(str: string): number {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash = hash & hash
  }
  return Math.abs(hash)
}

export function calculateScore(data: ScoreInput): ScoreResult {
  const dimensionScores: Record<string, number> = {}

  // ===== 收益评分（40 分）=====
  let profitScore = 20
  if (data.profitRate) {
    const rate = data.profitRate
    if (rate >= 0.3) profitScore = 40
    else if (rate >= 0.2) profitScore = 35
    else if (rate >= 0.1) profitScore = 30
    else if (rate >= 0) profitScore = 25
    else if (rate >= -0.05) profitScore = 20
    else if (rate >= -0.1) profitScore = 15
    else if (rate >= -0.2) profitScore = 10
    else profitScore = 5
  }
  dimensionScores['收益评分'] = profitScore

  // ===== 持仓时间评分（20 分）=====
  let holdTimeScore = 10
  if (data.holdDays) {
    const days = data.holdDays
    if (days >= 7 && days <= 30) holdTimeScore = 20
    else if (days >= 3 && days <= 6) holdTimeScore = 15
    else if (days >= 31 && days <= 60) holdTimeScore = 15
    else if (days === 1 || days === 2) holdTimeScore = 10
    else if (days > 60) holdTimeScore = 10
    else holdTimeScore = 5
  }
  dimensionScores['持仓时间评分'] = holdTimeScore

  // ===== 时机评分（20 分）=====
  let timingScore = 10
  if (data.opt && data.profitRate) {
    const rate = data.profitRate
    if (rate > 0) timingScore = 20
    else if (rate > -0.05) timingScore = 15
    else if (rate > -0.1) timingScore = 10
    else timingScore = 5
  }
  dimensionScores['时机评分'] = timingScore

  // ===== 风险控制评分（20 分）=====
  let riskScore = 10
  if (data.profitRate) {
    const rate = Math.abs(data.profitRate)
    if (rate <= 0.05) riskScore = 20
    else if (rate <= 0.1) riskScore = 15
    else if (rate <= 0.2) riskScore = 10
    else riskScore = 5
  }
  dimensionScores['风险控制评分'] = riskScore

  const totalScore = Object.values(dimensionScores).reduce((sum, s) => sum + s, 0)

  // ===== 说明文字 =====
  let description = ''
  if (totalScore >= 90) description = '优秀的交易操作！'
  else if (totalScore >= 80) description = '良好的交易操作。'
  else if (totalScore >= 70) description = '不错的交易操作，有改进空间。'
  else if (totalScore >= 60) description = '一般的交易操作，需要注意改进。'
  else description = '较差的交易操作，建议分析原因。'

  if (dimensionScores['收益评分'] < 25) description += ' 建议关注收益情况，优化买入时机。'
  if (dimensionScores['持仓时间评分'] < 15) description += ' 建议合理控制持仓时间。'
  if (dimensionScores['时机评分'] < 15) description += ' 建议提高对市场时机的判断能力。'
  if (dimensionScores['风险控制评分'] < 15) description += ' 建议加强风险控制意识。'

  return { ...data, totalScore, dimensionScores, scoreDescription: description }
}

/** 总分配色（旧版：>=80 绿 / >=60 橙 / 其余红） */
export function scoreTone(total: number): 'bull' | 'warning' | 'bear' {
  if (total >= 80) return 'bull'
  if (total >= 60) return 'warning'
  return 'bear'
}
