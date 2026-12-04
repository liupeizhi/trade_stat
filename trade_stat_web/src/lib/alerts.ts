/**
 * 持仓提醒（止损 / 止盈 / 当日涨跌幅）。
 *
 * 存在 localStorage：不需要后端表，刷新页面仍在；代价是只有页面开着才会检查。
 * 「已触发」标记也一起持久化，避免刷新后重复弹通知。
 */

/** 三类提醒条件 */
export type AlertKind = 'stopLoss' | 'takeProfit' | 'changePct'

/**
 * 单类条件的「连续突破」状态。
 *
 * 价格一直在阈值外不动时不能一直弹通知，所以每轮连续突破最多提醒
 * MAX_ALERTS 次、两次之间至少间隔 NOTIFY_INTERVAL_MS；
 * 价格回到区间内（复位）后计数清零，下次突破重新从 1 开始。
 */
export interface HitState {
  /** 当前是否处于突破状态 */
  on: boolean
  /** 本轮连续突破已通知次数 */
  count: number
  /** 上次通知时间戳（毫秒） */
  at: number
}

export type HitMap = Partial<Record<AlertKind, HitState>>

/** 连续突破最多通知次数 */
export const MAX_ALERTS = 3
/** 连续突破时两次通知的最小间隔（5 分钟） */
export const NOTIFY_INTERVAL_MS = 5 * 60 * 1000

export interface AlertRule {
  /** 止损价：现价 ≤ 该值触发 */
  stopLoss: number | null
  /** 止盈价：现价 ≥ 该值触发 */
  takeProfit: number | null
  /** 当日涨跌幅阈值（百分比，如 5 表示 ±5%），null 表示不启用 */
  changePct: number | null
  /** 是否启用 */
  enabled: boolean
  /**
   * 设提醒时的成本价。
   * 补仓 / 减仓会让持仓成本变化，止损止盈按成本比例同步（幅度不变），
   * 所以要把「上一次同步时的成本」记下来做比值。
   */
  baseCost?: number
  /** 各类条件的连续突破状态（回到区间内自动复位并清零计数） */
  hit: HitMap
}

export type AlertMap = Record<string, AlertRule>

const STORAGE_KEY = 'trade-stat:alerts'

export function loadAlerts(): AlertMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as AlertMap) : {}
  } catch {
    return {}
  }
}

export function saveAlerts(map: AlertMap) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // 存储满了/被禁用：静默失败，不影响主流程
  }
}

/** 止损默认：成本价 -5% */
export function defaultStopLoss(cost: number): number {
  return Math.round(cost * 0.95 * 100) / 100
}

/** 止盈默认：成本价 +10% */
export function defaultTakeProfit(cost: number): number {
  return Math.round(cost * 1.1 * 100) / 100
}

export interface HitEvent {
  code: string
  kind: 'stopLoss' | 'takeProfit' | 'changePct'
  price: number
  /** 触发阈值（价格或百分比） */
  threshold: number
  /** 当日涨跌幅（百分比，正=涨） */
  changePct: number | null
  /** 本轮连续突破的第几次通知 */
  attempt: number
  /** 本轮最多通知次数 */
  max: number
}

/**
 * 检查所有启用的提醒，返回本次要发的通知，并就地更新突破状态。
 *
 * 规则：
 *   - 只对「当前仍持仓」的股票触发（清仓/非持仓的遗留配置不通知）
 *   - 止损：现价 ≤ 止损价触发；止盈：现价 ≥ 止盈价触发；
 *     涨跌幅：|当日涨跌| ≥ 阈值触发
 *   - **连续突破只提醒 3 次**（间隔 5 分钟），之后不再通知；
 *     价格回到区间内立刻复位，再次突破重新计 3 次
 */
export interface EvaluateInput {
  prices: Record<string, number>
  prevCloses: Record<string, number>
  /** 各只股票的当前持仓成本（补仓/减仓后同步止损止盈用） */
  costs?: Record<string, number>
  /** 当前仍持仓的代码；传了就越过不在其中的规则（清仓后遗留的提醒不再通知） */
  heldCodes?: Set<string>
  /** 当前时间（毫秒），测试用 */
  now?: number
}

