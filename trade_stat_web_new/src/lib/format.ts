/**
 * 数字 / 价格 / 涨跌幅 格式化
 *
 * 口径：
 * - null/undefined 一律显示 "—"（不是 0，避免"没数据"被误读成"值为零"）
 * - 金额带 ¥ 前缀，成交量用「万/亿」缩写
 * - 涨跌色遵循 A 股习惯：红涨绿跌，仅用于价格相关元素
 */

export function fmtPrice(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return '—'
  return v.toFixed(digits)
}

export function fmtMoney(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return '—'
  return `¥ ${v.toFixed(digits)}`
}

/**
 * 带千分位的金额格式 —— 对应旧版 `numeral(val).format('0,0.00')`
 * 例：3202843.32 → "¥ 3,202,843.32"
 */
export function fmtMoneyComma(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return '—'
  const fixed = v.toFixed(digits)
  const [intPart, decPart] = fixed.split('.')
  const sign = intPart.startsWith('-') ? '-' : ''
  const digitsOnly = sign ? intPart.slice(1) : intPart
  const withComma = digitsOnly.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `¥ ${sign}${withComma}${decPart ? '.' + decPart : ''}`
}

export function fmtPct(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return '—'
  const sign = v > 0 ? '+' : ''
  return `${sign}${(v * 100).toFixed(digits)}%`
}

/** 已��是百分数的值（如 4.98 表示 4.98%） */
export function fmtPctRaw(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return '—'
  const sign = v > 0 ? '+' : ''
  return `${sign}${v.toFixed(digits)}%`
}

export function fmtVolume(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return '—'
  const sign = v < 0 ? '-' : ''
  const a = Math.abs(v)
  if (a >= 1e8) return `${sign}${(a / 1e8).toFixed(2)}亿`
  if (a >= 1e4) return `${sign}${(a / 1e4).toFixed(2)}万`
  return `${sign}${v.toFixed(0)}`
}

export function fmtBigNum(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return '—'
  if (v >= 1_000_000_000_000) return `${(v / 1_000_000_000_000).toFixed(2)}万亿`
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(2)}亿`
  if (v >= 10_000) return `${(v / 10_000).toFixed(2)}万`
  return v.toFixed(0)
}

/** A 股语义色：红涨绿跌 */
export function priceColorClass(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v) || v === 0) return 'text-muted'
  return v > 0 ? 'text-bull' : 'text-bear'
}

/** 盈亏色：正数红（盈利），负数绿（亏损）——与 A 股涨跌色一致 */
export function profitColorClass(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v) || v === 0) return 'text-muted'
  return v > 0 ? 'text-bull' : 'text-bear'
}

/**
 * 日历圆点配色 —— 红=盈利 / 绿=亏损 / 灰=持平。
 * 与 profitColorClass 同一口径，只是输出背景色类名。
 */
export function profitDotClass(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v) || v === 0) return 'bg-muted'
  return v > 0 ? 'bg-bull' : 'bg-bear'
}

/** 后端返回 "2026-11-29 14:32:51" 格式 */
export function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—'
  return s
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return '—'
  return s.slice(0, 10)
}

/** 数字单元格统一类名：等宽 + 右对齐 + 不换行 */
export const NUM_CELL_CLASS = 'num text-right tabular-nums whitespace-nowrap'
