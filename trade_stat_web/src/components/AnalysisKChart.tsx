import { useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import type { PriceLevel, StockLevels } from '@/lib/api'
import { useChartTheme } from '@/lib/colors'
import { EChart } from '@/components/EChart'

export interface AnalysisKChartProps {
  levels: StockLevels
  /** 显示哪些分组（静态价位 + 带状指标） */
  groups: string[]
  height?: number
}

export interface LevelGroupMeta {
  key: string
  label: string
  kind: 'static' | 'curve'
  color: string
}

export const LEVEL_GROUPS: LevelGroupMeta[] = [
  { key: 'sr', label: '压力支撑', kind: 'static', color: '#F04438' },
  { key: 'pivot', label: '枢轴点', kind: 'static', color: '#3B82F6' },
  { key: 'extreme', label: '前高前低', kind: 'static', color: '#F79009' },
  { key: 'boll', label: '布林带', kind: 'curve', color: '#8B5CF6' },
  { key: 'keltner_s', label: 'Keltner短期', kind: 'curve', color: '#06B6D4' },
  { key: 'keltner_m', label: 'Keltner中期', kind: 'curve', color: '#EC4899' },
  { key: 'keltner_l', label: 'Keltner长期', kind: 'curve', color: '#84CC16' },
  { key: 'atr', label: 'ATR波动通道', kind: 'curve', color: '#A855F7' },
  { key: 'gap', label: '缺口位', kind: 'static', color: '#8E8E96' },
  { key: 'fib', label: '斐波那契', kind: 'static', color: '#10B981' },
  { key: 'round', label: '整数关口', kind: 'static', color: '#94A3B8' },
]

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function weekdayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00`)
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getDay()]
}

function fmtPrice(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(2)
}

/** 股 → 万手（1 手 = 100 股） */
function fmtVolume(shares: number | null | undefined): string {
  if (shares == null || !Number.isFinite(shares)) return '—'
  return `${(shares / 1e6).toFixed(2)} 万手`
}

/** 元 → 亿 / 万 */
function fmtAmount(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return Math.abs(v) >= 1e8 ? `${(v / 1e8).toFixed(2)} 亿` : `${(v / 1e4).toFixed(0)} 万`
}

function fmtPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

/** 某分组的条目数（静态=价位条数，带状=曲线条数） */
export function groupCount(levels: StockLevels, g: LevelGroupMeta): number {
  if (g.kind === 'static') return levels.levels[g.key]?.length ?? 0
  return Object.keys(levels.series[g.key] ?? {}).length
}

/**
 * 关键价位日K：蜡烛 + 均线 + 成交量 + 水平价位线 + 带状指标曲线（按分组开关）。
 */
export function AnalysisKChart({ levels, groups, height = 480 }: AnalysisKChartProps) {
  const palette = useChartTheme()

  const option = useMemo<EChartsOption>(() => {
    const bars = levels.bars ?? []
    const dates = bars.map((b) => b.date)
    const candles = bars.map((b) => [b.open ?? 0, b.close ?? 0, b.low ?? 0, b.high ?? 0])
    const volumes = bars.map((b, i) => [
      i,
      b.volume ?? 0,
      (b.close ?? 0) >= (b.open ?? 0) ? 1 : -1,
    ])

    const maSeries = ['ma5', 'ma10', 'ma20', 'ma60']
      .map((key, i) => {
        const data = levels.ma?.[key]
        if (!data) return null
        return {
          name: key.toUpperCase(),
          type: 'line' as const,
          data,
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1, opacity: 0.75 },
          itemStyle: { color: palette.series[i % palette.series.length] },
        }
      })
      .filter(Boolean)

    // 静态价位 → markLine（同组同价去重）
    const markData: Array<Record<string, unknown>> = []
    const seen = new Set<string>()
    for (const g of groups) {
      const meta = LEVEL_GROUPS.find((x) => x.key === g)
      if (!meta || meta.kind !== 'static') continue
      for (const lv of levels.levels[g] ?? []) {
        const key = `${g}|${lv.price}`
        if (seen.has(key)) continue
        seen.add(key)
        markData.push({
          yAxis: lv.price,
          label: {
            show: true,
            formatter: lv.label,
            color: meta.color,
            fontSize: 9,
            position: 'insideEndTop',
          },
          lineStyle: { color: meta.color, type: 'dashed', width: 1, opacity: 0.65 },
        })
      }
    }

    // 带状指标 → 曲线
    const curveSeries: Array<Record<string, unknown>> = []
    for (const g of groups) {
      const meta = LEVEL_GROUPS.find((x) => x.key === g)
      if (!meta || meta.kind !== 'curve') continue
      const s = levels.series[g]
      if (!s) continue
      Object.entries(s).forEach(([name, data], idx) => {
        curveSeries.push({
          name: `${meta.label}·${name}`,
          type: 'line',
          data,
          smooth: true,
          showSymbol: false,
          lineStyle: {
            width: 1,
            opacity: 0.8,
            type: name.includes('mid') ? 'dashed' : 'solid',
          },
          itemStyle: { color: meta.color, opacity: idx === 0 ? 0.9 : 0.7 },
        })
      })
    }

    return {
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        confine: true,
        axisPointer: {
          type: 'cross',
          label: { backgroundColor: palette.accent, color: '#fff', fontSize: 10 },
        },
        backgroundColor: palette.axis,
        borderColor: palette.axis,
        padding: 0,
        extraCssText: 'border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.35);',
        textStyle: { color: '#fff', fontSize: 11 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? (params as Array<{ dataIndex: number }>) : []
          if (!list.length) return ''
          const idx = list[0].dataIndex
          const b = bars[idx]
          if (!b) return ''
          const close = b.close ?? 0
          const prev = idx > 0 ? bars[idx - 1].close : (b.lastClose ?? null)
          const pct = prev != null && prev > 0 ? (close / prev - 1) * 100 : null
          const up = pct == null || pct >= 0
          const color = up ? palette.up : palette.down
          const muted = palette.text
          const divider = `<div style="height:1px;background:${palette.splitLine};margin:5px 0"></div>`
          const kv = (k: string, v: string, c = '#fff') =>
            `<div style="display:flex;justify-content:space-between;gap:14px"><span style="color:${muted}">${k}</span><span style="color:${c};font-variant-numeric:tabular-nums">${v}</span></div>`

          // 均线
          const maKeys = ['ma5', 'ma10', 'ma20', 'ma60']
          const maItems = maKeys
            .map((k, i) => {
              const v = levels.ma?.[k]?.[idx]
              if (v == null || !Number.isFinite(v)) return ''
              return `<span style="color:${palette.series[i % palette.series.length]}">MA${k.slice(2)} ${v.toFixed(2)}</span>`
            })
            .filter(Boolean)

          // 已选指标：静态价位（最新快照）取现价上下各 2 条；通道取当前 bar 的值
          const refClose = levels.close ?? close
          const groupRows: string[] = []
          let hasStatic = false
          for (const key of groups) {
            const meta = LEVEL_GROUPS.find((x) => x.key === key)
            if (!meta) continue
            let vals: string[] = []
            if (meta.kind === 'static') {
              const uniq: PriceLevel[] = []
              for (const lv of levels.levels[key] ?? []) {
                if (!uniq.some((x) => Math.abs(x.price - lv.price) < 0.005)) uniq.push(lv)
              }
              hasStatic = true
              const above = uniq.filter((x) => x.price > refClose).sort((a, b) => a.price - b.price).slice(0, 2)
              const below = uniq
                .filter((x) => x.price <= refClose)
                .sort((a, b) => b.price - a.price)
                .slice(0, 2)
              vals = [...below, ...above]
                .sort((a, b) => b.price - a.price)
                .map((lv) => `${lv.label} <b>${lv.price.toFixed(2)}</b>`)
            } else {
              vals = Object.entries(levels.series[key] ?? {})
                .map(([name, arr]) => {
                  const v = arr?.[idx]
                  if (v == null || !Number.isFinite(v)) return ''
                  return `${CURVE_LABEL[name] ?? name} <b>${v.toFixed(2)}</b>`
                })
                .filter(Boolean) as string[]
            }
            if (!vals.length) continue
            groupRows.push(
              `<div style="margin-top:3px;line-height:1.65"><span style="color:${meta.color}">●</span> ` +
                `<span style="color:${muted};font-size:10px">${meta.label}</span> ` +
                `<span style="font-size:11px">${vals.join(' · ')}</span></div>`,
            )
          }

          const oh = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:0 16px;line-height:1.65">` +
            kv('开', fmtPrice(b.open)) + kv('高', fmtPrice(b.high)) +
            kv('低', fmtPrice(b.low)) + kv('收', fmtPrice(b.close), color) +
            `</div>`

          return (
            `<div style="padding:8px 10px;min-width:210px;max-width:330px">` +
            `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:3px">` +
            `<span style="color:${muted};font-size:10.5px">${b.date} ${weekdayLabel(b.date)}</span>` +
            `<span style="color:${color};font-size:12px;font-weight:600">${fmtPct(pct)}</span>` +
            `</div>` +
            oh +
            `<div style="display:grid;grid-template-columns:1fr 1fr;gap:0 16px;line-height:1.65">` +
            kv('成交量', fmtVolume(b.volume)) + kv('成交额', fmtAmount(b.amount)) +
            kv('换手率', b.turnoverRate != null ? `${b.turnoverRate.toFixed(2)}%` : '—') +
            kv('振幅', prev != null && prev > 0 && b.high != null && b.low != null
              ? `${(((b.high - b.low) / prev) * 100).toFixed(2)}%`
              : '—') +
            `</div>` +
            (maItems.length ? divider + `<div style="line-height:1.7">${maItems.join(' · ')}</div>` : '') +
            (groupRows.length ? divider + groupRows.join('') : '') +
            (hasStatic
              ? `<div style="margin-top:3px;font-size:9.5px;color:${muted};opacity:.75">静态价位为最新快照</div>`
              : '') +
            `</div>`
          )
        },
      },
      grid: [
        { left: 56, right: 16, top: 18, height: height * 0.6 },
        { left: 56, right: 16, top: height * 0.72, height: height * 0.16 },
      ],
      xAxis: [
        {
          type: 'category',
          data: dates,
          boundaryGap: false,
          axisLine: { lineStyle: { color: palette.axis } },
          axisLabel: { color: palette.text, fontSize: 10 },
          splitLine: { show: false },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: dates,
          boundaryGap: false,
          axisLine: { lineStyle: { color: palette.axis } },
          axisLabel: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
        },
      ],
      yAxis: [
        {
          scale: true,
          axisLine: { lineStyle: { color: palette.axis } },
          axisLabel: { color: palette.text, fontSize: 10 },
          splitLine: { lineStyle: { color: palette.splitLine } },
        },
        {
          gridIndex: 1,
          scale: true,
          splitNumber: 2,
          axisLabel: { show: false },
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
        },
      ],
      dataZoom: [
        { type: 'inside', xAxisIndex: [0, 1], start: 0, end: 100 },
        {
          type: 'slider',
          xAxisIndex: [0, 1],
          bottom: 6,
          height: 18,
          start: 0,
          end: 100,
          backgroundColor: 'transparent',
          borderColor: palette.axis,
          fillerColor: 'rgba(59,130,246,0.12)',
          handleStyle: { color: palette.accent },
          textStyle: { color: palette.text, fontSize: 10 },
        },
      ],
      series: [
        {
          name: '日K',
          type: 'candlestick',
          data: candles,
          itemStyle: {
            color: palette.up,
            color0: palette.down,
            borderColor: palette.up,
            borderColor0: palette.down,
          },
          markLine: {
            symbol: 'none',
            silent: true,
            label: { fontSize: 9 },
            data: markData,
          },
        },
        ...(maSeries as object[]),
        ...(curveSeries as object[]),
        {
          name: '成交量',
          type: 'bar',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: volumes,
          large: true,
          itemStyle: {
            color: (params: { dataIndex: number }) => {
              const v = volumes[params.dataIndex]
              return v[2] > 0 ? palette.up : palette.down
            },
          },
        },
      ],
    }
  }, [levels, groups, palette, height])

  return <EChart option={option} height={height} />
}

