import { describe, expect, it } from 'vitest'
import { calcTradeFees, DEFAULT_FEE_SETTINGS, type FeeSettings } from './feeSettings'

const S = (patch: Partial<FeeSettings> = {}): FeeSettings => ({ ...DEFAULT_FEE_SETTINGS, ...patch })

describe('calcTradeFees', () => {
  it('默认费率：1 万元卖出 → 佣金 5（最低）+ 印花税 5', () => {
    const { commission, tax } = calcTradeFees(10000, 'sell', S())
    expect(commission).toBe(5)
    expect(tax).toBe(5)
  })

  it('买入不收印花税', () => {
    const { commission, tax } = calcTradeFees(10000, 'buy', S())
    expect(commission).toBe(5)
    expect(tax).toBe(0)
  })

  it('金额较大时按费率计算，不再受最低 5 元限制', () => {
    const { commission, tax } = calcTradeFees(1_000_000, 'sell', S())
    expect(commission).toBe(80) // 100 万 × 0.8‱
    expect(tax).toBe(500) // 100 万 × 5‱
  })

  it('免五：佣金按实际收取', () => {
    const { commission } = calcTradeFees(10000, 'buy', S({ waiveMin: true }))
    expect(commission).toBe(0.8)
  })

  it('免五时极小金额也按实际（四舍五入到分）', () => {
    const { commission } = calcTradeFees(100, 'buy', S({ waiveMin: true }))
    expect(commission).toBe(0.01) // 100 × 0.8‱ = 0.008 → 0.01
  })

  it('自定义费率生效', () => {
    const { commission, tax } = calcTradeFees(50000, 'sell', S({ taxRate: 10, commissionRate: 2.5 }))
    expect(commission).toBe(12.5) // 5 万 × 2.5‱
    expect(tax).toBe(50) // 5 万 × 10‱
  })

  it('成交额为 0 / 负数时全部为 0', () => {
    expect(calcTradeFees(0, 'buy', S())).toEqual({ commission: 0, tax: 0 })
    expect(calcTradeFees(-100, 'sell', S())).toEqual({ commission: 0, tax: 0 })
  })
})
