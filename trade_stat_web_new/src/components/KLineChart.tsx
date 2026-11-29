import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { useChartTheme } from '@/lib/colors'
import { pointColor } from '@/lib/tradePoints'
import type { StockQuotation, TradePoint } from '@/lib/api'

export interface KLineChartProps {
  data: StockQuotation[]
  height?: number
  /** 是否显示成交量副图 */
  showVolume?: boolean
  /** 买卖点标记（来自 trade_points，建仓点 O 已由调用方标记） */
  points?: TradePoint[]
  /** 点击买卖点标记时回调（参数为被点中的点，含当日成交明细） */
  onPointClick?: (point: TradePoint) => void
  className?: string
}

/** 买卖点标记：O=建仓 B=买 S=卖 T=做T C=清仓 */
function buildMarkPoints(
  points: TradePoint[],
  colors: { up: string; down: string; accent: string; muted: string; warning?: string },
) {
  const out: Array<Record<string, unknown>> = []
  points.forEach((tp) => {
    out.push({
      name: tp.name,
      value: tp.name,
      coord: [tp.day, tp.price],
      itemStyle: { color: pointColor(tp.name, colors) },
      label: { fontWeight: 'bold' },
      // 挂上原始数据，点击时可取出当日成交明细
      _point: tp,
    })
  })
  return out
}

/**
 * 日 K 线图（ECharts candlestick）
 *
 * 上：蜡烛图 + MA5/MA10/MA20
 * 下：成交量柱状图
 */
export function KLineChart({ data, height = 420, showVolume = true, points, onPointClick, className }: KLineChartProps) {
  const elRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const palette = useChartTheme()
  // 用 ref 持有回调，避免因回调变化重建图表
  const onPointClickRef = useRef(onPointClick)
  onPointClickRef.current = onPointClick

  useEffect(() => {
    if (!elRef.current) return
    const chart = echarts.init(elRef.current)
    chartRef.current = chart

    // 点击买卖点标记 → 上抛该点的当日成交明细
    chart.on('click', (params) => {
      if (params.componentType !== 'markPoint') return
      const point = (params.data as { _point?: TradePoint } | undefined)?._point
      if (point) onPointClickRef.current?.(point)
    })

    // 悬停在标记上时显示手型光标，提示可点击
    chart.on('mouseover', (params) => {
      if (params.componentType === 'markPoint' && elRef.current) {
        elRef.current.style.cursor = 'pointer'
      }
    })
    chart.on('mouseout', () => {
      if (elRef.current) elRef.current.style.cursor = ''
    })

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

    const dates = data.map((d) => d.day)
    // ECharts candlestick 数据顺序: [open, close, low, high]
    const candles = data.map((d) => [d.open, d.close, d.low, d.high])
    const volumes = data.map((d, i) => [i, d.turnover ?? 0, d.close >= d.open ? 1 : -1])

    const ma = (n: number) => {
      const out: (number | '-')[] = []
      for (let i = 0; i < data.length; i++) {
        if (i < n - 1) {
          out.push('-')
          continue
        }
        let sum = 0
        for (let j = 0; j < n; j++) sum += data[i - j].close
        out.push(Number((sum / n).toFixed(2)))
      }
      return out
    }

    chart.setOption(
      {
        animation: false,
        backgroundColor: 'transparent',
        legend: { show: false },
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'cross' },
          backgroundColor: palette.axis,
          borderColor: palette.axis,
          textStyle: { color: palette.text, fontSize: 11 },
        },        grid: showVolume
          ? [
              { left: 56, right: 16, top: 16, height: height * 0.62 },
              { left: 56, right: 16, top: height * 0.72, height: height * 0.16 },
            ]
          : [{ left: 56, right: 16, top: 16, bottom: 40 }],
        xAxis: showVolume
          ? [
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
            ]
          : [
              {
                type: 'category',
                data: dates,
                boundaryGap: false,
                axisLine: { lineStyle: { color: palette.axis } },
                axisLabel: { color: palette.text, fontSize: 10 },
              },
            ],
        yAxis: showVolume
          ? [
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
            ]
          : [
              {
                scale: true,
                axisLine: { lineStyle: { color: palette.axis } },
                axisLabel: { color: palette.text, fontSize: 10 },
                splitLine: { lineStyle: { color: palette.splitLine } },
              },
            ],
        dataZoom: [
          { type: 'inside', xAxisIndex: showVolume ? [0, 1] : [0], start: 60, end: 100 },
          {
            show: true,
            type: 'slider',
            xAxisIndex: showVolume ? [0, 1] : [0],
            bottom: 6,
            height: 18,
            start: 60,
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
            markPoint: points?.length
              ? {
                  symbolSize: 34,
                  data: buildMarkPoints(points, {
                    up: palette.up,
                    down: palette.down,
                    accent: palette.accent,
                    muted: palette.text,
                  }),
                }
              : undefined,
          },
          {
            name: 'MA5',
            type: 'line',
            data: ma(5),
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1, opacity: 0.8 },
            itemStyle: { color: palette.series[0] },
          },
          {
            name: 'MA10',
            type: 'line',
            data: ma(10),
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1, opacity: 0.7 },
            itemStyle: { color: palette.series[1] },
          },
          {
            name: 'MA20',
            type: 'line',
            data: ma(20),
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1, opacity: 0.6 },
            itemStyle: { color: palette.series[2] },
          },
          ...(showVolume
            ? [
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
              ]
            : []),
        ],
      },
      true,
    )
  }, [data, height, showVolume, palette, points])

  return (
    <div
      ref={elRef}
      style={{ height, width: '100%' }}
      className={className}
    />
  )
}
