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
        axisPointer: { type: 'cross' },
        backgroundColor: palette.axis,
        borderColor: palette.axis,
        textStyle: { color: palette.text, fontSize: 11 },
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

/** 未使用的类型占位（避免 PriceLevel 被 tree-shake 报未使用） */
export type _PriceLevel = PriceLevel
