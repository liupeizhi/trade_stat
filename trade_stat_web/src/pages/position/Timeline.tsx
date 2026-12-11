import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs, { type Dayjs } from 'dayjs'
import { api, type ProfitDayStat } from '@/lib/api'
import { fmtMoney, profitColorClass, profitDotClass } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { DatePicker } from '@/components/DatePicker'
import { Card } from '@/components/ui'
import { TreemapChart } from '@/components/TreemapChart'
import { EChart } from '@/components/EChart'
import { useChartTheme } from '@/lib/colors'
import { buildHoldPieOption } from '@/lib/chartOptions'

/** 后端 profit/history 每条明细的字段（与 ProfitDayStat 同构，code/day 在此接口有值） */
type DayPosition = ProfitDayStat & { code: string }

/** 后端 profit/history 返回：{ 日期: [该日各持仓的明细, ...] } */
type DayPositionMap = Record<string, DayPosition[]>

export default function Timeline() {
  const codeMap = useCodeMap()
  const palette = useChartTheme()
  const [selected, setSelected] = useState<Dayjs>(dayjs())

  // 日历当前展示的月份（跟随左右切换）
  const [viewMonth, setViewMonth] = useState<Dayjs>(dayjs())

  /**
   * 按「可视网格」取数，而不是写死最近 3 个月。
   *
   * 日历网格会带上前后月份补位的几天，所以左右各多取一周，
   * 这样切到任何历史月份都能立刻显示当天的圆点。
   * （原来固定 subtract(3,'month')，导致只能看到最近 3 个月的数据）
   */
  const range = useMemo(() => {
    const start = viewMonth.startOf('month').startOf('week').subtract(7, 'day')
    const end = viewMonth.endOf('month').endOf('week').add(7, 'day')
    return { start: start.format('YYYY-MM-DD'), end: end.format('YYYY-MM-DD') }
  }, [viewMonth])

  const { data, isLoading } = useQuery({
    queryKey: ['position-day-range', range.start, range.end],
    queryFn: async () => {
      const res = await api.profitHistory(range.start, range.end)
      // 后端 profit/history 返回 { 日期: [该日各持仓明细, ...] }
      const map: DayPositionMap = {}
      Object.entries(res).forEach(([day, list]) => {
        if (list?.length) {
          map[day] = list.map((item) => ({ ...item, code: item.code ?? '' }))
        }
      })
      return map
    },
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })

  const dayMap = data ?? {}

  /**
   * 每日盈亏合计 —— 用于日历圆点配色。
   * 取该日所有持仓的 dayProfit 之和（当日变动），不是 profit（该股累计盈亏）。
   */
  const dayProfitMap = useMemo(() => {
    const out: Record<string, number> = {}
    Object.entries(dayMap).forEach(([day, list]) => {
      out[day] = list.reduce((sum, p) => sum + (p.dayProfit ?? 0), 0)
    })
    return out
  }, [dayMap])

  /** 当月有数据的交易日（升序） */
  const monthDaysWithData = useMemo(() => {
    const prefix = viewMonth.format('YYYY-MM')
    return Object.keys(dayMap)
      .filter((d) => d.startsWith(prefix) && dayMap[d]?.length)
      .sort()
  }, [dayMap, viewMonth])

  /**
   * 每个月自动定位到「该月最后一个有数据的交易日」。
   *
   * 只在"月份变化"时跳一次（用 ref 记住已处理过的月份），
   * 这样用户在同一个月里手动点空白天不会被强行拉走。
   */
  const autoPickedMonth = useRef('')
  useEffect(() => {
    const key = viewMonth.format('YYYY-MM')
    if (autoPickedMonth.current === key) return
    if (!monthDaysWithData.length) return
    autoPickedMonth.current = key
    setSelected(dayjs(monthDaysWithData[monthDaysWithData.length - 1]))
  }, [viewMonth, monthDaysWithData])

  const selectedPositions = useMemo(
    () => dayMap[selected.format('YYYY-MM-DD')] ?? [],
    [dayMap, selected],
  )

  const selectedDayProfit = useMemo(
    () => selectedPositions.reduce((sum, p) => sum + (p.dayProfit ?? 0), 0),
    [selectedPositions],
  )


  /** 当日持仓比例分布：按市值 */
  const holdPieData = useMemo(
    () =>
      selectedPositions.map((p) => ({
        name: lookupName(codeMap, p.code) || p.code,
        value: (p.vol ?? 0) * (p.price ?? 0),
      })),
    [selectedPositions, codeMap],
  )

  const holdPieOption = useMemo(
    () =>
      buildHoldPieOption(holdPieData, palette, {
        title: '当日持仓比例分布',
        subtext: '按持仓市值',
      }),
    [holdPieData, palette],
  )

  /** 当日盈亏比例分布：按当日盈亏 */
  const profitPieData = useMemo(
    () =>
      selectedPositions.map((p) => ({
        name: lookupName(codeMap, p.code) || p.code,
        value: p.dayProfit ?? 0,
      })),
    [selectedPositions, codeMap],
  )


  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">历史持仓</h1>

      <div className="flex flex-wrap gap-4">
        {/* 日历 */}
        <div className="relative">
          <DatePicker
            value={selected}
            onChange={(d) => {
              if (!d) return
              setSelected(d)
              // 点到网格里前后月份的日期时，把可视月份一并切过去
              if (!d.isSame(viewMonth, 'month')) setViewMonth(d.startOf('month'))
            }}
            onPanelChange={(m) => setViewMonth(m.startOf('month'))}
            hideWeekend
            dateRender={(d) => {
              const key = d.format('YYYY-MM-DD')
              if (!dayMap[key]?.length) return null
              const pnl = dayProfitMap[key] ?? 0
              // 红=盈利 / 绿=亏损 / 灰=持平（A 股语义：红涨绿跌）
              const tone = profitDotClass(pnl)
              return <span className={`block h-1.5 w-1.5 rounded-full ${tone}`} aria-hidden />
            }}
          />
          {isLoading && (
            <div className="absolute inset-0 flex items-center justify-center rounded-card bg-surface/60">
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            </div>
          )}

          {/* 圆点含义 */}
          <div className="mt-2 flex items-center justify-center gap-3 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-1.5 w-1.5 rounded-full bg-bull" />
              盈利
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-1.5 w-1.5 rounded-full bg-bear" />
              亏损
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-1.5 w-1.5 rounded-full bg-muted" />
              持平
            </span>
          </div>
        </div>

        {/* 当日明细 */}
        <Card className="min-w-[420px] flex-1 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-sm font-medium">{selected.format('YYYY-MM-DD')} 持仓明细</div>
            {selectedPositions.length > 0 && (
              <div className="text-[12px]">
                <span className="text-muted">当日盈亏 </span>
                <span className={`num font-medium ${profitColorClass(selectedDayProfit)}`}>
                  {fmtMoney(selectedDayProfit)}
                </span>
              </div>
            )}
          </div>

          {selectedPositions.length === 0 ? (
            <div className="flex h-40 items-center justify-center text-sm text-muted">
              该日无持仓记录
            </div>
          ) : (
            <>
              {/* 两个并排饼图：持仓比例 / 盈亏比例 */}
              <div className="mb-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
                <div className="rounded-input border border-border bg-base/40 p-2">
                  <EChart option={holdPieOption} height={260} />
                </div>
                <div className="rounded-input border border-border bg-base/40 p-2">
                  <TreemapChart
                    items={profitPieData.map((d) => ({ ...d, signed: d.value }))}
                    height={260}
                    title="当日盈亏分布"
                    subtext="面积按|盈亏|，红=盈利 绿=亏损"
                    colorBy="sign"
                  />
                </div>
              </div>

              <div className="max-h-[520px] overflow-y-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-border text-[12px] text-muted">
                  <th className="py-1.5 font-medium">股票</th>
                  <th className="py-1.5 text-right font-medium">数量</th>
                  <th className="py-1.5 text-right font-medium">成本</th>
                  <th className="py-1.5 text-right font-medium">现价</th>
                  <th className="py-1.5 text-right font-medium">市值</th>
                  <th className="py-1.5 text-right font-medium">当日盈亏</th>
                  <th className="py-1.5 text-right font-medium">累计盈亏</th>
                </tr>
              </thead>
              <tbody>
                {selectedPositions.map((p) => (
                  <tr key={p.code} className="border-b border-border/50 last:border-0">
                    <td className="py-2 text-[13px]">
                      <div>{lookupName(codeMap, p.code)}</div>
                      <div className="num text-[11px] text-muted">{p.code}</div>
                    </td>
                    <td className="num py-2 text-right text-[13px]">{p.vol}</td>
                    <td className="num py-2 text-right text-[13px]">{p.cost?.toFixed(2)}</td>
                    <td className="num py-2 text-right text-[13px]">{p.price?.toFixed(2)}</td>
                    <td className="num py-2 text-right text-[13px]">
                      {fmtMoney(p.vol * p.price)}
                    </td>
                    <td
                      className={`num py-2 text-right text-[13px] ${profitColorClass(p.dayProfit)}`}
                    >
                      {fmtMoney(p.dayProfit)}
                    </td>
                    <td
                      className={`num py-2 text-right text-[13px] ${profitColorClass(p.profit)}`}
                    >
                      {fmtMoney(p.profit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
