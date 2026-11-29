import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { useChartTheme } from '@/lib/colors'

export interface ProfitCurvePoint {
  day: string
  sumProfit: number
  dayProfit: number
}

export interface ProfitCurveProps {
  data: ProfitCurvePoint[]
  height?: number
  className?: string
}

/** 累计收益曲线 + 当日盈亏柱状图 */
export function ProfitCurve({ data, height = 300, className }: ProfitCurveProps) {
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

    const days = data.map((d) => d.day)
    const sumProfit = data.map((d) => d.sumProfit)
    const dayProfit = data.map((d) => d.dayProfit)

    chart.setOption(
      {
        animation: false,
        backgroundColor: 'transparent',
        legend: {
          show: true,
          top: 0,
          right: 0,
          textStyle: { color: palette.text, fontSize: 11 },
          itemWidth: 14,
          itemHeight: 8,
        },
        tooltip: {
          trigger: 'axis',
          backgroundColor: palette.axis,
          borderColor: palette.axis,
          textStyle: { color: palette.text, fontSize: 11 },
          valueFormatter: (v: unknown) => (typeof v === 'number' ? v.toFixed(2) : String(v ?? '')),
        },
        grid: [
          { left: 60, right: 16, top: 28, height: height * 0.58 },
          { left: 60, right: 16, top: height * 0.74, height: height * 0.16 },
        ],
        xAxis: [
          {
            type: 'category',
            data: days,
            boundaryGap: false,
            axisLine: { lineStyle: { color: palette.axis } },
            axisLabel: { color: palette.text, fontSize: 10 },
          },
          {
            type: 'category',
            gridIndex: 1,
            data: days,
            axisLine: { lineStyle: { color: palette.axis } },
            axisLabel: { show: false },
            axisTick: { show: false },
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
        series: [
          {
            name: '累计收益',
            type: 'line',
            data: sumProfit,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1.8, color: palette.accent },
            itemStyle: { color: palette.accent },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(59,130,246,0.24)' },
                  { offset: 1, color: 'rgba(59,130,246,0.01)' },
                ],
              },
            },
          },
          {
            name: '当日盈亏',
            type: 'bar',
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: dayProfit.map((v) => ({
              value: v,
              itemStyle: { color: v >= 0 ? palette.up : palette.down },
            })),
          },
        ],
      },
      true,
    )
  }, [data, height, palette])

  return <div ref={elRef} style={{ height, width: '100%' }} className={className} />
}
