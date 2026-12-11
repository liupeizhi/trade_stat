/**
 * 费率设置（印花税 / 佣金 / 是否免五）。
 *
 * 单位统一用「‱」（万分之），例如 5 表示万分之五。
 * 存在 localStorage，买卖表单实时读取最新值计算费用。
 */

export interface FeeSettings {
  /** 印花税率（‱，仅卖出收取），默认 5‱ */
  taxRate: number
  /** 佣金费率（‱），默认 0.8‱ */
  commissionRate: number
  /** 是否免五：true=不满 5 元按实际收取；false=最低 5 元 */
  waiveMin: boolean
}

const STORAGE_KEY = 'trade-stat:fee-settings'

/** 默认：印花税 5‱、佣金 0.8‱、不免五 */
export const DEFAULT_FEE_SETTINGS: FeeSettings = {
  taxRate: 5,
  commissionRate: 0.8,
  waiveMin: false,
}

const round2 = (v: number) => Math.round(v * 100) / 100

export function loadFeeSettings(): FeeSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_FEE_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<FeeSettings>
    return {
      taxRate: typeof parsed.taxRate === 'number' ? parsed.taxRate : DEFAULT_FEE_SETTINGS.taxRate,
      commissionRate:
        typeof parsed.commissionRate === 'number'
          ? parsed.commissionRate
          : DEFAULT_FEE_SETTINGS.commissionRate,
      waiveMin: typeof parsed.waiveMin === 'boolean' ? parsed.waiveMin : DEFAULT_FEE_SETTINGS.waiveMin,
    }
  } catch {
    return { ...DEFAULT_FEE_SETTINGS }
  }
}

export function saveFeeSettings(s: FeeSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  } catch {
    // 存储不可用：忽略，仍可用默认值
  }
}

/**
 * 按设置计算一笔成交的佣金和印花税。
 *
 * - 佣金 = 成交额 × 佣金率；「不免五」时最低 5 元，免五则按实际金额
 * - 印花税 = 成交额 × 印花税率，仅卖出收取
 */
export function calcTradeFees(
  amount: number,
  side: 'buy' | 'sell',
  settings: FeeSettings = loadFeeSettings(),
): { commission: number; tax: number } {
  if (!(amount > 0)) return { commission: 0, tax: 0 }
  const raw = amount * (settings.commissionRate / 10000)
  const commission = settings.waiveMin ? round2(raw) : Math.max(round2(raw), 5)
  const tax = side === 'sell' ? round2(amount * (settings.taxRate / 10000)) : 0
  return { commission, tax }
}
