import { useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import type { PriceLevel, StockQuotation } from '@/lib/api'
import { useChartTheme } from '@/lib/colors'
import { EChart } from '@/components/EChart'

export interface AnalysisKChartProps {
  data: StockQuotation[]
  levels: Record<string, PriceLevel[]>
  /** 显示哪些价位分组（sr / pivot / fib / round） */
  groups: string[]
  height?: number
}

const GROUP_STYLE: Record<string, { color: string; name: string }> = {
  sr: { color: '#F04438', name: '支撑压力' },
  pivot: { color: '#3B82F6', name: '枢轴点' },
  fib: { color: '#8B5CF6', name: '斐波那契' },
  round: { color: '#8E8E96', name: '整数关口' },
}

/**
 * 关键价位日K：蜡烛 + 均线 + 成交量 + 水平价位线（按分组开关）。
 */
export function AnalysisKChart({ data, levels, groups, height = 480 }: AnalysisKChartProps) {
  const palette = useChartTheme()

  const option = useMemo<EChartsOption>(() => {
    const dates = data.map((d) => d.day)
    const candles = data.map((d) => [d.open, d.close, d.low, d.high])
    const volumes = data.map((d, i) => [i, d.turnover ?? 0, d.close >= d.open ? 1 : -1])
    const closes = data.map((d) => d.close)

    const ma = (n: number) => {
      const out: Array<number | null> = []
      for (let i = 0; i < closes.length; i++) {
        if (i < n - 1) {
          out.push(null)
          continue
        }
        let sum = 0
        for (let j = 0; j < n; j++) sum += closes[i - j]
        out.push(Number((sum / n).toFixed(2)))
      }
      return out
    }

    // 价位线：同组同价去重，避免重叠
    const markData: Array<Record<string, unknown>> = []
    const seen = new Set<string>()
    for (const g of groups) {
      const style = GROUP_STYLE[g]
      if (!style) continue
      for (const lv of levels[g] ?? []) {
        const key = `${g}|${lv.price}`
        if (seen.has(key)) continue
        seen.add(key)
        markData.push({
          yAxis: lv.price,
          label: {
            show: true,
            formatter: lv.label,
            color: style.color,
            fontSize: 9,
            position: 'insideEndTop',
          },
          lineStyle: { color: style.color, type: 'dashed', width: 1, opacity: 0.7 },
        })
      }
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
        { type: 'inside', xAxisIndex: [0, 1], start: 55, end: 100 },
        {
          type: 'slider',
          xAxisIndex: [0, 1],
          bottom: 6,
          height: 18,
          start: 55,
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
        ...[5, 10, 20, 60].map((n, i) => ({
          name: `MA${n}`,
          type: 'line' as const,
          data: ma(n),
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1, opacity: 0.75 },
          itemStyle: { color: palette.series[i % palette.series.length] },
        })),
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
  }, [data, levels, groups, palette, height])

  return <EChart option={option} height={height} />
}
