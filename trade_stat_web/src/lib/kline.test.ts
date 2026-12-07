import { describe, expect, it } from 'vitest'
import type { StockQuotation } from './api'
import { aggregateBars } from './kline'

function bar(day: string, open: number, close: number, high: number, low: number, turnover = 100): StockQuotation {
  return {
    id: day,
    day,
    open,
    close,
    high,
    low,
    code: '000635',
    lastClose: null,
    offsetValue: null,
    offsetRate: null,
    turnoverRate: null,
    turnover,
    turnoverValue: turnover * 100,
  }
}

describe('aggregateBars', () => {
  it('day 模式原样返回', () => {
    const rows = [bar('2026-12-01', 1, 2, 3, 0.5)]
    expect(aggregateBars(rows, 'day')).toBe(rows)
  })

  it('周K：开=首日开，收=末日收，高/低取极值，量额求和', () => {
    // 2026-12-01(周二) ~ 12-04(周五) 同属一周
    const rows = [
      bar('2026-12-01', 10, 10.5, 10.8, 9.8, 100),
      bar('2026-12-02', 10.6, 10.2, 10.9, 10.0, 200),
      bar('2026-12-03', 10.2, 11.0, 11.2, 10.1, 300),
      bar('2026-12-04', 11.0, 10.7, 11.1, 10.4, 400),
    ]
    const [w] = aggregateBars(rows, 'week')
    expect(w.open).toBe(10)
    expect(w.close).toBe(10.7)
    expect(w.high).toBe(11.2)
    expect(w.low).toBe(9.8)
    expect(w.turnover).toBe(1000)
    expect(w.turnoverValue).toBe(100000)
    // 横轴标签用区间内第一个交易日
    expect(w.day).toBe('2026-12-01')
  })

  it('周K：跨周会拆成多根，且保持时间顺序', () => {
    const rows = [
      bar('2026-11-27', 9, 9.2, 9.3, 8.9),
      bar('2026-11-30', 9.2, 9.5, 9.6, 9.1),
      bar('2026-12-01', 9.5, 9.8, 10.0, 9.4),
    ]
    const weeks = aggregateBars(rows, 'week')
    expect(weeks).toHaveLength(2)
    expect(weeks[0].day).toBe('2026-11-27')
    expect(weeks[1].day).toBe('2026-11-30')
    expect(weeks[1].close).toBe(9.8)
    expect(weeks[1].high).toBe(10)
  })

  it('月K：跨月分组，开盘取月初、收盘取月末', () => {
    const rows = [
      bar('2026-10-30', 8, 8.2, 8.4, 7.9, 10),
      bar('2026-11-02', 8.3, 9.0, 9.5, 8.2, 20),
      bar('2026-11-27', 9.1, 8.8, 10.2, 8.5, 30),
      bar('2026-12-01', 8.9, 9.3, 9.4, 8.8, 40),
    ]
    const months = aggregateBars(rows, 'month')
    expect(months).toHaveLength(3)
    expect(months[1].open).toBe(8.3)
    expect(months[1].close).toBe(8.8)
    expect(months[1].high).toBe(10.2)
    expect(months[1].low).toBe(8.2)
    expect(months[1].turnover).toBe(50)
    expect(months[2].day).toBe('2026-12-01')
  })

  it('非法日期会被跳过，空数组安全', () => {
    expect(aggregateBars([], 'week')).toEqual([])
    const rows = [{ ...bar('2026-12-01', 1, 1, 1, 1), day: 'bad-day' }]
    expect(aggregateBars(rows, 'week')).toEqual([])
  })
})
