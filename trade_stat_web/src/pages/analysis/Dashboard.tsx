import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { ECharts } from 'echarts'
import { useQuery } from '@tanstack/react-query'
import { api, type ProfitDayStat } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoneyComma } from '@/lib/format'
import { useChartTheme } from '@/lib/colors'
import { buildProfitTrendOption } from '@/lib/chartOptions'
import { EChart } from '@/components/EChart'
import { ChartCard, CardField } from '@/components/ChartCard'
import { Card } from '@/components/Card'
import { PageLoading } from '@/components/PageLoading'

/** 把 { 日期: ProfitDayStat } 拆成 parallel 数组 */
function splitPeriod(map: Record<string, ProfitDayStat> | undefined) {
  const days: string[] = []
  const profits: number[] = []
  const sumProfits: number[] = []
  let sum = 0
  Object.entries(map ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .forEach(([day, stat]) => {
      days.push(day)
      profits.push(stat.profit ?? 0)
      sum += stat.profit ?? 0
      sumProfits.push(Number(sum.toFixed(2)))
    })
  return { days, profits, sumProfits }
}

/**
 * 分析总览：顶部四个统计卡片 + 盈亏水位（累计收益曲线）。
 */
export default function Dashboard() {
  const palette = useChartTheme()

  const { data: dash, isLoading } = useQuery({
    queryKey: QK.dashboard,
    queryFn: api.dashboard,
    staleTime: 10_000,
  })

  // 印花税 / 佣金：按股票汇总后求和
  const { data: stockStats } = useQuery({
    queryKey: QK.stockStats,
    queryFn: api.stockStats,
    staleTime: 60_000,
  })

  const { data: dayStats } = useQuery({
    queryKey: QK.profitStats('day'),
    queryFn: () => api.profitStats('day'),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })

  const feeTotals = useMemo(() => {
    const list = stockStats ?? []
    return {
      tax: list.reduce((s, x) => s + (x.tax ?? 0), 0),
      commission: list.reduce((s, x) => s + (x.commission ?? 0), 0),
    }
  }, [stockStats])

  const trend = useMemo(() => splitPeriod(dayStats), [dayStats])
  const trendOption = useMemo(
    () => buildProfitTrendOption(trend.days, trend.sumProfits, palette),
    [trend, palette],
  )

  // ===== 当前缩放区域内的最高/最低点标注 =====
  const chartRef = useRef<ECharts | null>(null)
  const applyRef = useRef<() => void>(() => {})

  const applyMarkers = useCallback(() => {
    const chart = chartRef.current
    const { days, sumProfits } = trend
    if (!chart || !days.length) return

    const option = chart.getOption() as { dataZoom?: Array<{ start?: number; end?: number }> }
    const startPct = option?.dataZoom?.[0]?.start ?? 90
    const endPct = option?.dataZoom?.[0]?.end ?? 100
    const n = days.length
    const from = Math.max(0, Math.floor((startPct / 100) * (n - 1)))
    const to = Math.min(n - 1, Math.ceil((endPct / 100) * (n - 1)))
    if (to < from) return

    let maxI = from
    let minI = from
    for (let i = from; i <= to; i++) {
      if (sumProfits[i] > sumProfits[maxI]) maxI = i
      if (sumProfits[i] < sumProfits[minI]) minI = i
    }

    const fmt = (v: number) =>
      v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const label = (tag: string, i: number, position: 'top' | 'bottom') => ({
      show: true,
      position,
      color: palette.text,
      fontSize: 10,
      lineHeight: 14,
      textBorderColor: 'rgba(0,0,0,0.75)',
      textBorderWidth: 2,
      formatter: `${tag} ${fmt(sumProfits[i])}\n${days[i]}`,
    })

    chart.setOption({
      series: [
        {
          id: 'trend',
          markPoint: {
            symbol: 'circle',
            symbolSize: 7,
            data: [
              {
                name: '最高',
                coord: [days[maxI], sumProfits[maxI]],
                value: sumProfits[maxI],
                itemStyle: { color: palette.up },
                label: label('最高', maxI, 'top'),
              },
              {
                name: '最低',
                coord: [days[minI], sumProfits[minI]],
                value: sumProfits[minI],
                itemStyle: { color: palette.down },
                label: label('最低', minI, 'bottom'),
              },
            ],
          },
        },
      ],
    })
  }, [trend, palette])

  applyRef.current = applyMarkers

  // 图表初始化后绑定 dataZoom，并在数据/尺寸变化后重算标注
  useEffect(() => {
    applyMarkers()
  }, [applyMarkers])

  if (isLoading && !dash) {
    return <PageLoading />
  }

  return (
    <div className="flex flex-col gap-4">
      {/* ===== 第一行：4 个统计卡片 ===== */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <ChartCard
          title="当前市值"
          tip="当前持仓的总市值"
          total={fmtMoneyComma(dash?.marketValue)}
        >
          <CardField label="持仓收益:" value={fmtMoneyComma(dash?.currentProfit)} />
        </ChartCard>

        <ChartCard title="总收益" tip="所有交易的总收益" total={fmtMoneyComma(dash?.totalProfit)}>
          <CardField label="本周:" value={fmtMoneyComma(dash?.weekProfit)} />
          <CardField label="本月:" value={fmtMoneyComma(dash?.monthProfit)} />
        </ChartCard>

        <ChartCard title="总流水" tip="所有交易流水之和" total={fmtMoneyComma(dash?.capitalFlow)}>
          <CardField label="本周:" value={fmtMoneyComma(dash?.weekCapitalFlow)} />
          <CardField label="本月:" value={fmtMoneyComma(dash?.monthCapitalFlow)} />
        </ChartCard>

        <ChartCard title="总次数" tip="总交易次数" total={dash?.tradeCount ?? 0}>
          <CardField label="本周次数:" value={dash?.weekTradeCount ?? 0} />
          <CardField label="本月次数:" value={dash?.monthTradeCount ?? 0} />
        </ChartCard>

        <ChartCard title="总印花税" tip="所有卖出交易的印花税合计" total={fmtMoneyComma(feeTotals.tax)}>
          <CardField label="占总流水:" value={`${((feeTotals.tax / (dash?.capitalFlow || 1)) * 100).toFixed(3)}%`} />
        </ChartCard>

        <ChartCard title="总佣金" tip="所有交易的佣金合计" total={fmtMoneyComma(feeTotals.commission)}>
          <CardField label="占总流水:" value={`${((feeTotals.commission / (dash?.capitalFlow || 1)) * 100).toFixed(3)}%`} />
        </ChartCard>
      </div>

      {/* ===== 盈亏水位：累计收益曲线 ===== */}
      <Card title="盈亏水位">
        <div className="p-3">
          <EChart
            option={trendOption}
            height={420}
            onReady={(chart) => {
              chartRef.current = chart
              chart.on('dataZoom', () => applyRef.current())
              // 图表挂载时页面可能还没数据（之前是 PageLoading，EChart 未渲染），
              // 此时上面的 effect 已经跑过且 chartRef 为空，这里补一次
              window.setTimeout(() => applyRef.current(), 0)
            }}
          />
        </div>
      </Card>
    </div>
  )
}
