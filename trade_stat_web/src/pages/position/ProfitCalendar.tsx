import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs, { type Dayjs } from 'dayjs'
import { ChevronLeft, ChevronRight, Maximize2, Minimize2 } from 'lucide-react'
import { api, type ProfitDayStat } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoney, profitColorClass } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Card } from '@/components/ui'
import { EChart } from '@/components/EChart'
import { TreemapChart } from '@/components/TreemapChart'
import { useChartTheme } from '@/lib/colors'
import { buildHoldPieOption } from '@/lib/chartOptions'
import { cn } from '@/lib/cn'
import { Table, type Column } from '@/components/Table'
import type { TradeDetail } from '@/lib/api'

type Tab = 'day' | 'month' | 'year'

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'day', label: '日' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
]

const WEEKDAYS = ['一', '二', '三', '四', '五']

const dayRangeStart = (month: string) => `${month}-01`
const dayRangeEnd = (month: string) => dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD')

type DayPosition = ProfitDayStat & { code: string }

/**
 * 盈亏日历：日 / 月 / 年 三个粒度看盈亏。
 *
 * - 日：当月每天一格（红色盈利、绿色亏损），右侧/下方显示当天各持仓明细
 * - 月：当年 12 个月一格，点某月直接跳到该月的日视图
 * - 年：所有有数据的年份一格，点某年跳到该年的月视图
 *
 * 数据源：/profit/calendar（stock_position_day.day_profit 按周期汇总）
 */
