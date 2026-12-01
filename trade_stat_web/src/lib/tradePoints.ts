import type { TradePoint } from '@/lib/api'

/**
 * 买卖点类型
 *   O = 建仓（持仓周期内第一次买入）
 *   B = 买入
 *   S = 卖出
 *   T = 做 T
 *   C = 清仓
 */
export type PointKind = 'O' | 'B' | 'S' | 'T' | 'C'

export const POINT_LABEL: Record<string, string> = {
  O: '建仓',
  B: '买入',
  S: '卖出',
  T: '做 T',
  C: '清仓',
}

/**
 * 只保留「当前持仓周期」的点。
 *
 * 后端 /trade_points/current 返回的是该股票**全部历史**操作点（含已清仓的旧周期），
 * 而当前持仓页只应展示本轮持仓的操作。
 *
 * 规则：
 *   - 没有 C 点 → 从未清仓，返回全部
 *   - 最后一个点就是 C（**当天刚清仓**）→ 展示这一轮（上一个 C 之后到末尾）。
 *     清仓当天股票仍会显示在当前持仓里（次日才消失），此时如果按"清仓之后"切，
 *     会切出空数组，K 线上一个标记都没有（大金重工 2026-12-01 就是这样）
 *   - 其余情况 → 最后一个 C 之后的点
 */
export function sliceSinceLastClear(points: TradePoint[]): TradePoint[] {
  if (!points?.length) return points ?? []

  let lastClearIdx = -1
  points.forEach((p, i) => {
    if (p.name === 'C') lastClearIdx = i
  })
  if (lastClearIdx < 0) return points

  // 末尾就是清仓点：这一轮刚结束，仍然展示这一轮的操作
  if (lastClearIdx === points.length - 1) {
    let prevClearIdx = -1
    points.forEach((p, i) => {
      if (p.name === 'C' && i < lastClearIdx) prevClearIdx = i
    })
    return points.slice(prevClearIdx + 1)
  }

  return points.slice(lastClearIdx + 1)
}

/**
 * 把「持仓周期内第一次买入」标记为建仓点（O）。
 *
 * 后端返回的点类型只有 B/S/T/C，建仓点是前端派生出来的：
 * 按 day 升序取第一个 name === 'B' 的点，改名为 'O'。
 * 若没有买入点则原样返回。
 */
export function markFirstBuyAsOpen(points: TradePoint[]): TradePoint[] {
  if (!points?.length) return points ?? []

  // 按日期升序，确保"第一次买入"取到的是时间上最早的那笔
  const indexed = points.map((p, i) => ({ p, i }))
  indexed.sort((a, b) => (a.p.day < b.p.day ? -1 : a.p.day > b.p.day ? 1 : 0))

  const firstBuy = indexed.find(({ p }) => p.name === 'B')
  if (!firstBuy) return points

  return points.map((p, i) => (i === firstBuy.i ? { ...p, name: 'O' } : p))
}

/** 各类型的语义色（对应到 Tailwind 文字类名） */
export const POINT_TONE: Record<string, string> = {
  O: 'text-warning',
  B: 'text-bull',
  S: 'text-bear',
  T: 'text-accent',
  C: 'text-muted',
}

/** 各类型的图表色（图表画布不吃 CSS 变量，需要具体色值） */
export function pointColor(kind: string, p: { up: string; down: string; accent: string; muted: string; warning?: string }): string {
  switch (kind) {
    case 'O':
      return p.warning ?? '#F79009'
    case 'B':
      return p.up
    case 'S':
      return p.down
    case 'T':
      return p.accent
    default:
      return p.muted
  }
}
