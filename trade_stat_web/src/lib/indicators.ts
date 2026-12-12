/**
 * 常用技术指标（前端计算，输入与日K数组对齐）。
 *
 * 口径与国内行情软件一致：
 * - MACD：EMA12/EMA26 → DIF，DEA = EMA9(DIF)，柱子 = (DIF − DEA) × 2
 * - KDJ：RSV(9) → K = 2/3·前K + 1/3·RSV，D = 2/3·前D + 1/3·K，J = 3K − 2D
 */

function toSeries(values: Array<number | null | undefined>): number[] {
  const out: number[] = []
  let last = 0
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      last = v
    }
    out.push(last)
  }
  return out
}

export function ema(values: number[], period: number): number[] {
  if (!values.length || period <= 0) return []
  const k = 2 / (period + 1)
  const out: number[] = [values[0]]
  for (let i = 1; i < values.length; i++) {
    out.push(out[i - 1] + k * (values[i] - out[i - 1]))
  }
  return out
}

export interface MacdSeries {
  dif: number[]
  dea: number[]
  /** 柱子：(DIF − DEA) × 2 */
  hist: number[]
}

export function macd(
  closes: Array<number | null | undefined>,
  fast = 12,
  slow = 26,
  signal = 9,
): MacdSeries {
  const values = toSeries(closes)
  if (!values.length) return { dif: [], dea: [], hist: [] }
  const emaFast = ema(values, fast)
  const emaSlow = ema(values, slow)
  const dif = values.map((_, i) => emaFast[i] - emaSlow[i])
  const dea = ema(dif, signal)
  const hist = dif.map((v, i) => (v - dea[i]) * 2)
  return { dif, dea, hist }
}

export interface KdjSeries {
  k: Array<number | null>
  d: Array<number | null>
  j: Array<number | null>
}

export function kdj(
  highs: Array<number | null | undefined>,
  lows: Array<number | null | undefined>,
  closes: Array<number | null | undefined>,
  n = 9,
  m1 = 3,
  m2 = 3,
): KdjSeries {
  const h = toSeries(highs)
  const l = toSeries(lows)
  const c = toSeries(closes)
  const len = Math.min(h.length, l.length, c.length)
  const k: Array<number | null> = new Array(len).fill(null)
  const d: Array<number | null> = new Array(len).fill(null)
  const j: Array<number | null> = new Array(len).fill(null)
  let prevK = 50
  let prevD = 50
  for (let i = 0; i < len; i++) {
    if (i < n - 1) continue
    let highN = -Infinity
    let lowN = Infinity
    for (let x = i - n + 1; x <= i; x++) {
      highN = Math.max(highN, h[x])
      lowN = Math.min(lowN, l[x])
    }
    const range = highN - lowN
    const rsv = range <= 0 ? 50 : ((c[i] - lowN) / range) * 100
    const curK = ((m1 - 1) * prevK + rsv) / m1
    const curD = ((m2 - 1) * prevD + curK) / m2
    k[i] = curK
    d[i] = curD
    j[i] = 3 * curK - 2 * curD
    prevK = curK
    prevD = curD
  }
  return { k, d, j }
}
