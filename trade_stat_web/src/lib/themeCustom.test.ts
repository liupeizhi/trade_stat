import { beforeEach, describe, expect, it } from 'vitest'
import {
  hexToHslTriplet,
  hslTripletToHex,
  getThemeCustom,
  setThemeCustom,
  resetThemeCustom,
  applyThemeCustom,
  DEFAULT_THEME_CUSTOM,
  FONT_SCALE_MIN,
  FONT_SCALE_MAX,
} from '@/lib/themeCustom'

describe('颜色转换', () => {
  it('hex → HSL 三元组（无 hsl() 包裹）', () => {
    expect(hexToHslTriplet('#ff0000')).toBe('0 100% 50%')
    expect(hexToHslTriplet('#00ff00')).toBe('120 100% 50%')
    expect(hexToHslTriplet('#0000ff')).toBe('240 100% 50%')
    expect(hexToHslTriplet('#ffffff')).toBe('0 0% 100%')
    expect(hexToHslTriplet('#000000')).toBe('0 0% 0%')
  })

  it('不带 # 也接受', () => {
    expect(hexToHslTriplet('ffcc00')).toBe('48 100% 50%')
  })

  it('非法输入返回 null', () => {
    expect(hexToHslTriplet('red')).toBeNull()
    expect(hexToHslTriplet('#fff')).toBeNull()
    expect(hexToHslTriplet('#gggggg')).toBeNull()
  })

  it('HSL → hex 转换正确', () => {
    expect(hslTripletToHex('0 100% 50%')).toBe('#ff0000')
    expect(hslTripletToHex('120 100% 50%')).toBe('#00ff00')
    expect(hslTripletToHex('240 6% 10%')).toBe('#18181b')
  })

  it('往返转换误差不超过 2（HSL 取整导致）', () => {
    const hex = '#3b82f6'
    const back = hslTripletToHex(hexToHslTriplet(hex)!)!
    const diff = (a: string, b: string) => {
      const pa = parseInt(a.slice(1), 16)
      const pb = parseInt(b.slice(1), 16)
      return [16, 8, 0].map((shift) => Math.abs(((pa >> shift) & 255) - ((pb >> shift) & 255)))
    }
    expect(Math.max(...diff(hex, back))).toBeLessThanOrEqual(2)
  })
})

describe('主题定制的持久化', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('默认值为缩放 1、无自定义颜色', () => {
    expect(getThemeCustom()).toEqual(DEFAULT_THEME_CUSTOM)
  })

  it('set 后能读回，并做范围钳制', () => {
    setThemeCustom({ fontScale: 5 })
    expect(getThemeCustom().fontScale).toBe(FONT_SCALE_MAX)

    setThemeCustom({ fontScale: 0 })
    expect(getThemeCustom().fontScale).toBe(FONT_SCALE_MIN)
  })

  it('写入 localStorage', () => {
    setThemeCustom({ fontScale: 1.15, textColor: '#ffcc00', accentColor: '#00d4aa' })
    const raw = JSON.parse(localStorage.getItem('tf-theme-custom')!)
    expect(raw).toEqual({ fontScale: 1.15, textColor: '#ffcc00', accentColor: '#00d4aa' })
  })

  it('reset 清空并回到默认', () => {
    setThemeCustom({ fontScale: 1.2, textColor: '#ff0000' })
    const r = resetThemeCustom()
    expect(r).toEqual(DEFAULT_THEME_CUSTOM)
    expect(localStorage.getItem('tf-theme-custom')).toBeNull()
  })

  it('localStorage 内容损坏时安全回落默认', () => {
    localStorage.setItem('tf-theme-custom', 'not-json')
    expect(getThemeCustom()).toEqual(DEFAULT_THEME_CUSTOM)
  })

  it('applyThemeCustom 把值写到 CSS 变量上', () => {
    applyThemeCustom({ fontScale: 1.25, textColor: '#ffcc00', accentColor: '#00d4aa' })
    const style = document.documentElement.style
    expect(style.getPropertyValue('--font-scale')).toBe('1.25')
    expect(style.getPropertyValue('--fg-primary')).toBe('48 100% 50%')
    expect(style.getPropertyValue('--accent')).toBe('168 100% 42%')
  })

  it('取消自定义颜色时移除内联变量（回落到 CSS 默认）', () => {
    applyThemeCustom({ fontScale: 1, textColor: '#ff0000', accentColor: '#00ff00' })
    applyThemeCustom({ fontScale: 1, textColor: null, accentColor: null })
    const style = document.documentElement.style
    expect(style.getPropertyValue('--fg-primary')).toBe('')
    expect(style.getPropertyValue('--accent')).toBe('')
  })
})
