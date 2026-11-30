import { describe, expect, it } from 'vitest'
import { markFirstBuyAsOpen, sliceSinceLastClear, pointColor, POINT_LABEL } from '@/lib/tradePoints'
import { scoreTone } from '@/lib/tradeScore'
import type { TradePoint } from '@/lib/api'

const pt = (day: string, name: string, price = 10, vol = 100): TradePoint => ({
  day,
  name,
  price,
  vol,
  tradeDetails: [],
})

describe('当前持仓周期过滤（只保留最近一次建仓之后）', () => {
  it('剔除清仓点之前的旧周期（002487 真实形态）', () => {
    const input = [
      pt('2025-12-25', 'B'),
      pt('2025-12-31', 'C'),
      pt('2026-01-12', 'B'),
      pt('2026-01-15', 'C'),
      pt('2026-11-25', 'B'),
      pt('2026-11-26', 'B'),
      pt('2026-11-27', 'S'),
    ]
    const scoped = sliceSinceLastClear(input)
    expect(scoped.map((p) => p.day)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27'])
    // 再标记建仓点
    expect(markFirstBuyAsOpen(scoped).map((p) => p.name)).toEqual(['O', 'B', 'S'])
  })

  it('从未清仓时保留全部', () => {
    const input = [pt('2026-01-01', 'B'), pt('2026-02-01', 'S')]
    expect(sliceSinceLastClear(input)).toHaveLength(2)
  })

  it('只剩清仓点之后为空时安全返回空数组', () => {
    const input = [pt('2026-01-01', 'B'), pt('2026-01-02', 'C')]
    expect(sliceSinceLastClear(input)).toEqual([])
  })

  it('空数组安全', () => {
    expect(sliceSinceLastClear([])).toEqual([])
  })
})

describe('建仓点标记（O）', () => {
  it('把首个 buy 点标记为 O', () => {
    const input = [pt('2026-01-05', 'B'), pt('2026-01-06', 'B'), pt('2026-01-10', 'S')]
    const out = markFirstBuyAsOpen(input)
    expect(out.map((p) => p.name)).toEqual(['O', 'B', 'S'])
  })

  it('输入乱序时按日期取最早的买点', () => {
    const input = [pt('2026-03-01', 'B'), pt('2026-01-01', 'B'), pt('2026-02-01', 'S')]
    const out = markFirstBuyAsOpen(input)
    // 2026-01-01 是时间最早的 B → 变 O（位于索引 1）
    expect(out[1].name).toBe('O')
    expect(out[0].name).toBe('B')
  })

  it('没有买点时不改动', () => {
    const input = [pt('2026-01-01', 'S'), pt('2026-01-02', 'C')]
    expect(markFirstBuyAsOpen(input).map((p) => p.name)).toEqual(['S', 'C'])
  })

  it('空数组安全', () => {
    expect(markFirstBuyAsOpen([])).toEqual([])
  })

  it('O 有独立配色与中文名', () => {
    const colors = { up: '#red', down: '#green', accent: '#blue', muted: '#gray', warning: '#orange' }
    expect(pointColor('O', colors)).toBe('#orange')
    expect(pointColor('B', colors)).toBe('#red')
    expect(pointColor('S', colors)).toBe('#green')
    expect(POINT_LABEL.O).toBe('建仓')
  })
})

describe('评分配色阈值', () => {
  it('总分配色', () => {
    expect(scoreTone(85)).toBe('bull')
    expect(scoreTone(70)).toBe('warning')
    expect(scoreTone(50)).toBe('bear')
  })
})
