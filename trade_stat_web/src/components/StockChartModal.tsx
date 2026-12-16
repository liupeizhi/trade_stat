import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Sparkles, Star, X } from 'lucide-react'
import type { EChartsOption } from 'echarts'
import { api, type IntradayQuote, type StockQuotation, type TradeDetail } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { useChartTheme, type ChartPalette } from '@/lib/colors'
import { aggregateBars, type KUnit } from '@/lib/kline'
import { SESSION_LABELS, SESSION_TIMES } from '@/lib/chartOptions'
import { loadAlerts } from '@/lib/alerts'
import { cn } from '@/lib/cn'
import { Modal } from '@/components/Modal'
import { EChart } from '@/components/EChart'
import { KLineChart } from '@/components/KLineChart'
import { PageLoading } from '@/components/PageLoading'
import { toast } from '@/components/Toast'

type ViewMode = 'intraday' | 'days5' | 'day' | 'week' | 'month'

const TABS: Array<{ key: ViewMode; label: string }> = [
  { key: 'intraday', label: '分时' },
  { key: 'days5', label: '5日' },
  { key: 'day', label: '日K' },
  { key: 'week', label: '周K' },
  { key: 'month', label: '月K' },
]

const MA_LIST = [5, 10, 20] as const

/** 提醒价位（止损/止盈），用于在分时、5日图上画虚线 */
interface AlertLevels {
  stopLoss: number | null
  takeProfit: number | null
}

export interface StockChartModalProps {
  code: string
  name?: string
  onClose: () => void
}

/**
 * 个股行情弹窗：默认当日分时，可切 日/周/月 K。
 *
 * - 分时：价格线 + 均价线 + 昨收基准线，下方成交量
 * - 5日：最近 5 个交易日的分钟线连续展示，每天固定占满一个完整交易时段
 * - 日/周/月 K：蜡烛图 + 可选 MA5/MA10/MA20，下方成交量
 * - 周/月 K 由日 K 在前端聚合（开=首日开，收=末日收，高/低取极值，量额求和）
 */
