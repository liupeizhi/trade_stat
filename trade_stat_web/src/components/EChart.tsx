import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'

export interface EChartProps {
  /** ECharts option（由调用方构建） */
  option: echarts.EChartsOption
  height?: number | string
  width?: number | string
  className?: string
  /** option 变化时是否完全替换（默认 true，避免旧 series 残留） */
  notMerge?: boolean
}

/**
 * 通用 ECharts 容器。
 *
 * 负责：初始化、随 option 更新、窗口 resize、卸载时 dispose。
 * 图表配置由调用方传入，本组件不理解业务。
 */
export function EChart({ option, height = 300, width = '100%', className, notMerge = true }: EChartProps) {
  const elRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)

  useEffect(() => {
    if (!elRef.current) return
    const chart = echarts.init(elRef.current)
    chartRef.current = chart

    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(elRef.current)

    return () => {
      ro.disconnect()
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    chartRef.current?.setOption(option, notMerge)
  }, [option, notMerge])

  return <div ref={elRef} style={{ height, width }} className={className} />
}
