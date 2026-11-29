import { describe, expect, it } from 'vitest'
import {
  fmtPrice,
  fmtPct,
  fmtPctRaw,
  fmtMoney,
  fmtMoneyComma,
  fmtVolume,
  fmtBigNum,
  priceColorClass,
  profitColorClass,
  profitDotClass,
} from '@/lib/format'

describe('数字格式化', () => {
  it('null/undefined 一律显示占位符而非 0', () => {
    expect(fmtPrice(null)).toBe('—')
    expect(fmtPrice(undefined)).toBe('—')
    expect(fmtMoney(null)).toBe('—')
    expect(fmtPct(null)).toBe('—')
    expect(fmtVolume(null)).toBe('—')
    expect(fmtBigNum(null)).toBe('—')
  })

  it('NaN 也走占位符，不输出 "NaN"', () => {
    expect(fmtPrice(NaN)).toBe('—')
    expect(fmtMoney(NaN)).toBe('—')
  })

  it('价格保留两位小数', () => {
    expect(fmtPrice(13.7)).toBe('13.70')
    expect(fmtPrice(13.711585)).toBe('13.71')
  })

  it('金额带 ¥ 前缀', () => {
    expect(fmtMoney(0)).toBe('¥ 0.00')
    expect(fmtMoney(282454.94)).toBe('¥ 282454.94')
    expect(fmtMoney(-14053.94)).toBe('¥ -14053.94')
  })

  it('千分位金额（对应旧版 numeral 0,0.00）', () => {
    expect(fmtMoneyComma(3202843.32)).toBe('¥ 3,202,843.32')
    expect(fmtMoneyComma(-901767.41)).toBe('¥ -901,767.41')
    expect(fmtMoneyComma(313033197.5)).toBe('¥ 313,033,197.50')
    expect(fmtMoneyComma(0)).toBe('¥ 0.00')
    expect(fmtMoneyComma(999)).toBe('¥ 999.00')
    expect(fmtMoneyComma(1000)).toBe('¥ 1,000.00')
    expect(fmtMoneyComma(null)).toBe('—')
  })

  it('百分比 0.x 输入按 ×100 渲染并带正号', () => {
    expect(fmtPct(0.0109)).toBe('+1.09%')
    expect(fmtPct(0.1200)).toBe('+12.00%')
    expect(fmtPct(-0.0498)).toBe('-4.98%')
    expect(fmtPct(0)).toBe('0.00%')
  })

  it('fmtPctRaw 用于已是百分数的值', () => {
    expect(fmtPctRaw(4.98)).toBe('+4.98%')
    expect(fmtPctRaw(-4.98)).toBe('-4.98%')
  })

  it('成交量按万/亿缩写', () => {
    expect(fmtVolume(999)).toBe('999')
    expect(fmtVolume(24300)).toBe('2.43万')
    expect(fmtVolume(150000000)).toBe('1.50亿')
  })

  it('大数按万/亿/万亿缩写', () => {
    expect(fmtBigNum(4500)).toBe('4500')
    expect(fmtBigNum(45170)).toBe('4.52万')
    expect(fmtBigNum(320000000)).toBe('3.20亿')
  })
})

describe('A 股语义色：红涨绿跌', () => {  it('正数返回 bull（红）', () => {
    expect(priceColorClass(1.5)).toBe('text-bull')
    expect(profitColorClass(100)).toBe('text-bull')
  })

  it('负数返回 bear（绿）', () => {
    expect(priceColorClass(-1.5)).toBe('text-bear')
    expect(profitColorClass(-100)).toBe('text-bear')
  })

  it('0 与 null 返回 muted，不着色', () => {
    expect(priceColorClass(0)).toBe('text-muted')
    expect(priceColorClass(null)).toBe('text-muted')
    expect(profitColorClass(undefined)).toBe('text-muted')
  })
})

describe('日历圆点配色（历史持仓）', () => {
  it('盈利日 → 红点', () => {
    expect(profitDotClass(277449.93)).toBe('bg-bull')
    expect(profitDotClass(0.01)).toBe('bg-bull')
  })

  it('亏损日 → 绿点', () => {
    expect(profitDotClass(-201121.5)).toBe('bg-bear')
    expect(profitDotClass(-0.01)).toBe('bg-bear')
  })

  it('持平/无数据 → 灰点', () => {
    expect(profitDotClass(0)).toBe('bg-muted')
    expect(profitDotClass(null)).toBe('bg-muted')
    expect(profitDotClass(undefined)).toBe('bg-muted')
    expect(profitDotClass(NaN)).toBe('bg-muted')
  })
})