export function StockChartModal({ code, name, onClose }: StockChartModalProps) {
  const qc = useQueryClient()
  const [mode, setMode] = useState<ViewMode>('intraday')
  const [watchBusy, setWatchBusy] = useState(false)
  /** 分时：null = 最新（实时），否则查看某个归档交易日 */
  const [archiveDay, setArchiveDay] = useState<string | null>(null)
  const [ma, setMa] = useState<Record<number, boolean>>({ 5: true, 10: true, 20: true })
  const palette = useChartTheme()

  // 这只股票已配置的止损/止盈价（localStorage，和「设置提醒」同一份数据）
  const levels: AlertLevels = useMemo(() => {
    const rule = loadAlerts()[code]
    return {
      stopLoss: rule?.stopLoss && rule.stopLoss > 0 ? rule.stopLoss : null,
      takeProfit: rule?.takeProfit && rule.takeProfit > 0 ? rule.takeProfit : null,
    }
  }, [code])

  const watchQuery = useQuery({
    queryKey: ['watch-status', code],
    queryFn: () => api.watchStatus(code),
    staleTime: 30_000,
  })
  const watched = !!watchQuery.data
  const toggleWatch = async () => {
    setWatchBusy(true)
    try {
      if (watched) {
        await api.removeWatch(code)
        toast('已移出自选', 'success')
      } else {
        await api.addWatch(code, name)
        toast('已加入自选', 'success')
      }
      qc.invalidateQueries({ queryKey: ['watch-status', code] })
      qc.invalidateQueries({ queryKey: ['watchlist'] })
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作失败', 'error')
    } finally {
      setWatchBusy(false)
    }
  }

  const isIntraday = mode === 'intraday'
  const isDays5 = mode === 'days5'
  const isK = mode === 'day' || mode === 'week' || mode === 'month'

  // 分时：盘中每 20 秒刷新一次
  const intradayQuery = useQuery({
    queryKey: QK.intradayQuote(code),
    queryFn: () => api.intradayQuote(code),
    enabled: isIntraday && !archiveDay,
    refetchInterval: isIntraday && !archiveDay ? 20_000 : false,
    staleTime: 10_000,
  })

  // 已归档的分时交易日（从部署日起逐日累积）
  const archiveDaysQuery = useQuery({
    queryKey: ['intraday-archive-days', code],
    queryFn: () => api.intradayArchiveDays(code),
    enabled: isIntraday,
    staleTime: 60_000,
  })

  const archiveQuery = useQuery({
    queryKey: ['intraday-archive', code, archiveDay],
    queryFn: () => api.intradayArchive(code, archiveDay!),
    enabled: isIntraday && !!archiveDay,
    staleTime: Infinity,
  })

  const intradayData: IntradayQuote | undefined = archiveDay ? archiveQuery.data : intradayQuery.data

  // 5 日连续走势：最近 5 个交易日的分钟线
  const days5Query = useQuery({
    queryKey: QK.intradayDays(code, 5),
    queryFn: () => api.intradayDays(code, 5),
    enabled: isDays5,
    refetchInterval: isDays5 ? 20_000 : false,
    staleTime: 10_000,
  })

  // 买卖点：只标在分时 / 5日 图上，取当前窗口内的成交
  const tradeWindow = useMemo(() => {
    if (isIntraday) {
      const d = intradayData?.day
      return d ? { start: d, end: d } : null
    }
    if (isDays5) {
      const days = days5Query.data
      if (!days?.length) return null
      return { start: days[0].day, end: days[days.length - 1].day }
    }
    return null
  }, [isIntraday, isDays5, intradayData, days5Query.data])

  const tradeParams = useMemo(
    () =>
      tradeWindow
        ? {
            results: 200,
            page: 1,
            pageSize: 200,
            pageNo: 1,
            code,
            startTime: `${tradeWindow.start} 00:00:00`,
            endTime: `${tradeWindow.end} 23:59:59`,
            field: 'tradeTime',
            order: 'asc',
          }
        : null,
    [tradeWindow, code],
  )

  const { data: tradePage } = useQuery({
    queryKey: QK.tradeDetails(tradeParams ?? { results: 0, page: 1, pageSize: 0, pageNo: 1 }),
    queryFn: () => api.tradeDetails(tradeParams!),
    enabled: !!tradeParams,
    staleTime: 30_000,
  })

  const trades = useMemo<TradeDetail[]>(() => tradePage?.data ?? [], [tradePage])

  // 日 K 区间：周/月 K 需要更长的历史来聚合
  const range = useMemo(() => {
    const end = dayjs().format('YYYY-MM-DD')
    if (mode === 'week') return { start: dayjs().subtract(3, 'year').format('YYYY-MM-DD'), end }
    if (mode === 'month') return { start: dayjs().subtract(6, 'year').format('YYYY-MM-DD'), end }
    return { start: dayjs().subtract(1, 'year').format('YYYY-MM-DD'), end }
  }, [mode])

  const klineQuery = useQuery({
    queryKey: QK.kline(code, range.start, range.end),
    queryFn: () => api.kline(code, range.start, range.end),
    enabled: isK,
    staleTime: 5 * 60_000,
  })

  const bars: StockQuotation[] = useMemo(() => {
    const rows = klineQuery.data ?? []
    if (mode === 'day' || !isK) return rows
    return aggregateBars(rows, mode as KUnit)
  }, [klineQuery.data, mode, isK])

  const maPeriods = useMemo(() => MA_LIST.filter((n) => ma[n]), [ma])

  const intradayOption = useMemo(
    () => (intradayData ? buildIntradayOption(intradayData, palette, 520, trades) : null),
    [intradayData, palette, trades],
  )

  const days5Option = useMemo(
    () =>
      days5Query.data?.length
        ? buildFiveDayOption(days5Query.data, palette, 520, trades)
        : null,
    [days5Query.data, palette, trades],
  )

  // 标题右侧的「现价 / 涨跌幅」
  const quote = useMemo(() => {
    if (isIntraday) {
      const d = intradayData
      if (!d || !d.prices.length) return null
      const price = d.prices[d.prices.length - 1]
      return { price, preClose: d.preClose, day: d.day }
    }
    if (isDays5) {
      const days = days5Query.data ?? []
      const last = days[days.length - 1]
      if (!last || !last.prices.length) return null
      return { price: last.prices[last.prices.length - 1], preClose: last.preClose, day: last.day }
    }
    // K 线的涨跌幅统一按「最新日K的收盘 vs 前一交易日收盘」算，
    // 不能用聚合后的周/月 K（它的 lastClose 是区间第一天的，会把涨跌幅算错）
    const rows = klineQuery.data ?? []
    const last = rows[rows.length - 1]
    if (!last) return null
    const prev = rows[rows.length - 2]
    const preClose =
      typeof last.lastClose === 'number' && last.lastClose > 0
        ? last.lastClose
        : (prev?.close ?? last.open)
    return { price: last.close, preClose, day: last.day }
  }, [isIntraday, isDays5, intradayData, days5Query.data, klineQuery.data])

  const changePct =
    quote && quote.preClose > 0 ? ((quote.price - quote.preClose) / quote.preClose) * 100 : null

  const loading = isIntraday
    ? archiveDay
      ? archiveQuery.isLoading
      : intradayQuery.isLoading
    : isDays5
      ? days5Query.isLoading
      : klineQuery.isLoading
  const empty = isIntraday
    ? !intradayData?.times?.length
    : isDays5
      ? !days5Query.data?.length
      : !bars.length

  return (
    <Modal
      onClose={onClose}
      ariaLabel="个股行情"
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[92vw] max-w-[1120px] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-baseline gap-2 text-sm font-medium">
          <span>{name ?? code}</span>
          <span className="num text-[12px] font-normal text-secondary">{code}</span>
          {quote && (
            <>
              <span
                className={cn(
                  'num text-[15px] font-semibold',
                  changePct == null ? 'text-foreground' : changePct > 0 ? 'text-bull' : changePct < 0 ? 'text-bear' : 'text-foreground',
                )}
              >
                {quote.price.toFixed(2)}
              </span>
              {changePct != null && (
                <span
                  className={cn(
                    'num text-[12px]',
                    changePct > 0 ? 'text-bull' : changePct < 0 ? 'text-bear' : 'text-muted',
                  )}
                >
                  {changePct >= 0 ? '+' : ''}
                  {changePct.toFixed(2)}%
                </span>
              )}
              <span className="text-[11.5px] font-normal text-muted">{quote.day}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          {/* 分时：选择归档交易日（仅显示已归档的日期） */}
          {isIntraday && (archiveDaysQuery.data?.length ?? 0) > 0 && (
            <select
              value={archiveDay ?? ''}
              onChange={(e) => setArchiveDay(e.target.value || null)}
              title="查看已归档的历史分时"
              className="h-7 rounded-btn border border-border bg-surface px-1.5 text-[11.5px] text-secondary outline-none transition-colors hover:text-foreground"
            >
              <option value="">最新</option>
              {(archiveDaysQuery.data ?? []).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}

          {/* 周期切换 */}
          <div className="flex items-center rounded-btn border border-border p-0.5">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setMode(t.key)}
                className={cn(
                  'rounded-[5px] px-2.5 py-1 text-[12px] transition-colors',
                  mode === t.key
                    ? 'bg-accent/15 text-accent'
                    : 'text-secondary hover:bg-elevated hover:text-foreground',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* 均线开关（K 线才有） */}
          {isK && (
            <div className="flex items-center gap-1 text-[12px]">
              {MA_LIST.map((n) => (
                <button
                  key={n}
                  onClick={() => setMa((s) => ({ ...s, [n]: !s[n] }))}
                  className={cn(
                    'num rounded-btn border px-2 py-0.5 transition-colors',
                    ma[n]
                      ? 'border-accent/40 bg-accent/10 text-accent'
                      : 'border-border text-muted hover:text-secondary',
                  )}
                >
                  MA{n}
                </button>
              ))}
            </div>
          )}

          {/* 自选 / AI 分析 */}
          <button
            onClick={toggleWatch}
            disabled={watchBusy}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-btn border px-2 text-[11.5px] transition-colors disabled:opacity-50',
              watched
                ? 'border-warning/40 bg-warning/10 text-warning'
                : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
            )}
            title={watched ? '点击移出自选' : '加入自选'}
          >
            <Star size={12} className={watched ? 'fill-warning' : ''} />
            {watched ? '已自选' : '加自选'}
          </button>
          <button
            onClick={() => window.open(`/analysis/ai?code=${encodeURIComponent(code)}`, '_blank', 'noopener,noreferrer')}
            className="inline-flex h-7 items-center gap-1 rounded-btn border border-accent/40 bg-accent/10 px-2 text-[11.5px] text-accent transition-colors hover:bg-accent/20"
            title="在新标签页打开该股的 AI 分析"
          >
            <Sparkles size={12} />
            AI 分析
          </button>

          <button
            onClick={onClose}
            aria-label="关闭"
            className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="p-3">
        {loading && empty ? (
          <PageLoading />
        ) : empty ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted">
            暂无行情数据（可能是停牌、非交易日或数据源暂不可用）
          </div>
        ) : isIntraday && intradayOption ? (
          <EChart option={intradayOption} height={520} />
        ) : isDays5 && days5Option ? (
          <EChart option={days5Option} height={520} />
        ) : (
          <KLineChart
            data={bars}
            height={520}
            maPeriods={maPeriods}
            label={mode === 'week' ? '周K' : mode === 'month' ? '月K' : '日K'}
            alertLevels={levels}
          />
        )}
      </div>
    </Modal>
  )
}

/**
 * 分时图：上价格 + 均价 + 昨收基准，下成交量。
 *
 * - X 轴固定为完整交易时段（09:30-11:30 / 13:00-15:00，242 个分钟点），
 *   不会因为开盘初期只有几个点就把横轴拉伸成 09:30-09:33
 * - 纵轴默认按当日最高/最低自适应，上下各留 8% 边距（高价-低价约占画面 86%），
 *   趋势股不会因为围绕昨收对称而出现半边空白
 */
function buildIntradayOption(
  data: IntradayQuote,
  palette: ChartPalette,
  height: number,
  trades: TradeDetail[] = [],
): EChartsOption {
  const { times, prices, volumes, preClose } = data

  // 固定时间轴：把「时间 → 价格/量」映射到完整交易时段，没有数据的位置留 null
  const priceByTime = new Map<string, number>()
  const volByTime = new Map<string, number>()
  times.forEach((t, i) => {
    priceByTime.set(t, prices[i])
    volByTime.set(t, volumes[i] ?? 0)
  })
  const priceAxis: Array<number | null> = SESSION_TIMES.map((t) => {
    const v = priceByTime.get(t)
    return typeof v === 'number' && v > 0 ? v : null
  })
  const volAxis: Array<number | null> = SESSION_TIMES.map((t) =>
    volByTime.has(t) ? (volByTime.get(t) as number) : null,
  )

  // 买卖点：只保留当天、且时间能落在交易时段里的成交
  const { marks, byIndex } = buildTradeMarkers(trades, (day) => (day === data.day ? 0 : -1), palette)

  const valid = priceAxis.filter((p): p is number => typeof p === 'number' && p > 0)
  const tradePrices = marks.map((m) => (m.value as number[])[1])
  const hi = Math.max(...valid, preClose, ...tradePrices)
  const lo = Math.min(...valid, preClose, ...tradePrices)
  const span = hi - lo
  // 按最高/最低自适应，仅留 8% 边距：最高最低之间的区间占画面约 86%，
  // 不再强制以昨收为中心对称（单边行情时那会把一半画面留空）
  const pad = span > 0 ? span * 0.08 : Math.max(preClose * 0.003, 0.01)
  const yMin = lo - pad
  const yMax = hi + pad

  // 均价 = 累计成交额 / 累计成交量（用 price × volume 近似成交额）
  let accAmount = 0
  let accVol = 0
  const avgLine = priceAxis.map((p, i) => {
    if (p == null) return null
    const v = volAxis[i] ?? 0
    accAmount += p * v
    accVol += v
    return accVol > 0 ? Number((accAmount / accVol).toFixed(3)) : p
  })

  // 昨收线上方 → 红色填充，下方 → 绿色填充（各自以昨收价为面积基线）
  const aboveFill: Array<number | null> = priceAxis.map((p) => (p != null && p > preClose ? p : null))
  const belowFill: Array<number | null> = priceAxis.map((p) => (p != null && p < preClose ? p : null))
  // 穿越昨收的位置补一个基线点，让面积在交叉处自然收尖，不出现竖直断口
  for (let i = 1; i < priceAxis.length; i++) {
    const prev = priceAxis[i - 1]
    const cur = priceAxis[i]
    if (prev == null || cur == null) continue
    if (prev < preClose && cur >= preClose) {
      if (aboveFill[i - 1] == null) aboveFill[i - 1] = preClose
      if (belowFill[i] == null) belowFill[i] = preClose
    } else if (prev >= preClose && cur < preClose) {
      if (belowFill[i - 1] == null) belowFill[i - 1] = preClose
      if (aboveFill[i] == null) aboveFill[i] = preClose
    }
  }

  // 午休/个别缺失分钟（如 13:00）在两个相邻有效点同侧时用线性插值补上，避免填色出现竖条断口
  for (let i = 1; i < priceAxis.length - 1; i++) {
    if (priceAxis[i] != null) continue
    let prev = i - 1
    while (prev >= 0 && priceAxis[prev] == null && i - prev <= 2) prev--
    let next = i + 1
    while (next < priceAxis.length && priceAxis[next] == null && next - i <= 2) next++
    const pv = prev >= 0 ? priceAxis[prev] : null
    const nv = next < priceAxis.length ? priceAxis[next] : null
    if (pv == null || nv == null) continue
    const v = (pv + nv) / 2
    if (pv > preClose && nv > preClose) {
      aboveFill[i] = v
    } else if (pv < preClose && nv < preClose) {
      belowFill[i] = v
    } else {
      aboveFill[i] = preClose
      belowFill[i] = preClose
    }
  }

  const volBars = volAxis.map((v, i) => {
    if (v == null) return null
    // 涨跌色用「相对上一分钟收盘」判断，保证午休前后也连续
    let prevIdx = i - 1
    while (prevIdx >= 0 && priceAxis[prevIdx] == null) prevIdx--
    const prev = prevIdx >= 0 ? (priceAxis[prevIdx] as number) : preClose
    const up = (priceAxis[i] as number) >= prev
    return {
      value: v,
      itemStyle: { color: up ? palette.up : palette.down, opacity: 0.75 },
    }
  })

  return {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'cross' },
      backgroundColor: palette.axis,
      borderColor: palette.axis,
      textStyle: { color: palette.text, fontSize: 11 },
      formatter: (params: unknown) => {
        const arr = Array.isArray(params) ? params : [params]
        const first = arr[0] as { axisValue?: string; dataIndex?: number } | undefined
        if (!first || first.dataIndex == null) return ''
        const i = first.dataIndex
        const p = priceAxis[i]
        if (p == null) return ''
        const t = SESSION_TIMES[i]
        const pct = preClose > 0 ? ((p - preClose) / preClose) * 100 : 0
        const color = p > preClose ? palette.up : p < preClose ? palette.down : palette.text
        return [
          `<div style="font-size:11px">${t}</div>`,
          `<div style="color:${color};font-weight:600">价格 ${p.toFixed(2)}（${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%）</div>`,
          `<div>均价 ${(avgLine[i] ?? p).toFixed(2)}</div>`,
          `<div>成交量 ${formatVol(volAxis[i] ?? 0)} 手</div>`,
          ...tradeLines(byIndex.get(i), palette),
        ].join('')
      },
    },
    grid: [
      { left: 58, right: 18, top: 16, height: height * 0.6 },
      { left: 58, right: 18, top: height * 0.71, height: height * 0.16 },
    ],
    xAxis: [
      {
        type: 'category',
        data: SESSION_TIMES,
        boundaryGap: false,
        axisLine: { lineStyle: { color: palette.axis } },
        // 只标整点/半点，避免 242 个刻度糊成一片
        axisLabel: {
          color: palette.text,
          fontSize: 10,
          interval: (_i: number, value: string) => SESSION_LABELS.has(value),
        },
        splitLine: { show: false },
      },
      {
        type: 'category',
        gridIndex: 1,
        data: SESSION_TIMES,
        boundaryGap: false,
        axisLine: { lineStyle: { color: palette.axis } },
        axisLabel: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
      },
    ],
    yAxis: [
      {
        type: 'value',
        min: Number(yMin.toFixed(2)),
        max: Number(yMax.toFixed(2)),
        axisLine: { lineStyle: { color: palette.axis } },
        axisLabel: { color: palette.text, fontSize: 10 },
        splitLine: { lineStyle: { color: palette.splitLine } },
      },
      {
        gridIndex: 1,
        type: 'value',
        splitNumber: 2,
        axisLabel: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '价格',
        type: 'line',
        data: priceAxis,
        showSymbol: false,
        connectNulls: true,
        z: 5,
        lineStyle: { width: 1.4, color: palette.accent },
        itemStyle: { color: palette.accent },
        markLine: {
          symbol: 'none',
          silent: true,
          label: { fontSize: 10 },
          lineStyle: { type: 'dashed', width: 1 },
          data: [
            {
              yAxis: preClose,
              label: {
                formatter: `昨收 ${preClose.toFixed(2)}`,
                color: palette.text,
                position: 'insideStartTop',
              },
              lineStyle: { color: palette.text, opacity: 0.7 },
            },
          ],
        },
      },
      {
        name: '昨收上方',
        type: 'line',
        data: aboveFill,
        showSymbol: false,
        connectNulls: false,
        silent: true,
        z: 2,
        tooltip: { show: false },
        lineStyle: { width: 0, opacity: 0 },
        areaStyle: { origin: preClose, color: 'rgba(240,68,56,0.22)' },
      },
      {
        name: '昨收下方',
        type: 'line',
        data: belowFill,
        showSymbol: false,
        connectNulls: false,
        silent: true,
        z: 1,
        tooltip: { show: false },
        lineStyle: { width: 0, opacity: 0 },
        areaStyle: { origin: preClose, color: 'rgba(18,183,106,0.22)' },
      },
      {
        name: '均价',
        type: 'line',
        data: avgLine,
        showSymbol: false,
        connectNulls: true,
        lineStyle: { width: 1, color: '#F79009' },
        itemStyle: { color: '#F79009' },
      },
      ...(marks.length
        ? [
            {
              name: '买卖点',
              type: 'scatter' as const,
              data: marks,
              symbol: 'triangle',
              symbolSize: 9,
              z: 20,
              tooltip: { show: false },
            },
          ]
        : []),
      {
        name: '成交量',
        type: 'bar',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: volBars,
        large: true,
      },
    ],
  }
}