export default function ProfitCalendarPage() {
  const codeMap = useCodeMap()
  const palette = useChartTheme()
  const today = dayjs()
  const [tab, setTab] = useState<Tab>('day')
  const [cursor, setCursor] = useState<Dayjs>(dayjs())
  const [selected, setSelected] = useState(dayjs().format('YYYY-MM-DD'))

  /** 最大化：null=并排 | 'table'=只看表格 | 'pie'=只看饼图（都在内容区内，不盖左侧菜单） */
  const [maximized, setMaximized] = useState<null | 'table' | 'pie'>(null)

  // 明细表 / 饼图 的宽度比例（可拖拽调整，记忆在 localStorage）
  const SPLIT_KEY = 'trade-stat:calendar-split'
  const DEFAULT_SPLIT = 62
  const [splitPct, setSplitPct] = useState<number>(() => {
    const saved = Number(localStorage.getItem(SPLIT_KEY))
    return Number.isFinite(saved) && saved >= 35 && saved <= 80 ? saved : DEFAULT_SPLIT
  })
  const splitRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_KEY, String(Math.round(splitPct)))
    } catch {
      // 存不了就算了，不影响使用
    }
  }, [splitPct])

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault()
    // 以分隔条的父容器为基准，日/月/年三处都能复用
    const box = (e.currentTarget as HTMLElement).parentElement
    if (!box) return
    const rect = box.getBoundingClientRect()
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100
      setSplitPct(Math.min(80, Math.max(35, Math.round(pct * 10) / 10)))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const monthKey = cursor.format('YYYY-MM')
  const yearKey = cursor.format('YYYY')

  // 年视图（也用来给年份下拉提供可选项）
  const yearQuery = useQuery({
    queryKey: QK.profitCalendar('year', 'all'),
    queryFn: () => api.profitCalendar('year', '2000-01-01', today.format('YYYY-MM-DD')),
    staleTime: 5 * 60_000,
  })
  const yearData = yearQuery.data ?? {}

  const dayQuery = useQuery({
    queryKey: QK.profitCalendar('day', monthKey),
    queryFn: () =>
      api.profitCalendar('day', cursor.startOf('month').format('YYYY-MM-DD'), cursor.endOf('month').format('YYYY-MM-DD')),
    enabled: tab === 'day',
    staleTime: 60_000,
  })
  const dayData = dayQuery.data ?? {}

  // 当月交易日：用来把周末/法定节假日标成「休市」并且不显示盈亏
  const tradeDaysQuery = useQuery({
    queryKey: QK.tradeDays(dayRangeStart(monthKey), dayRangeEnd(monthKey)),
    queryFn: () => api.tradeDays(dayRangeStart(monthKey), dayRangeEnd(monthKey)),
    enabled: tab === 'day',
    staleTime: 10 * 60_000,
  })
  const tradeDaySet = useMemo(() => new Set(tradeDaysQuery.data ?? []), [tradeDaysQuery.data])

  const monthQuery = useQuery({
    queryKey: QK.profitCalendar('month', yearKey),
    queryFn: () => api.profitCalendar('month', `${yearKey}-01-01`, `${yearKey}-12-31`),
    enabled: tab === 'month',
    staleTime: 60_000,
  })
  const monthData = monthQuery.data ?? {}

  // 选中日的持仓明细
  const detailQuery = useQuery({
    queryKey: ['calendar-day-detail', selected],
    queryFn: () => api.profitHistory(selected, selected),
    enabled: tab === 'day',
    staleTime: 60_000,
  })
  const detailRows = (detailQuery.data?.[selected] ?? []) as DayPosition[]

  // 当天持仓市值占比（饼图）；已清仓（0 股）的没有市值，自动被过滤
  const holdPieData = useMemo(
    () =>
      detailRows.map((p) => ({
        name: lookupName(codeMap, p.code) || p.code,
        value: (p.vol ?? 0) * (p.price ?? 0),
      })),
    [detailRows, codeMap],
  )
  // 当日盈亏热力图数据：面积按 |当日盈亏| 比例，红=盈利 绿=亏损
  const heatItems = useMemo(
    () =>
      detailRows.map((p) => ({
        name: lookupName(codeMap, p.code) || p.code,
        value: p.dayProfit ?? 0,
        signed: p.dayProfit ?? 0,
      })),
    [detailRows, codeMap],
  )
  // ===== 当天操作记录（分页，默认 20 条/页）=====
  const [tradePage, setTradePage] = useState(1)
  const [tradePageSize, setTradePageSize] = useState(20)
  useEffect(() => {
    setTradePage(1)
  }, [selected])

  const tradeParams = useMemo(
    () => ({
      results: tradePageSize,
      page: tradePage,
      pageSize: tradePageSize,
      pageNo: tradePage,
      startTime: `${selected} 00:00:00`,
      endTime: `${selected} 23:59:59`,
      field: 'tradeTime',
      order: 'asc',
    }),
    [tradePage, tradePageSize, selected],
  )

  const dayTradesQuery = useQuery({
    queryKey: QK.tradeDetails(tradeParams),
    queryFn: () => api.tradeDetails(tradeParams),
    enabled: tab === 'day' && !!selected,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })

  const tradeColumns: Column<TradeDetail>[] = useMemo(
    () => [
      {
        key: 'tradeTime',
        title: '时间',
        width: 150,
        render: (r) => <span className="num whitespace-nowrap">{r.tradeTime}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'name',
        title: '股票',
        width: 150,
        render: (r) => (
          <span className="whitespace-nowrap">
            {lookupName(codeMap, r.code)}
            <span className="num ml-1.5 text-[11px] text-muted">{r.code}</span>
          </span>
        ),
        rowKey: (r) => r.id,
      },
      {
        key: 'opt',
        title: '方向',
        width: 70,
        render: (r) => <span className={r.opt ? 'text-bull' : 'text-bear'}>{r.opt ? '买入' : '卖出'}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'price',
        title: '价格',
        width: 90,
        numeric: true,
        render: (r) => <span className="num">{r.price.toFixed(2)}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'vol',
        title: '数量',
        width: 90,
        numeric: true,
        render: (r) => <span className="num">{r.vol}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'amount',
        title: '成交额',
        width: 120,
        numeric: true,
        render: (r) => <span className="num">{fmtMoney(r.price * r.vol)}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'fee',
        title: '佣金',
        width: 90,
        numeric: true,
        render: (r) => <span className="num text-secondary">{r.commission?.toFixed(2) ?? '—'}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'tax',
        title: '印花税',
        width: 90,
        numeric: true,
        render: (r) => <span className="num text-secondary">{r.tax?.toFixed(2) ?? '—'}</span>,
        rowKey: (r) => r.id,
      },
    ],
    [codeMap],
  )

  const dayPieWide = maximized === 'table' || (!maximized && splitPct >= 55)
  const holdPieOption = useMemo(
    () => buildHoldPieOption(holdPieData, palette, { title: '当日持仓市值占比', subtext: '按持仓市值', wide: dayPieWide }),
    [holdPieData, palette, dayPieWide],
  )

  // 年份下拉：数据里出现过的年份 + 今年，升序
  const yearOptions = useMemo(() => {
    const set = new Set<string>(Object.keys(yearData))
    set.add(today.format('YYYY'))
    set.add(cursor.format('YYYY'))
    return [...set].sort()
  }, [yearData, cursor, today])

  // 翻月份/首次加载后，自动选中当月最后一个有数据的日子
  useEffect(() => {
    if (tab !== 'day' || dayQuery.isLoading) return
    const days = Object.keys(dayData).filter((d) => d.startsWith(monthKey))
    if (!days.length) return
    if (!selected.startsWith(monthKey) || dayData[selected] == null) {
      const meaningful = days.filter((d) => (dayData[d] ?? 0) !== 0)
      const list = meaningful.length ? meaningful : days
      setSelected(list[list.length - 1])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, monthKey, dayQuery.isLoading, dayData])

  // ===== 日视图：网格（只排周一~周五，周末不显示）=====
  const dayCells = useMemo(() => {
    const first = cursor.startOf('month')
    const total = cursor.daysInMonth()
    const cells: Array<Dayjs | null> = []
    for (let d = 1; d <= total; d++) {
      const day = first.date(d)
      const wd = day.day() // 0=周日 6=周六
      if (wd === 0 || wd === 6) continue
      if (cells.length === 0) {
        // 月初是周几就先空几格（周一=0）
        const offset = (day.day() + 6) % 7
        for (let i = 0; i < offset; i++) cells.push(null)
      }
      cells.push(day)
    }
    while (cells.length % 5 !== 0) cells.push(null)
    return cells
  }, [cursor])

  const dayStats = useMemo(() => {
    const values = Object.entries(dayData).filter(([d]) => d.startsWith(monthKey))
    const total = values.reduce((s, [, v]) => s + v, 0)
    const profitDays = values.filter(([, v]) => v > 0).length
    const lossDays = values.filter(([, v]) => v < 0).length
    return { total, profitDays, lossDays, tradeDays: profitDays + lossDays }
  }, [dayData, monthKey])

  const monthStats = useMemo(() => {
    const values = Object.entries(monthData).filter(([k]) => k.startsWith(yearKey))
    const total = values.reduce((s, [, v]) => s + v, 0)
    const profitMonths = values.filter(([, v]) => v > 0).length
    const lossMonths = values.filter(([, v]) => v < 0).length
    return { total, profitMonths, lossMonths, months: values.length }
  }, [monthData, yearKey])

  const yearStats = useMemo(() => {
    const values = Object.entries(yearData)
    const total = values.reduce((s, [, v]) => s + v, 0)
    const profitYears = values.filter(([, v]) => v > 0).length
    const lossYears = values.filter(([, v]) => v < 0).length
    const years = values.map(([k]) => k).sort()
    return { total, profitYears, lossYears, years }
  }, [yearData])

  // 月/年视图：所查看周期内按股票汇总的盈亏（用于下方明细 + 热力图）
  const periodRange = useMemo(() => {
    if (tab === 'month') {
      return { start: cursor.startOf('month').format('YYYY-MM-DD'), end: cursor.endOf('month').format('YYYY-MM-DD') }
    }
    if (tab === 'year') {
      return { start: cursor.startOf('year').format('YYYY-MM-DD'), end: cursor.endOf('year').format('YYYY-MM-DD') }
    }
    return null
  }, [tab, cursor])

  const periodQuery = useQuery({
    queryKey: ['calendar-period', tab, periodRange?.start ?? '', periodRange?.end ?? ''],
    queryFn: () => api.profitHistory(periodRange!.start, periodRange!.end),
    enabled: !!periodRange,
    staleTime: 60_000,
  })

  const periodRows = useMemo(() => {
    if (!periodRange) return []
    const map = new Map<string, number>()
    Object.values(periodQuery.data ?? {}).forEach((list) => {
      list.forEach((r) => {
        if (!r.code) return
        map.set(r.code, (map.get(r.code) ?? 0) + (r.dayProfit ?? 0))
      })
    })
    return [...map.entries()]
      .map(([code, value]) => ({ code, name: lookupName(codeMap, code) || code, value }))
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  }, [periodQuery.data, periodRange, codeMap])
  const periodTotalAbs = periodRows.reduce((sum, r) => sum + Math.abs(r.value), 0) || 1

  useEffect(() => {
    if (tab !== 'day') setMaximized(null)
  }, [tab])

  const step = (n: number) => {
    setCursor((c) => (tab === 'month' ? c.add(n, 'year') : c.add(n, 'month')))
  }

  /** 回到当前：日→今天、月→本月、年→今年（都停留在当前 tab） */
  const goCurrent = () => {
    setCursor(dayjs())
    if (tab === 'day') setSelected(today.format('YYYY-MM-DD'))
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 标题 + 粒度切换 */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-lg font-semibold">盈亏日历</h1>
        <div className="flex items-center rounded-btn border border-border p-0.5">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                'rounded-[5px] px-3 py-1 text-[12.5px] transition-colors',
                tab === t.key ? 'bg-accent/15 text-accent' : 'text-secondary hover:bg-elevated hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 汇总 + 日期切换 */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-x-10 gap-y-3">
            <Stat
              label={
                tab === 'year'
                  ? `${cursor.format('YYYY')}年盈亏`
                  : `${cursor.format('YYYY年M月')}盈亏`
              }
              value={
                tab === 'day'
                  ? dayStats.total
                  : tab === 'month'
                    ? (monthData[cursor.format('YYYY-MM')] ?? 0)
                    : (yearData[cursor.format('YYYY')] ?? 0)
              }
              big
            />
            {tab === 'day' && (
              <>
                <Stat label="盈利 / 亏损" value={`${dayStats.profitDays} / ${dayStats.lossDays} 天`} />
                <Stat label="有数据交易日" value={`${dayStats.tradeDays} 天`} />
              </>
            )}
            {tab === 'month' && (
              <>
                <Stat label={`${yearKey}年合计`} value={monthStats.total} />
                <Stat label="盈利 / 亏损" value={`${monthStats.profitMonths} / ${monthStats.lossMonths} 月`} />
                <Stat label="有数据月份" value={`${monthStats.months} 月`} />
              </>
            )}
            {tab === 'year' && (
              <>
                <Stat label="整体总盈亏" value={yearStats.total} />
                <Stat label="盈利 / 亏损" value={`${yearStats.profitYears} / ${yearStats.lossYears} 年`} />
                <Stat label="有数据年份" value={`${yearStats.years.length} 年`} />
              </>
            )}
          </div>

          {/* 日期导航 */}
          <div className="flex items-center gap-2">
            {tab !== 'year' && (
              <>
                <button
                  onClick={() => step(-1)}
                  className="rounded-btn border border-border p-1 text-secondary transition-colors hover:bg-elevated hover:text-foreground"
                  aria-label="上一期"
                >
                  <ChevronLeft size={15} />
                </button>
                <select
                  value={cursor.format('YYYY')}
                  onChange={(e) => setCursor(dayjs(`${e.target.value}-01-01`))}
                  className="rounded-btn border border-border bg-surface px-2 py-1 text-[12.5px] text-foreground"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y} 年
                    </option>
                  ))}
                </select>
                {tab === 'day' && (
                  <select
                    value={cursor.format('M')}
                    onChange={(e) => setCursor(dayjs(`${cursor.format('YYYY')}-${e.target.value.padStart(2, '0')}-01`))}
                    className="rounded-btn border border-border bg-surface px-2 py-1 text-[12.5px] text-foreground"
                  >
                    {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((m) => (
                      <option key={m} value={m}>
                        {m} 月
                      </option>
                    ))}
                  </select>
                )}
                <button
                  onClick={() => step(1)}
                  className="rounded-btn border border-border p-1 text-secondary transition-colors hover:bg-elevated hover:text-foreground"
                  aria-label="下一期"
                >
                  <ChevronRight size={15} />
                </button>
              </>
            )}
            <button
              onClick={goCurrent}
              className="rounded-btn border border-border px-2.5 py-1 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
            >
              {tab === 'day' ? '今天' : tab === 'month' ? '本月' : '今年'}
            </button>
          </div>
        </div>
      </Card>

      {/* ===== 日视图：月历 ===== */}
      {tab === 'day' && (
        <>
          {!maximized && <Card className="p-3">
            <div className="mb-1 grid grid-cols-5 gap-1">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1 text-center text-[11.5px] text-muted">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-5 gap-1">
              {dayCells.map((d, i) => {
                if (!d) return <div key={`empty-${i}`} className="min-h-[78px]" />
                const key = d.format('YYYY-MM-DD')
                const isTrading = tradeDaySet.has(key)
                const value = dayData[key]
                const has = isTrading && value != null
                const isSelected = key === selected
                const isToday = d.isSame(today, 'day')
                if (!isTrading) {
                  // 未来日期：还没到，不算「休市」
                  if (d.isAfter(today, 'day')) {
                    return (
                      <div
                        key={key}
                        className="flex min-h-[78px] flex-col items-start gap-1 rounded-input border border-border/30 p-2 text-left"
                      >
                        <span className="num text-[12px] text-muted/40">{d.date()}</span>
                        <span className="mt-auto text-[11px] text-muted/30">—</span>
                      </div>
                    )
                  }
                  // 法定节假日 / 休市：只标日期，不显示盈亏
                  return (
                    <div
                      key={key}
                      className="flex min-h-[78px] flex-col items-start gap-1 rounded-input border border-dashed border-border/60 p-2 text-left"
                    >
                      <span className="num text-[12px] text-muted/70">{d.date()}</span>
                      <span className="mt-auto rounded bg-elevated px-1.5 py-0.5 text-[11px] text-muted">休市</span>
                    </div>
                  )
                }
                return (
                  <button
                    key={key}
                    onClick={() => setSelected(key)}
                    className={cn(
                      'flex min-h-[78px] flex-col items-start gap-1 rounded-input border p-2 text-left transition-colors',
                      has
                        ? value > 0
                          ? 'border-bull/25 bg-bull/10 hover:bg-bull/15'
                          : value < 0
                            ? 'border-bear/25 bg-bear/10 hover:bg-bear/15'
                            : 'border-border bg-elevated/40 hover:bg-elevated/70'
                        : 'border-border/50 hover:bg-elevated/40',
                      isSelected && 'ring-2 ring-accent/70',
                    )}
                  >
                    <span
                      className={cn(
                        'num text-[12px]',
                        isToday ? 'rounded bg-accent px-1 font-semibold text-white' : 'text-secondary',
                      )}
                    >
                      {d.date()}
                    </span>
                    {has ? (
                      <span className={cn('num mt-auto text-[13px] font-medium', profitColorClass(value))}>
                        {fmtMoney(value)}
                      </span>
                    ) : (
                      <span className="mt-auto text-[11px] text-muted/50">—</span>
                    )}
                  </button>
                )
              })}
            </div>
          </Card>}

          {/* 当天明细 */}
          <Card className={cn('p-4', maximized && 'min-h-[calc(100vh-260px)]')}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium">{selected} 持仓盈亏</div>
              <div className="flex items-center gap-3">
                <div className="text-[12px]">
                  <span className="text-muted">当日盈亏 </span>
                  <span className={cn('num font-medium', profitColorClass(dayData[selected]))}>
                    {fmtMoney(dayData[selected] ?? 0)}
                  </span>
                </div>
                {/* 最大化：只把这块面板铺满内容区，不盖左侧菜单 */}
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setMaximized((m) => (m === 'table' ? null : 'table'))}
                    title={maximized === 'table' ? '还原饼图' : '饼图最大化'}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-btn border px-1.5 py-0.5 text-[11.5px] transition-colors',
                      maximized === 'table'
                        ? 'border-accent/40 bg-accent/10 text-accent'
                        : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    {maximized === 'table' ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                    饼图
                  </button>
                  <button
                    onClick={() => setMaximized((m) => (m === 'pie' ? null : 'pie'))}
                    title={maximized === 'pie' ? '还原热力图' : '热力图最大化'}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-btn border px-1.5 py-0.5 text-[11.5px] transition-colors',
                      maximized === 'pie'
                        ? 'border-accent/40 bg-accent/10 text-accent'
                        : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    {maximized === 'pie' ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                    热力
                  </button>
                </div>
              </div>
            </div>
            {detailQuery.isFetching && detailRows.length === 0 ? (
              <div className="flex h-24 items-center justify-center text-sm text-muted">加载中…</div>
            ) : detailRows.length === 0 ? (
              <div className="flex h-24 items-center justify-center text-sm text-muted">该日无持仓记录</div>
            ) : (
              <div
                ref={splitRef}
                className={cn(
                  'flex flex-col gap-4',
                  !maximized && 'xl:grid xl:items-start xl:gap-0',
                )}
                style={maximized ? undefined : { gridTemplateColumns: `${splitPct}% 8px minmax(0, 1fr)` }}
              >
                {maximized !== 'pie' && (
                  <div
                    className={cn(
                      'min-w-0 rounded-input border border-border bg-base/40 p-2',
                      !maximized && 'xl:pr-3',
                    )}
                  >
                    <EChart
                      option={holdPieOption}
                      height={maximized === 'table' ? 'calc(100vh - 320px)' : 420}
                    />
                  </div>
                )}

                {/* 拖拽分隔条：调表格/饼图宽度（双击恢复默认） */}
                {!maximized && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    title="拖拽调整宽度（双击恢复默认）"
                    onMouseDown={startDrag}
                    onDoubleClick={() => setSplitPct(DEFAULT_SPLIT)}
                    className="group hidden cursor-col-resize select-none items-center justify-center xl:flex"
                  >
                    <div className="h-full min-h-[260px] w-[3px] rounded-full bg-border transition-colors group-hover:bg-accent/60" />
                  </div>
                )}

                {/* 当日盈亏热力图 */}
                {maximized !== 'table' && (
                  <div
                    className={cn(
                      'min-w-0 rounded-input border border-border bg-base/40 p-2',
                      !maximized && 'xl:pl-3',
                    )}
                  >
                    <TreemapChart
                      items={heatItems}
                      height={maximized === 'pie' ? 'calc(100vh - 320px)' : 420}
                    />
                  </div>
                )}
              </div>
            )}
          </Card>


          {/* 持仓明细（从历史持仓页迁移过来） */}
          <Card className="p-4" title={`${selected} 持仓明细`}>
            <div className="mt-1 max-h-[420px] overflow-y-auto">
              {detailRows.length === 0 ? (
                <div className="flex h-24 items-center justify-center text-sm text-muted">该日无持仓记录</div>
              ) : (
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-surface">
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
                    {detailRows.map((p) => (
                      <tr key={p.code} className="border-b border-border/50 last:border-0">
                        <td className="py-2 text-[13px]">
                          <div>{lookupName(codeMap, p.code)}</div>
                          <div className="num text-[11px] text-muted">{p.code}</div>
                        </td>
                        <td className="num py-2 text-right text-[13px]">{p.vol}</td>
                        <td className="num py-2 text-right text-[13px]">{p.cost?.toFixed(2)}</td>
                        <td className="num py-2 text-right text-[13px]">{p.price?.toFixed(2)}</td>
                        <td className="num py-2 text-right text-[13px]">{fmtMoney((p.vol ?? 0) * (p.price ?? 0))}</td>
                        <td className={cn('num py-2 text-right text-[13px]', profitColorClass(p.dayProfit))}>
                          {fmtMoney(p.dayProfit)}
                        </td>
                        <td className={cn('num py-2 text-right text-[13px]', profitColorClass(p.profit))}>
                          {fmtMoney(p.profit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </Card>

          {/* 操作记录 */}
          <Card className="p-4" title={`${selected} 操作记录`}>
            <div className="mt-2">
              <Table
                dense
                columns={tradeColumns}
                data={dayTradesQuery.data?.data ?? []}
                empty="该日没有操作记录"
                page={tradePage}
                pageSize={tradePageSize}
                pageSizeOptions={[10, 20, 50]}
                total={Number(dayTradesQuery.data?.total ?? 0)}
                onPageChange={setTradePage}
                onPageSizeChange={(size) => {
                  setTradePageSize(size)
                  setTradePage(1)
                }}
              />
            </div>
          </Card>
        </>
      )}

      {/* ===== 月视图：12 个月 ===== */}
      {tab === 'month' && (
        <Card className="p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 12 }, (_, i) => {
              const m = String(i + 1).padStart(2, '0')
              const key = `${yearKey}-${m}`
              const value = monthData[key]
              const has = value != null
              return (
                <button
                  key={key}
                  onClick={() => setCursor(dayjs(`${key}-01`))}
                  className={cn(
                    'flex min-h-[104px] flex-col rounded-input border p-3 text-left transition-colors',
                    has
                      ? value > 0
                        ? 'border-bull/25 bg-bull/10 hover:bg-bull/15'
                        : value < 0
                          ? 'border-bear/25 bg-bear/10 hover:bg-bear/15'
                          : 'border-border bg-elevated/40 hover:bg-elevated/70'
                      : 'border-border/50 hover:bg-elevated/40',
                    cursor.format('YYYY-MM') === key && 'ring-2 ring-accent/70',
                  )}
                >
                  <span className="text-[13px] text-secondary">{i + 1} 月</span>
                  <span className={cn('num mt-auto text-[16px] font-semibold', profitColorClass(value))}>
                    {has ? fmtMoney(value) : '—'}
                  </span>
                  {has && (
                    <span className={cn('text-[11px]', value === 0 ? 'text-muted' : profitColorClass(value))}>
                      {value > 0 ? '盈利' : value < 0 ? '亏损' : '持平'}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </Card>
      )}

      {/* ===== 年视图：所有年份 ===== */}
      {tab === 'year' && (
        <Card className="p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {yearStats.years
              .slice()
              .reverse()
              .map((y) => {
                const value = yearData[y]
                return (
                  <button
                    key={y}
                    onClick={() => setCursor(dayjs(`${y}-01-01`))}
                    className={cn(
                      'flex min-h-[104px] flex-col rounded-input border p-3 text-left transition-colors',
                      value > 0
                        ? 'border-bull/25 bg-bull/10 hover:bg-bull/15'
                        : value < 0
                          ? 'border-bear/25 bg-bear/10 hover:bg-bear/15'
                          : 'border-border bg-elevated/40 hover:bg-elevated/70',
                      cursor.format('YYYY') === y && 'ring-2 ring-accent/70',
                    )}



                  >
                    <span className="num text-[13px] text-secondary">{y} 年</span>
                    <span className={cn('num mt-auto text-[16px] font-semibold', profitColorClass(value))}>
                      {fmtMoney(value)}
                    </span>
                    <span className={cn('text-[11px]', value === 0 ? 'text-muted' : profitColorClass(value))}>
                      {value > 0 ? '盈利' : value < 0 ? '亏损' : '持平'}
                    </span>
                  </button>
                )
              })}
          </div>
        </Card>
      )}

      {/* ===== 月/年明细：所选周期内每只股票的盈亏 + 热力图 ===== */}
      {tab !== 'day' && (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-medium">
              {tab === 'month' ? cursor.format('YYYY年M月') : cursor.format('YYYY年')} 盈亏明细
            </div>
            <button
              onClick={() => setTab(tab === 'month' ? 'day' : 'month')}
              className="rounded-btn border border-border px-2 py-1 text-[12px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
            >
              看{tab === 'month' ? '日' : '月'}视图
            </button>
          </div>
          {periodQuery.isFetching && periodRows.length === 0 ? (
            <div className="flex h-24 items-center justify-center text-sm text-muted">加载中…</div>
          ) : periodRows.length === 0 ? (
            <div className="flex h-24 items-center justify-center text-sm text-muted">
              该{tab === 'month' ? '月' : '年'}没有持仓记录
            </div>
          ) : (
            <div
              className="flex flex-col gap-4 xl:grid xl:items-start xl:gap-0"
              style={{ gridTemplateColumns: `${splitPct}% 8px minmax(0, 1fr)` }}
            >
              <div className="min-h-0 overflow-y-auto xl:max-h-[420px] xl:pr-3">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-border text-[12px] text-muted">
                      <th className="py-1.5 font-medium">股票</th>
                      <th className="py-1.5 text-right font-medium">盈亏</th>
                      <th className="py-1.5 text-right font-medium">占比</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periodRows.map((r) => (
                      <tr key={r.code} className="border-b border-border/50 last:border-0">
                        <td className="py-2 text-[13px]">
                          <div>{r.name}</div>
                          <div className="num text-[11px] text-muted">{r.code}</div>
                        </td>
                        <td className={cn('num py-2 text-right text-[13px]', profitColorClass(r.value))}>
                          {fmtMoney(r.value)}
                        </td>
                        <td className="num py-2 text-right text-[13px] text-secondary">
                          {((Math.abs(r.value) / periodTotalAbs) * 100).toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

                {/* 拖拽分隔条：调表格/热力图宽度（双击恢复默认） */}
                <div
                  role="separator"
                  aria-orientation="vertical"
                  title="拖拽调整宽度（双击恢复默认）"
                  onMouseDown={startDrag}
                  onDoubleClick={() => setSplitPct(DEFAULT_SPLIT)}
                  className="group hidden cursor-col-resize select-none items-center justify-center xl:flex"
                >
                  <div className="h-full min-h-[260px] w-[3px] rounded-full bg-border transition-colors group-hover:bg-accent/60" />
                </div>

                <div className="min-w-0 rounded-input border border-border bg-base/40 p-2 xl:pl-3">
                  <TreemapChart
                    items={periodRows.map((r) => ({ name: r.name, value: r.value, signed: r.value }))}
                    height={420}
                  />
                </div>
              </div>
          )}
        </Card>
      )}
    </div>
  )
}

function Stat({ label, value, big = false }: { label: string; value: React.ReactNode; big?: boolean }) {
  const isNumber = typeof value === 'number'
  return (
    <div>
      <div className="mb-1 text-[12px] text-muted">{label}</div>
      <div className={cn('num font-semibold', big ? 'text-[20px]' : 'text-[14px]', isNumber && profitColorClass(value as number))}>
        {isNumber ? fmtMoney(value as number) : value}
      </div>
    </div>
  )
}
