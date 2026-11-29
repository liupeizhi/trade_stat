import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { useChartTheme } from '@/lib/colors'

export interface ScoreBucket {
  range: string
  count: number
}

export interface ScoreDistributionProps {
  data: ScoreBucket[]
  height?: number
  className?: string
}

/** 评分分布柱状图 —— 低分绿、高分红（与 A 股涨跌色语义一致：红色代表"好"） */
export function ScoreDistribution({ data, height = 280, className }: ScoreDistributionProps) {
  const elRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const palette = useChartTheme()

  useEffect(() => {
    if (!elRef.current) return
    const chart = echarts.init(elRef.current)
    chartRef.current = chart
    const resize = () => chart.resize()
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('resize', resize)
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !data.length) return

    const ranges = data.map((d) => d.range)
    const counts = data.map((d) => d.count)
    // 分数越高越"红"（盈利色），越低越"绿"
    const colorAt = (i: number) => {
      const ratio = data.length > 1 ? i / (data.length - 1) : 0
      return ratio >= 0.6 ? palette.up : ratio >= 0.3 ? palette.series[2] : palette.down
    }

    chart.setOption(
      {
        animation: false,
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: palette.axis,
          borderColor: palette.axis,
          textStyle: { color: palette.text, fontSize: 11 },
        },
        grid: { left: 48, right: 16, top: 16, bottom: 32 },
        xAxis: {
          type: 'category',
          data: ranges,
          axisLine: { lineStyle: { color: palette.axis } },
          axisLabel: { color: palette.text, fontSize: 11 },
          axisTick: { show: false },
        },
        yAxis: {
          type: 'value',
          axisLine: { show: false },
          axisLabel: { color: palette.text, fontSize: 10 },
          splitLine: { lineStyle: { color: palette.splitLine } },
        },
        series: [
          {
            name: '笔数',
            type: 'bar',
            data: counts.map((v, i) => ({
              value: v,
              itemStyle: { color: colorAt(i), borderRadius: [4, 4, 0, 0] },
            })),
            barMaxWidth: 56,
            label: {
              show: true,
              position: 'top',
              color: palette.text,
              fontSize: 11,
            },
          },
        ],
      },
      true,
    )
  }, [data, height, palette])

  return <div ref={elRef} style={{ height, width: '100%' }} className={className} />
}