/**
 * 5 日连续走势：把最近 5 个交易日的分钟线首尾相接。
 *
 * 每天固定占满一个完整交易时段（242 个点）——即使当天还没开盘/只有半天数据，
 * 这根横轴也照样铺满，「今天」不会因为只有几根线就被压缩。
 * 每天用竖虚线分隔，横轴只在每天的开头标日期。
 */
function buildFiveDayOption(
  days: IntradayQuote[],
  palette: ChartPalette,
  height: number,
  trades: TradeDetail[] = [],
): EChartsOption {
  const DAY = SESSION_TIMES.length
  const priceArr: Array<number | null> = []
  const volArr: Array<number | null> = []
  const preCloseAt: number[] = []
  const dayLabelAt: Record<number, string> = {}

  days.forEach((d, k) => {
    dayLabelAt[k * DAY] = d.day.slice(5) // MM-DD
    const priceByTime = new Map<string, number>()
    const volByTime = new Map<string, number>()
    d.times.forEach((t, i) => {
      priceByTime.set(t, d.prices[i])
      volByTime.set(t, d.volumes[i] ?? 0)
    })
    SESSION_TIMES.forEach((t) => {
      const p = priceByTime.get(t)
      priceArr.push(typeof p === 'number' && p > 0 ? p : null)
      volArr.push(volByTime.has(t) ? (volByTime.get(t) as number) : null)
      preCloseAt.push(d.preClose)
    })
  })

  // 买卖点：按「第几天 × 242 + 分钟」定位
  const { marks, byIndex } = buildTradeMarkers(
    trades,
    (day) => days.findIndex((d) => d.day === day),
    palette,
  )

  const valid = priceArr.filter((p): p is number => typeof p === 'number')
  const tradePrices = marks.map((m) => (m.value as number[])[1])
  // 五日线基准：第一天（最早一天）的前收盘价
  const base = days[0]?.preClose && days[0].preClose > 0 ? days[0].preClose : null
  const baseCandidates = base != null ? [base] : []
  const hi = Math.max(...(valid.length ? valid : [0]), ...tradePrices, ...baseCandidates)
  const lo = Math.min(...(valid.length ? valid : [0]), ...tradePrices, ...baseCandidates)
  const pad = Math.max((hi - lo) * 0.06, hi * 0.01, 0.01)

  // 基准线上方 → 红色填充，下方 → 绿色填充
  let aboveFill: Array<number | null> = []
  let belowFill: Array<number | null> = []
  if (base != null) {
    aboveFill = priceArr.map((p) => (p != null && p > base ? p : null))
    belowFill = priceArr.map((p) => (p != null && p < base ? p : null))
    for (let i = 1; i < priceArr.length; i++) {
      const prev = priceArr[i - 1]
      const cur = priceArr[i]
      if (prev == null || cur == null) continue
      if (prev < base && cur >= base) {
        if (aboveFill[i - 1] == null) aboveFill[i - 1] = base
        if (belowFill[i] == null) belowFill[i] = base
      } else if (prev >= base && cur < base) {
        if (belowFill[i - 1] == null) belowFill[i - 1] = base
        if (aboveFill[i] == null) aboveFill[i] = base
      }
    }
    // 午休/个别缺失分钟在两个相邻有效点同侧时用线性插值补上，避免填色竖条断口
    for (let i = 1; i < priceArr.length - 1; i++) {
      if (priceArr[i] != null) continue
      let prev = i - 1
      while (prev >= 0 && priceArr[prev] == null && i - prev <= 2) prev--
      let next = i + 1
      while (next < priceArr.length && priceArr[next] == null && next - i <= 2) next++
      const pv = prev >= 0 ? priceArr[prev] : null
      const nv = next < priceArr.length ? priceArr[next] : null
      if (pv == null || nv == null) continue
      const v = (pv + nv) / 2
      if (pv > base && nv > base) {
        aboveFill[i] = v
      } else if (pv < base && nv < base) {
        belowFill[i] = v
      } else {
        aboveFill[i] = base
        belowFill[i] = base
      }
    }
  }

  const volBars = volArr.map((v, i) => {
    if (v == null) return null
    let j = i - 1
    while (j >= 0 && priceArr[j] == null) j--
    const prev = j >= 0 ? (priceArr[j] as number) : preCloseAt[i]
    const up = (priceArr[i] as number) >= prev
    return { value: v, itemStyle: { color: up ? palette.up : palette.down, opacity: 0.75 } }
  })

  return {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'cross' },
      backgroundColor: palette.axis,
      borderColor: palette.axis,
      textStyle: { color: palette.text, fontSize: 11 },
      formatter: (params: unknown) => {
        const arr = Array.isArray(params) ? params : [params]
        const first = arr[0] as { dataIndex?: number } | undefined
        if (!first || first.dataIndex == null) return ''
        const i = first.dataIndex
        const p = priceArr[i]
        if (p == null) return ''
        const dayIdx = Math.floor(i / DAY)
        const d = days[dayIdx]
        const pre = preCloseAt[i]
        const pct = pre > 0 ? ((p - pre) / pre) * 100 : 0
        const color = pct > 0 ? palette.up : pct < 0 ? palette.down : palette.text
        return [
          `<div style="font-size:11px">${d.day} ${SESSION_TIMES[i % DAY]}</div>`,
          `<div style="color:${color};font-weight:600">价格 ${p.toFixed(2)}（${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%）</div>`,
          `<div>成交量 ${formatVol(volArr[i] ?? 0)} 手</div>`,
          ...tradeLines(byIndex.get(i), palette),
        ].join('')
      },
    },
    grid: [
      { left: 58, right: 18, top: 16, height: height * 0.6 },
      { left: 58, right: 18, top: height * 0.71, height: height * 0.16 },
    ],
    xAxis: [
      {
        type: 'category',
        data: days.flatMap(() => SESSION_TIMES),
        boundaryGap: false,
        axisLine: { lineStyle: { color: palette.axis } },
        axisTick: { show: false },
        axisLabel: {
          color: palette.text,
          fontSize: 10,
          interval: (index: number) => dayLabelAt[index] != null,
          formatter: (_value: string, index: number) => dayLabelAt[index] ?? '',
        },
        splitLine: { show: false },
      },
      {
        type: 'category',
        gridIndex: 1,
        data: days.flatMap(() => SESSION_TIMES),
        boundaryGap: false,
        axisLine: { lineStyle: { color: palette.axis } },
        axisLabel: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
      },
    ],
    yAxis: [
      {
        type: 'value',
        min: Number((lo - pad).toFixed(2)),
        max: Number((hi + pad).toFixed(2)),
        axisLine: { lineStyle: { color: palette.axis } },
        axisLabel: { color: palette.text, fontSize: 10 },
        splitLine: { lineStyle: { color: palette.splitLine } },
      },
      {
        gridIndex: 1,
        type: 'value',
        splitNumber: 2,
        axisLabel: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '价格',
        type: 'line',
        data: priceArr,
        showSymbol: false,
        connectNulls: true,
        z: 5,
        lineStyle: { width: 1.2, color: palette.accent },
        itemStyle: { color: palette.accent },
        markLine: {
          symbol: 'none',
          silent: true,
          label: { fontSize: 10 },
          lineStyle: { type: 'dashed', width: 1 },
          data: [
            // 每天之间的分隔线（第 2 天开始）
            ...days.slice(1).map((_, k) => ({
              xAxis: (k + 1) * DAY,
              label: { show: false },
              lineStyle: { color: palette.axis, opacity: 0.9 },
            })),
            // 首日昨收基准线
            ...(base != null
              ? [
                  {
                    yAxis: base,
                    label: {
                      formatter: `首日昨收 ${base.toFixed(2)}`,
                      color: palette.text,
                      position: 'insideStartTop' as const,
                    },
                    lineStyle: { color: palette.text, opacity: 0.75, type: 'dashed' as const, width: 1 },
                  },
                ]
              : []),
          ],
        },
      },
      ...(base != null
        ? [
            {
              name: '基准上方',
              type: 'line' as const,
              data: aboveFill,
              showSymbol: false,
              connectNulls: false,
              silent: true,
              z: 2,
              tooltip: { show: false },
              lineStyle: { width: 0, opacity: 0 },
              areaStyle: { origin: base, color: 'rgba(240,68,56,0.22)' },
            },
            {
              name: '基准下方',
              type: 'line' as const,
              data: belowFill,
              showSymbol: false,
              connectNulls: false,
              silent: true,
              z: 1,
              tooltip: { show: false },
              lineStyle: { width: 0, opacity: 0 },
              areaStyle: { origin: base, color: 'rgba(18,183,106,0.22)' },
            },
          ]
        : []),
      ...(marks.length
        ? [
            {
              name: '买卖点',
              type: 'scatter' as const,
              data: marks,
              symbol: 'triangle',
              symbolSize: 9,
              z: 20,
              tooltip: { show: false },
            },
          ]
        : []),
      {
        name: '成交量',
        type: 'bar',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: volBars,
        // 不要开 large：ECharts 的 large 模式会忽略逐条 itemStyle，
        // 1210 根柱子会全部变成同一个默认蓝色，涨跌配色失效
        large: false,
      },
    ],
  }
}

