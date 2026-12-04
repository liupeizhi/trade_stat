/**
 * 持仓提醒（止损 / 止盈 / 当日涨跌幅）。
 *
 * 存在 localStorage：不需要后端表，刷新页面仍在；代价是只有页面开着才会检查。
 * 「已触发」标记也一起持久化，避免刷新后重复弹通知。
 */

export interface AlertRule {
  /** 止损价：现价 ≤ 该值触发 */
  stopLoss: number | null
  /** 止盈价：现价 ≥ 该值触发 */
  takeProfit: number | null
  /** 当日涨跌幅阈值（百分比，如 5 表示 ±5%），null 表示不启用 */
  changePct: number | null
  /** 是否启用 */
  enabled: boolean
  /** 已触发标记（回到区间内会自动清除，避免重复通知） */
  hit: {
    stopLoss?: boolean
    takeProfit?: boolean
    changePct?: boolean
  }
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
}

/**
 * 检查所有启用的提醒，返回本次新触发的通知，并就地更新 hit 标记。
 *
 * 规则：
 *   - 只对「当前仍持仓」的股票触发（清仓/非持仓的遗留配置不通知）
 *   - 止损：现价 ≤ 止损价触发；价格回到止损价上方后自动复位
 *   - 止盈：现价 ≥ 止盈价触发；价格回落后复位
 *   - 涨跌幅：|当日涨跌| ≥ 阈值触发；回到阈值内复位
 */
export function evaluateAlerts(
  alerts: AlertMap,
  prices: Record<string, number>,
  prevCloses: Record<string, number>,
  /** 当前仍持仓的代码；传了就越过不在其中的规则（清仓后遗留的提醒不再通知） */
  heldCodes?: Set<string>,
): { events: HitEvent[]; map: AlertMap } {
  const events: HitEvent[] = []
  const next: AlertMap = JSON.parse(JSON.stringify(alerts))
  let changed = false

  for (const [code, rule] of Object.entries(next)) {
    if (!rule?.enabled) continue
    // 已清仓 / 非持仓：配置留着（再买回来还能用），但不发通知
    if (heldCodes && !heldCodes.has(code)) continue
    const price = prices[code]
    if (!price || price <= 0) continue
    const prev = prevCloses[code]
    const chg = prev && prev > 0 ? ((price - prev) / prev) * 100 : null
    rule.hit = rule.hit ?? {}

    // 止损
    if (rule.stopLoss && rule.stopLoss > 0) {
      if (price <= rule.stopLoss) {
        if (!rule.hit.stopLoss) {
          rule.hit.stopLoss = true
          changed = true
          events.push({ code, kind: 'stopLoss', price, threshold: rule.stopLoss, changePct: chg })
        }
      } else if (rule.hit.stopLoss) {
        rule.hit.stopLoss = false
        changed = true
      }
    }

    // 止盈
    if (rule.takeProfit && rule.takeProfit > 0) {
      if (price >= rule.takeProfit) {
        if (!rule.hit.takeProfit) {
          rule.hit.takeProfit = true
          changed = true
          events.push({ code, kind: 'takeProfit', price, threshold: rule.takeProfit, changePct: chg })
        }
      } else if (rule.hit.takeProfit) {
        rule.hit.takeProfit = false
        changed = true
      }
    }

    // 当日涨跌幅
    if (rule.changePct && rule.changePct > 0 && chg != null) {
      if (Math.abs(chg) >= rule.changePct) {
        if (!rule.hit.changePct) {
          rule.hit.changePct = true
          changed = true
          events.push({ code, kind: 'changePct', price, threshold: rule.changePct, changePct: chg })
        }
      } else if (rule.hit.changePct) {
        rule.hit.changePct = false
        changed = true
      }
    }
  }

  if (changed) saveAlerts(next)
  return { events, map: next }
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
    const n = new Notification(`${name} ${e.code} ${KIND_LABEL[e.kind]}`, {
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
