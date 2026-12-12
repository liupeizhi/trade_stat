import { describe, expect, it } from 'vitest'
import { ema, kdj, macd } from './indicators'

describe('ema', () => {
  it('常数序列保持常数', () => {
    expect(ema([5, 5, 5, 5], 3)).toEqual([5, 5, 5, 5])
  })

  it('按 2/(n+1) 平滑', () => {
    const out = ema([10, 20], 3)
    // k = 0.5 → 10 + 0.5*(20-10) = 15
    expect(out[1]).toBeCloseTo(15, 6)
  })
})

describe('macd', () => {
  it('常数序列 DIF/DEA/柱均为 0', () => {
    const out = macd(new Array(40).fill(10))
    expect(out.dif.every((v) => Math.abs(v) < 1e-9)).toBe(true)
    expect(out.dea.every((v) => Math.abs(v) < 1e-9)).toBe(true)
    expect(out.hist.every((v) => Math.abs(v) < 1e-9)).toBe(true)
  })

  it('上涨序列 DIF > 0，下跌序列 DIF < 0', () => {
    const up = macd(Array.from({ length: 60 }, (_, i) => 10 + i * 0.2))
    expect(up.dif[up.dif.length - 1]).toBeGreaterThan(0)
    const down = macd(Array.from({ length: 60 }, (_, i) => 20 - i * 0.2))
    expect(down.dif[down.dif.length - 1]).toBeLessThan(0)
  })

  it('null 值沿用前值，不产生 NaN', () => {
    const out = macd([10, null, 12, undefined, 11])
    expect(out.dif.every((v) => Number.isFinite(v))).toBe(true)
  })
})

describe('kdj', () => {
  it('前 n-1 个点为空，之后有值', () => {
    const closes = Array.from({ length: 20 }, (_, i) => 10 + i * 0.1)
    const highs = closes.map((c) => c + 0.2)
    const lows = closes.map((c) => c - 0.2)
    const out = kdj(highs, lows, closes, 9)
    expect(out.k[7]).toBeNull()
    expect(out.k[8]).not.toBeNull()
  })

  it('持续上涨时 K/J 处于高位', () => {
    const closes = Array.from({ length: 40 }, (_, i) => 10 + i * 0.5)
    const highs = closes.map((c) => c + 0.1)
    const lows = closes.map((c) => c - 0.1)
    const out = kdj(highs, lows, closes, 9)
    const last = out.k.length - 1
    expect(Number(out.k[last])).toBeGreaterThan(70)
    expect(Number(out.j[last])).toBeGreaterThan(90)
  })

  it('高开低收全平时不产生 NaN（RSV=50）', () => {
    const flat = new Array(15).fill(8)
    const out = kdj(flat, flat, flat, 9)
    expect(out.k[14]).toBeCloseTo(50, 6)
    expect(out.d[14]).toBeCloseTo(50, 6)
    expect(out.j[14]).toBeCloseTo(50, 6)
  })
})