/** 买卖点散点：三角形（买朝上、卖朝下）+ 文字标签，按分钟索引定位 */
function buildTradeMarkers(
  trades: TradeDetail[],
  dayIndexOf: (day: string) => number,
  palette: ChartPalette,
) {
  const timeIdx = new Map(SESSION_TIMES.map((t, i) => [t, i]))
  const marks: Array<{
    value: [number, number]
    symbolRotate: number
    itemStyle: { color: string }
    label: Record<string, unknown>
  }> = []
  const byIndex = new Map<number, TradeDetail[]>()

  for (const t of trades) {
    const price = Number(t.price)
    if (!Number.isFinite(price) || price <= 0) continue
    const dayIdx = dayIndexOf(t.day)
    if (dayIdx < 0) continue
    const time = (t.tradeTime ?? '').slice(11, 16)
    const ti = timeIdx.get(time)
    if (ti == null) continue
    const x = dayIdx * SESSION_TIMES.length + ti
    const buy = !!t.opt
    marks.push({
      value: [x, price],
      symbolRotate: buy ? 0 : 180,
      itemStyle: { color: buy ? palette.up : palette.down },
      label: {
        show: true,
        position: buy ? 'bottom' : 'top',
        formatter: buy ? '买' : '卖',
        color: buy ? palette.up : palette.down,
        fontSize: 9,
        distance: 3,
        // 描边保证压在价格线上也看得清
        textBorderColor: palette.axis,
        textBorderWidth: 2,
      },
    })
    const arr = byIndex.get(x) ?? []
    arr.push(t)
    byIndex.set(x, arr)
  }
  return { marks, byIndex }
}

/** tooltip 里的成交明细行 */
function tradeLines(list: TradeDetail[] | undefined, palette: ChartPalette): string[] {
  if (!list?.length) return []
  return list.map(
    (t) =>
      `<div style="color:${t.opt ? palette.up : palette.down};font-weight:600">` +
      `${t.opt ? '买入' : '卖出'} ${t.vol} 股 @ ${Number(t.price).toFixed(2)}` +
      `</div>`,
  )
}

function formatVol(v: number): string {
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(2)} 万`
  return v.toFixed(0)
}
