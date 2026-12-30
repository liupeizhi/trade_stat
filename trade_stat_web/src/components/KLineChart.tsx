import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { useChartTheme } from '@/lib/colors'
import { pointColor } from '@/lib/tradePoints'
import type { StockQuotation, TradePoint, WatchlistEvent } from '@/lib/api'

export interface KLineChartProps {
  data: StockQuotation[]
  height?: number
  /** 是否显示成交量副图 */
  showVolume?: boolean
  /** 显示的均线周期，默认 [5, 10, 20, 30, 60]；传 [] 表示不画均线 */
  maPeriods?: number[]
  /** 主图系列名（日K / 周K / 月K） */
  label?: string
  /** 买卖点标记（来自 trade_points，建仓点 O 已由调用方标记） */
  points?: TradePoint[]
  /** 止损/止盈提醒价（水平虚线，仅 K 线图显示） */
  alertLevels?: { stopLoss?: number | null; takeProfit?: number | null }
  /** 自选股加入/删除历史（竖向虚线标记） */
  watchEvents?: WatchlistEvent[]
  /** 点击买卖点标记时回调（参数为被点中的点，含当日成交明细） */
  onPointClick?: (point: TradePoint) => void
  className?: string
}

const fmtNum = (v: number) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '—')

/**
 * 成交量（手）→ 万/亿，避免 tooltip 里一长串数字。
 *
 * 注意：库里 daily K 的 turnover 统一按「股」存
 * （QuotationSupport.sharesFromLots 把东财/腾讯的手 ×100），
 * 所以调用前要 /100 换成手，才能和分时图的口径一致。
 */
function fmtVolume(v: number): string {
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(2)} 万`
  return String(Math.round(v))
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
 * 上：蜡烛图 + MA5/MA10/MA20/MA30/MA60
 * 下：成交量柱状图
 */
export function KLineChart({
  data,
  height = 420,
  showVolume = true,
  maPeriods = [5, 10, 20, 30, 60],
  label = '日K',
  points,
  alertLevels,
  watchEvents,
  onPointClick,
  className,
}: KLineChartProps) {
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
    // 每根 K 的涨跌幅：相对「前一根收盘」，第一根用日K自带的前收盘
    const changes = data.map((d, i) => {
      const prev = i > 0 ? data[i - 1].close : d.lastClose
      return typeof prev === 'number' && prev > 0 ? ((d.close - prev) / prev) * 100 : null
    })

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

    // 均线只算一次：series 和 tooltip 共用
    const maSeries = maPeriods.map((n) => ({ n, values: ma(n) }))

    // 自选股加入/删除竖向标记线
    const dateSet = new Set(dates)
    const watchMarkLineData: Array<Record<string, unknown>> = []
    ;(watchEvents ?? []).forEach((ev) => {
      if (!ev.date || !dateSet.has(ev.date)) return
      const add = ev.type === 'ADD'
      const color = add ? palette.accent : palette.series[2]
      watchMarkLineData.push({
        xAxis: ev.date,
        label: {
          show: true,
          formatter: `${add ? '加自选' : '删自选'} ${ev.date.slice(5)}`,
          color,
          fontSize: 9,
          position: 'insideEndTop',
        },
        lineStyle: { color, type: 'dashed', width: 1, opacity: 0.75 },
      })
    })

    // 止损 / 止盈水平虚线（只画在 K 线图上）
    const alertMarkLineData: Array<Record<string, unknown>> = []
    if (alertLevels?.stopLoss && alertLevels.stopLoss > 0) {
      alertMarkLineData.push({
        yAxis: alertLevels.stopLoss,
        label: {
          formatter: `止损 ${alertLevels.stopLoss.toFixed(2)}`,
          color: palette.down,
          position: 'insideEndTop',
        },
        lineStyle: { color: palette.down, opacity: 0.9, type: 'dashed', width: 1 },
      })
    }
    if (alertLevels?.takeProfit && alertLevels.takeProfit > 0) {
      alertMarkLineData.push({
        yAxis: alertLevels.takeProfit,
        label: {
          formatter: `止盈 ${alertLevels.takeProfit.toFixed(2)}`,
          color: palette.up,
          position: 'insideEndTop',
        },
        lineStyle: { color: palette.up, opacity: 0.9, type: 'dashed', width: 1 },
      })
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
          formatter: (params: unknown) => {
            const arr = Array.isArray(params) ? params : [params]
            const hit = arr.find(
              (x) => (x as { seriesType?: string }).seriesType === 'candlestick',
            ) as { dataIndex?: number } | undefined
            if (!hit || hit.dataIndex == null) return ''
            const i = hit.dataIndex
            const d = data[i]
            if (!d) return ''
            const pct = changes[i]
            const color = pct == null ? palette.text : pct > 0 ? palette.up : pct < 0 ? palette.down : palette.text
            const change = pct == null ? '—' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
            const maText = maSeries
              .map(({ n, values }, idx) => {
                const v = values[i]
                return typeof v === 'number'
                  ? `<span style="color:${palette.series[idx % palette.series.length]}">MA${n} ${v.toFixed(2)}</span>`
                  : ''
              })
              .filter(Boolean)
              .join('　')
            return [
              `<div style="font-size:11px;line-height:1.7;min-width:150px">`,
              `<div style="font-weight:600;color:${palette.text}">${d.day}</div>`,
              `<div>开 ${fmtNum(d.open)}　高 <span style="color:${palette.up}">${fmtNum(d.high)}</span></div>`,
              `<div>低 <span style="color:${palette.down}">${fmtNum(d.low)}</span>　收 <span style="color:${color}">${fmtNum(d.close)}</span></div>`,
              `<div style="color:${color};font-weight:600">涨跌 ${change}</div>`,
              `<div>量 ${fmtVolume((d.turnover ?? 0) / 100)} 手</div>`,
              maText ? `<div>${maText}</div>` : '',
              `</div>`,
            ].join('')
          },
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
            name: label,
            type: 'candlestick',
            data: candles,
            itemStyle: {
              color: palette.up,
              color0: palette.down,
              borderColor: palette.up,
              borderColor0: palette.down,
            },
            markLine: alertMarkLineData.length || watchMarkLineData.length
              ? {
                  symbol: 'none',
                  silent: true,
                  label: { fontSize: 10 },
                  lineStyle: { type: 'dashed', width: 1 },
                  data: [...alertMarkLineData, ...watchMarkLineData],
                }
              : undefined,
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
          ...maSeries.map(({ n, values }, i) => ({
            name: `MA${n}`,
            type: 'line' as const,
            data: values,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1, opacity: 0.8 - i * 0.1 },
            itemStyle: { color: palette.series[i % palette.series.length] },
          })),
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
  }, [data, height, showVolume, maPeriods, label, palette, points, alertLevels, watchEvents])

  return (
    <div
      ref={elRef}
      style={{ height, width: '100%' }}
      className={className}
    />
  )
}