export function evaluateAlerts(
  alerts: AlertMap,
  input: EvaluateInput,
): { events: HitEvent[]; map: AlertMap } {
  const { prices, prevCloses, costs, heldCodes, now = Date.now() } = input
  const events: HitEvent[] = []
  const before = JSON.stringify(alerts)
  const next: AlertMap = JSON.parse(JSON.stringify(alerts))

  for (const [code, rule] of Object.entries(next)) {
    if (!rule?.enabled) continue
    // 已清仓 / 非持仓：配置留着（再买回来还能用），但不发通知
    if (heldCodes && !heldCodes.has(code)) continue
    const price = prices[code]
    if (!price || price <= 0) continue
    // 成本变了（补仓/减仓）→ 止损止盈按比例平移，保持设点时的幅度
    syncByCost(rule, costs?.[code])
    const prev = prevCloses[code]
    const chg = prev && prev > 0 ? ((price - prev) / prev) * 100 : null
    rule.hit = (rule.hit ?? {}) as HitMap
    const hit = rule.hit as Record<string, unknown>

    /** 统一处理一次判定：进入突破 → 通知（受次数/间隔限制）；离开突破 → 复位 */
    const check = (kind: AlertKind, breached: boolean, threshold: number) => {
      const st = asHitState(hit[kind])
      if (!breached) {
        if (st.on || st.count > 0) {
          hit[kind] = { on: false, count: 0, at: 0 }
        }
        return
      }
      // 刚进入突破：开新的一轮
      if (!st.on) {
        st.on = true
        st.count = 0
        st.at = 0
      }
      hit[kind] = st
      if (st.count >= MAX_ALERTS) return
      if (st.count > 0 && now - st.at < NOTIFY_INTERVAL_MS) return
      st.count += 1
      st.at = now
      events.push({ code, kind, price, threshold, changePct: chg, attempt: st.count, max: MAX_ALERTS })
    }

    if (rule.stopLoss && rule.stopLoss > 0) {
      check('stopLoss', price <= rule.stopLoss, rule.stopLoss)
    }
    if (rule.takeProfit && rule.takeProfit > 0) {
      check('takeProfit', price >= rule.takeProfit, rule.takeProfit)
    }
    if (rule.changePct && rule.changePct > 0 && chg != null) {
      check('changePct', Math.abs(chg) >= rule.changePct, rule.changePct)
    }
  }

  if (JSON.stringify(next) !== before) saveAlerts(next)
  return { events, map: next }
}

const round2 = (v: number) => Math.round(v * 100) / 100

/**
 * 成本变化后同步止损 / 止盈。
 *
 * 规则：新价 = 旧价 × (新成本 / 旧成本)，也就是保持「相对成本的比例」不变。
 * 例：成本 7.21 时止损 6.85（−5%），补仓后成本 6.80 → 止损自动变 6.46。
 * 首次记录（没有 baseCost）只补基线，不改价；成本没变（差异 < 0.0001）也不动。
 */
function syncByCost(rule: AlertRule, cost: number | undefined) {
  if (!cost || cost <= 0) return
  const base = rule.baseCost
  if (!base || base <= 0) {
    rule.baseCost = cost
    return
  }
  if (Math.abs(cost - base) < 0.0001) return
  const ratio = cost / base
  if (rule.stopLoss && rule.stopLoss > 0) {
    rule.stopLoss = round2(rule.stopLoss * ratio)
  }
  if (rule.takeProfit && rule.takeProfit > 0) {
    rule.takeProfit = round2(rule.takeProfit * ratio)
  }
  rule.baseCost = cost
}

/** 兼容旧版布尔标记：true 视为「已在突破中、已通知过 1 次」 */
function asHitState(v: unknown): HitState {
  if (v && typeof v === 'object') {
    const s = v as Partial<HitState>
    return {
      on: !!s.on,
      count: typeof s.count === 'number' && s.count >= 0 ? s.count : 0,
      at: typeof s.at === 'number' ? s.at : 0,
    }
  }
  return v === true ? { on: true, count: 1, at: 0 } : { on: false, count: 0, at: 0 }
}

/** 浏览器通知权限 */
export function notificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return Notification.permission
}

/** 申请权限（必须在用户手势里调用） */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (notificationPermission() === 'unsupported') return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  const result = await Notification.requestPermission()
  return result === 'granted'
}

const KIND_LABEL: Record<HitEvent['kind'], string> = {
  stopLoss: '触及止损',
  takeProfit: '触及止盈',
  changePct: '当日涨跌幅触发',
}

/** 发一条浏览器通知（无权限返回 false，由调用方降级） */
export function fireNotification(name: string, e: HitEvent): boolean {
  if (notificationPermission() !== 'granted') return false
  try {
    const chg = e.changePct == null ? '' : `，当日 ${e.changePct >= 0 ? '+' : ''}${e.changePct.toFixed(2)}%`
    const body =
      e.kind === 'changePct'
        ? `现价 ${e.price.toFixed(2)}${chg}（阈值 ±${e.threshold}%）`
        : `现价 ${e.price.toFixed(2)}，${e.kind === 'stopLoss' ? '止损价' : '止盈价'} ${e.threshold.toFixed(2)}${chg}`
    const seq = `（第 ${e.attempt}/${e.max} 次）`
    const n = new Notification(`${name} ${e.code} ${KIND_LABEL[e.kind]}${seq}`, {
      body,
      tag: `${e.code}|${e.kind}`,
      silent: false,
    })
    // 点击通知回到页面
    n.onclick = () => window.focus()
    return true
  } catch {
    return false
  }
}