/** 通道字段名 → 中文名 */
const CURVE_LABEL: Record<string, string> = {
  upper: '上轨',
  mid: '中轨',
  lower: '下轨',
  upper1: '+1 ATR',
  lower1: '-1 ATR',
  upper2: '+2 ATR',
  lower2: '-2 ATR',
}

export interface LevelItemView {
  label: string
  price: number
}

export interface LevelGroupView {
  key: string
  label: string
  color: string
  kind: 'static' | 'curve'
  items: LevelItemView[]
}

/**
 * 按指标分组整理当前可见价位（供图表下方面板分类展示）。
 * 顺序固定为 LEVEL_GROUPS 的顺序，避免开关顺序导致列表跳动。
 */
export function groupedLevelItems(levels: StockLevels, groups: string[]): LevelGroupView[] {
  const out: LevelGroupView[] = []
  for (const meta of LEVEL_GROUPS) {
    if (!groups.includes(meta.key)) continue
    const items: LevelItemView[] = []
    if (meta.kind === 'static') {
      for (const lv of levels.levels[meta.key] ?? []) {
        items.push({ label: lv.label, price: lv.price })
      }
    } else {
      const set = levels.series[meta.key]
      if (set) {
        for (const [name, arr] of Object.entries(set)) {
          const last = [...(arr ?? [])].reverse().find((v) => typeof v === 'number' && Number.isFinite(v))
          if (typeof last === 'number') {
            items.push({ label: CURVE_LABEL[name] ?? name, price: last })
          }
        }
      }
    }
    if (items.length) {
      out.push({ key: meta.key, label: meta.label, color: meta.color, kind: meta.kind, items })
    }
  }
  return out
}

