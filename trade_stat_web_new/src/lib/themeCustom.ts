/**
 * 主题定制 —— 字号 / 文字颜色 / 强调色
 *
 * 生效方式：覆盖 index.css 里的 CSS 变量（--font-scale / --fg-primary / --accent）。
 * 持久化：localStorage('tf-theme-custom')，下次访问自动恢复。
 * 首屏：index.html 的内联脚本会先用原始值应用一次，避免闪一下默认样式。
 */

const KEY = 'tf-theme-custom'
const EVENT = 'tf-theme-custom-change'

export interface ThemeCustom {
  /** 字号缩放倍数，1 = 默认 */
  fontScale: number
  /** 文字主色，十六进制；null = 跟随内置主题 */
  textColor: string | null
  /** 强调色，十六进制；null = 跟随内置主题 */
  accentColor: string | null
}

export const DEFAULT_THEME_CUSTOM: ThemeCustom = {
  fontScale: 1,
  textColor: null,
  accentColor: null,
}

/** 字号可选范围 */
export const FONT_SCALE_MIN = 0.85
export const FONT_SCALE_MAX = 1.35

/** 十六进制 → "H S% L%"（index.css 的变量是这种无 hsl() 包裹的三元组） */
export function hexToHslTriplet(hex: string): string | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const int = parseInt(m[1], 16)
  const r = ((int >> 16) & 255) / 255
  const g = ((int >> 8) & 255) / 255
  const b = (int & 255) / 255

  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  let h = 0
  let s = 0

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
    else if (max === g) h = ((b - r) / d + 2) / 6
    else h = ((r - g) / d + 4) / 6
  }

  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`
}

/** HSL 三元组 → 十六进制（用于 UI 回显内置默认色） */
export function hslTripletToHex(triplet: string): string | null {
  const m = /^\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*$/.exec(triplet)
  if (!m) return null
  const h = Number(m[1]) / 360
  const s = Number(m[2]) / 100
  const l = Number(m[3]) / 100

  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }

  let r: number
  let g: number
  let b: number
  if (s === 0) {
    r = g = b = l
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    r = hue2rgb(p, q, h + 1 / 3)
    g = hue2rgb(p, q, h)
    b = hue2rgb(p, q, h - 1 / 3)
  }

  const toHex = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

export function getThemeCustom(): ThemeCustom {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULT_THEME_CUSTOM }
    const parsed = JSON.parse(raw) as Partial<ThemeCustom>
    return {
      fontScale:
        typeof parsed.fontScale === 'number' && Number.isFinite(parsed.fontScale)
          ? Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, parsed.fontScale))
          : DEFAULT_THEME_CUSTOM.fontScale,
      textColor: typeof parsed.textColor === 'string' ? parsed.textColor : null,
      accentColor: typeof parsed.accentColor === 'string' ? parsed.accentColor : null,
    }
  } catch {
    return { ...DEFAULT_THEME_CUSTOM }
  }
}

/** 把当前定制应用到文档 */
export function applyThemeCustom(custom: ThemeCustom = getThemeCustom()) {
  const root = document.documentElement
  root.style.setProperty('--font-scale', String(custom.fontScale))

  const textHsl = custom.textColor ? hexToHslTriplet(custom.textColor) : null
  if (textHsl) root.style.setProperty('--fg-primary', textHsl)
  else root.style.removeProperty('--fg-primary')

  const accentHsl = custom.accentColor ? hexToHslTriplet(custom.accentColor) : null
  if (accentHsl) root.style.setProperty('--accent', accentHsl)
  else root.style.removeProperty('--accent')
}

/** 合并保存并立即生效 */
export function setThemeCustom(patch: Partial<ThemeCustom>): ThemeCustom {
  const next: ThemeCustom = { ...getThemeCustom(), ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // 配额/隐私模式下忽略
  }
  applyThemeCustom(next)
  window.dispatchEvent(new CustomEvent(EVENT, { detail: next }))
  return next
}

/** 恢复全部默认 */
export function resetThemeCustom(): ThemeCustom {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  const next = { ...DEFAULT_THEME_CUSTOM }
  applyThemeCustom(next)
  window.dispatchEvent(new CustomEvent(EVENT, { detail: next }))
  return next
}

/** 订阅变化（本页操作 + 其他标签页） */
export function subscribeThemeCustom(fn: () => void): () => void {
  const onChange = () => fn()
  window.addEventListener(EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}
