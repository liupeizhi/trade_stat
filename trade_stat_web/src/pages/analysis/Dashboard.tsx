import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type ProfitDayStat } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { useChartTheme } from '@/lib/colors'
import { useCodeMap } from '@/lib/codeMap'
import { fmtMoneyComma } from '@/lib/format'
import { cn } from '@/lib/cn'
import { ChartCard, CardField } from '@/components/ChartCard'
import { EChart } from '@/components/EChart'
import { PageLoading } from '@/components/PageLoading'
import { Card } from '@/components/Card'
import {
  buildProfitTrendOption,
  buildProfitBarOption,
  buildFlowPieOption,
  buildProfitRankOption,
  buildTimesDonutOption,
  buildHoldRankOption,
} from '@/lib/chartOptions'

/** 利润周期 Tab —— 与旧版一致 */
const PERIOD_TABS = [
  { key: 'trend', label: '累计收益趋势' },
  { key: 'day', label: '每日收益' },
  { key: 'month', label: '每月收益' },
  { key: 'year', label: '每年收益' },
] as const

type PeriodTab = (typeof PERIOD_TABS)[number]['key']

/** 把 { 日期: ProfitDayStat } 拆成 parallel 数组 */
function splitPeriod(map: Record<string, ProfitDayStat> | undefined) {
  const entries = Object.entries(map ?? {})
  return {
    days: entries.map(([k]) => k),
    profits: entries.map(([, v]) => v.profit ?? 0),
    sumProfits: entries.map(([, v]) => v.sumProfit ?? 0),
  }
}

export default function Dashboard() {
  const palette = useChartTheme()
  const codeMap = useCodeMap()
  const [tab, setTab] = useState<PeriodTab>('trend')

  // 概览指标 + 四个分布数据
  const { data: dash, isLoading } = useQuery({
    queryKey: QK.dashboard,
    queryFn: api.dashboard,
    staleTime: 10_000,
  })

  // 周期收益：day 始终需要（趋势图与每日收益共用），month/year 按需加载
  const { data: dayStats } = useQuery({
    queryKey: QK.profitStats('day'),
    queryFn: () => api.profitStats('day'),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })
  const { data: monthStats } = useQuery({
    queryKey: QK.profitStats('month'),
    queryFn: () => api.profitStats('month'),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })
  const { data: yearStats } = useQuery({
    queryKey: QK.profitStats('year'),
    queryFn: () => api.profitStats('year'),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })

  // 名称解析：'其他' 等非股票代码键原样返回
  const nameOf = (code: string) => codeMap[code]?.name ?? code

  // ===== 图表数据 =====
  const flowPie = useMemo(() => {
    const src = dash?.capitalFlows ?? {}
    return Object.entries(src).map(([code, value]) => ({
      name: nameOf(code),
      value: Number(value) || 0,
    }))
  }, [dash, codeMap])

  const profitRank = useMemo(() => {
    const src = dash?.profitRanks ?? {}
    return Object.entries(src).map(([code, profit]) => ({
      name: nameOf(code),
      profit: Number(profit) || 0,
    }))
  }, [dash, codeMap])

  const timesDonut = useMemo(() => {
    const src = dash?.tradeCounts ?? {}
    return Object.entries(src).map(([code, count]) => ({
      name: nameOf(code),
      // ⚠️ 后端值是字符串，必须转数字，否则图表计算出错
      value: Number(count) || 0,
    }))
  }, [dash, codeMap])

  const holdRank = useMemo(() => {
    const src = dash?.holdTimes ?? {}
    return Object.entries(src)
      .map(([code, days]) => ({ name: nameOf(code), value: Number(days) || 0 }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10)
  }, [dash, codeMap])

  // ===== 周期图表 option =====
  const periodOption = useMemo(() => {
    if (tab === 'trend') {
      const { days, sumProfits } = splitPeriod(dayStats)
      return buildProfitTrendOption(days, sumProfits, palette)
    }
    if (tab === 'day') {
      const { days, profits } = splitPeriod(dayStats)
      return buildProfitBarOption(days, profits, '每日收益', palette)
    }
    if (tab === 'month') {
      const { days, profits } = splitPeriod(monthStats)
      return buildProfitBarOption(days, profits, '每月收益', palette)
    }
    const { days, profits } = splitPeriod(yearStats)
    return buildProfitBarOption(days, profits, '每年收益', palette)
  }, [tab, dayStats, monthStats, yearStats, palette])

  if (isLoading && !dash) {
    return <PageLoading />
  }

  return (
    <div className="flex flex-col gap-4">
      {/* ===== 第一行：4 个统计卡片 ===== */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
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

        <ChartCard
          title="总次数"
          tip="总交易次数"
          total={dash?.tradeCount ?? 0}
        >
          <CardField label="本周次数:" value={dash?.weekTradeCount ?? 0} />
          <CardField label="本月次数:" value={dash?.monthTradeCount ?? 0} />
        </ChartCard>
      </div>

      {/* ===== 第二行：收益趋势 / 周期收益（4 个 Tab） ===== */}
      <Card className="overflow-hidden">
        {/* Tab 栏 */}
        <div className="flex gap-1 border-b border-border px-3 pt-2">
          {PERIOD_TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                'relative px-3 py-2 text-[13px] transition-colors',
                tab === t.key
                  ? 'font-medium text-accent'
                  : 'text-secondary hover:text-foreground',
              )}
            >
              {t.label}
              {tab === t.key && (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />
              )}
            </button>
          ))}
        </div>

        <div className="p-3">
          <EChart option={periodOption} height={340} />
        </div>
      </Card>

      {/* ===== 第三行：数据分布（4 图） ===== */}
      <Card title="数据分布">
        <div className="grid grid-cols-1 gap-x-8 gap-y-4 p-4 lg:grid-cols-2">
          <EChart option={buildFlowPieOption(flowPie, palette)} height={380} />
          <EChart option={buildProfitRankOption(profitRank, palette)} height={380} />
          <EChart option={buildTimesDonutOption(timesDonut, palette)} height={380} />
          <EChart option={buildHoldRankOption(holdRank, palette)} height={380} />
        </div>
      </Card>
    </div>
  )
}
