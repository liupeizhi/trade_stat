import { beforeEach, describe, expect, it } from 'vitest'
import {
  evaluateAlerts,
  loadAlerts,
  MAX_ALERTS,
  NOTIFY_INTERVAL_MS,
  type AlertMap,
  type EvaluateInput,
} from './alerts'

const CODE = '000635'
const held = new Set([CODE])

function rule(patch: Partial<AlertMap[string]> = {}): AlertMap {
  return {
    [CODE]: {
      stopLoss: 6.0,
      takeProfit: 8.0,
      changePct: 5,
      enabled: true,
      hit: {},
      ...patch,
    },
  }
}

/** 只保留止损，避免其它条件干扰 */
function stopLossOnly(stopLoss = 6.0, patch: Partial<AlertMap[string]> = {}): AlertMap {
  return rule({ stopLoss, takeProfit: null, changePct: null, ...patch })
}

/** 统一构造入参：默认价 5.5（跌破 6.0）、昨收 6.5 */
function input(patch: Partial<EvaluateInput> = {}): EvaluateInput {
  return {
    prices: { [CODE]: 5.5 },
    prevCloses: { [CODE]: 6.5 },
    heldCodes: held,
    now: 1_000_000,
    ...patch,
  }
}

describe('evaluateAlerts', () => {
  beforeEach(() => localStorage.clear())

  it('首次跌破止损立刻通知，并记第 1/3 次', () => {
    const t0 = 1_000_000
    const { events } = evaluateAlerts(stopLossOnly(), input({ now: t0 }))
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ code: CODE, kind: 'stopLoss', attempt: 1, max: MAX_ALERTS })
    expect(loadAlerts()[CODE].hit.stopLoss).toMatchObject({ on: true, count: 1, at: t0 })
  })

  it('持续低于止损：最多通知 3 次，之后不再通知', () => {
    const t0 = 1_000_000
    let map = stopLossOnly()
    const attempts: number[] = []
    for (let i = 0; i < 4; i++) {
      const res = evaluateAlerts(map, input({ now: t0 + i * NOTIFY_INTERVAL_MS }))
      res.events.forEach((e) => attempts.push(e.attempt))
      map = res.map
    }
    expect(attempts).toEqual([1, 2, 3])
    // 间隔早就过了、仍低于止损，也不再发
    const after = evaluateAlerts(map, input({ now: t0 + 10 * NOTIFY_INTERVAL_MS }))
    expect(after.events).toHaveLength(0)
  })

  it('间隔未到不重复通知（5 秒轮询不会连续弹 3 次）', () => {
    const t0 = 1_000_000
    const first = evaluateAlerts(stopLossOnly(), input({ now: t0 }))
    expect(first.events).toHaveLength(1)
    const second = evaluateAlerts(first.map, input({ now: t0 + 5_000 }))
    expect(second.events).toHaveLength(0)
    expect(second.map[CODE].hit.stopLoss).toMatchObject({ on: true, count: 1 })
  })

  it('回到区间内复位，再次跌破重新从 1 开始', () => {
    const t0 = 1_000_000
    let map = stopLossOnly()
    for (let i = 0; i < 4; i++) {
      map = evaluateAlerts(map, input({ now: t0 + i * NOTIFY_INTERVAL_MS })).map
    }
    expect(map[CODE].hit.stopLoss).toMatchObject({ on: true, count: 3 })

    // 回到止损价上方 → 复位
    const reset = evaluateAlerts(map, input({ prices: { [CODE]: 6.6 }, now: t0 + 9_000 }))
    expect(reset.events).toHaveLength(0)
    expect(reset.map[CODE].hit.stopLoss).toEqual({ on: false, count: 0, at: 0 })

    // 再跌破：又能通知 3 次
    const again = evaluateAlerts(reset.map, input({ now: t0 + 10_000 }))
    expect(again.events).toHaveLength(1)
    expect(again.events[0].attempt).toBe(1)
  })

  it('止盈与当日涨跌幅走同一套 3 次逻辑', () => {
    const t0 = 1_000_000
    let map = rule({ stopLoss: null, changePct: 5 })
    const takeProfitHits: number[] = []
    const changeHits: number[] = []
    for (let i = 0; i < 5; i++) {
      const res = evaluateAlerts(
        map,
        input({ prices: { [CODE]: 8.6 }, prevCloses: { [CODE]: 6.0 }, now: t0 + i * NOTIFY_INTERVAL_MS }),
      )
      res.events.forEach((e) => {
        if (e.kind === 'takeProfit') takeProfitHits.push(e.attempt)
        if (e.kind === 'changePct') changeHits.push(e.attempt)
      })
      map = res.map
    }
    expect(takeProfitHits).toEqual([1, 2, 3])
    expect(changeHits).toEqual([1, 2, 3])
    expect(map[CODE].hit.takeProfit).toMatchObject({ count: 3 })
    expect(map[CODE].hit.changePct).toMatchObject({ count: 3 })
  })

  it('非持仓 / 已清仓的股票不通知，也不改状态', () => {
    const res = evaluateAlerts(stopLossOnly(), input({ heldCodes: new Set(['999999']) }))
    expect(res.events).toHaveLength(0)
    expect(res.map[CODE].hit.stopLoss).toBeUndefined()
  })

  it('兼容旧版布尔标记：true 视为已通知过 1 次', () => {
    const legacy = { [CODE]: { ...stopLossOnly()[CODE], hit: { stopLoss: true as never } } }
    const res = evaluateAlerts(legacy, input())
    expect(res.events).toHaveLength(1)
    expect(res.events[0].attempt).toBe(2)
  })

  describe('成本变化同步止损止盈', () => {
    it('补仓把成本从 7.21 降到 6.80：止损止盈按比例下移，幅度不变', () => {
      const map = stopLossOnly(6.85, { takeProfit: 7.93, baseCost: 7.21, changePct: null })
      const res = evaluateAlerts(
        map,
        input({ prices: { [CODE]: 7.0 }, costs: { [CODE]: 6.8 } }),
      )
      // 6.85 × (6.8/7.21) = 6.46；7.93 × (6.8/7.21) = 7.48
      expect(res.map[CODE].stopLoss).toBe(6.46)
      expect(res.map[CODE].takeProfit).toBe(7.48)
      expect(res.map[CODE].baseCost).toBe(6.8)
      // 相对成本的比例保持不变（≈ −5% / +10%）
      expect((res.map[CODE].stopLoss! - 6.8) / 6.8).toBeCloseTo(-0.05, 2)
      expect((res.map[CODE].takeProfit! - 6.8) / 6.8).toBeCloseTo(0.1, 2)
    })

    it('减仓把成本抬高：止损止盈同步上移', () => {
      const map = stopLossOnly(6.85, { baseCost: 7.21, takeProfit: null, changePct: null })
      const res = evaluateAlerts(map, input({ prices: { [CODE]: 7.0 }, costs: { [CODE]: 8.0 } }))
      expect(res.map[CODE].stopLoss).toBe(7.6) // 6.85 × 8/7.21
      expect(res.map[CODE].baseCost).toBe(8.0)
    })

    it('成本没变（差异 < 0.0001）不重复缩放', () => {
      const map = stopLossOnly(6.85, { baseCost: 7.21, takeProfit: null, changePct: null })
      const res = evaluateAlerts(map, input({ prices: { [CODE]: 7.0 }, costs: { [CODE]: 7.21001 } }))
      expect(res.map[CODE].stopLoss).toBe(6.85)
    })

    it('旧数据没有 baseCost：只记基线，不改价格', () => {
      const map = stopLossOnly(6.85, { baseCost: undefined, takeProfit: null, changePct: null })
      const res = evaluateAlerts(map, input({ prices: { [CODE]: 7.0 }, costs: { [CODE]: 7.21 } }))
      expect(res.map[CODE].stopLoss).toBe(6.85)
      expect(res.map[CODE].baseCost).toBe(7.21)
    })

    it('同步后不误报：价格仍在新区间内就不通知', () => {
      const map = stopLossOnly(6.85, { baseCost: 7.21, takeProfit: null, changePct: null })
      // 成本降到 6.8，止损同步到 6.46；现价 7.0 高于止损，不该触发
      const res = evaluateAlerts(map, input({ prices: { [CODE]: 7.0 }, costs: { [CODE]: 6.8 } }))
      expect(res.events).toHaveLength(0)
    })
  })
})
