import { useMemo } from 'react'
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

  const trendOption = useMemo(() => {
    const { days, sumProfits } = splitPeriod(dayStats)
    return buildProfitTrendOption(days, sumProfits, palette)
  }, [dayStats, palette])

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
          <EChart option={trendOption} height={420} />
        </div>
      </Card>
    </div>
  )
}
