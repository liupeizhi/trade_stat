import dayjs from 'dayjs'
import type { StockQuotation } from './api'

export type KUnit = 'day' | 'week' | 'month'

function num(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

/**
 * 把日 K 聚合成周 K / 月 K。
 *
 * - 开盘价取区间第一根的开盘
 * - 收盘价取区间最后一根的收盘
 * - 最高/最低取区间极值
 * - 成交量/成交额求和
 * - `day` 保留区间内第一个交易日（作为横轴标签，保证唯一且按时间顺序）
 */
export function aggregateBars(rows: StockQuotation[], unit: KUnit): StockQuotation[] {
  if (unit === 'day' || !rows.length) return rows

  const buckets = new Map<string, StockQuotation>()
  for (const r of rows) {
    const d = dayjs(r.day)
    if (!d.isValid()) continue
    const key = unit === 'week' ? d.startOf('week').format('YYYY-MM-DD') : d.format('YYYY-MM')

    const cur = buckets.get(key)
    if (!cur) {
      buckets.set(key, { ...r })
      continue
    }
    cur.high = Math.max(num(cur.high), num(r.high))
    cur.low = Math.min(num(cur.low), num(r.low))
    cur.close = r.close
    cur.turnover = num(cur.turnover) + num(r.turnover)
    cur.turnoverValue = num(cur.turnoverValue) + num(r.turnoverValue)
  }
  // Map 保持插入顺序 = 时间升序，正好给 ECharts 用
  return [...buckets.values()]
}
