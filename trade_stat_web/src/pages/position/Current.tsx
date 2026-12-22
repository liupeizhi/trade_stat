import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Plus, Minus, Bell, RefreshCw, PieChart, LayoutGrid, BarChart3, History, Calculator } from 'lucide-react'
import { api, type Position } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoney, fmtMoneyComma } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { cn } from '@/lib/cn'
import { Table, type Column } from '@/components/Table'
import { Button } from '@/components/ui'
import { PageLoading } from '@/components/PageLoading'
import { TradeFormDrawer, type TradeSide } from '@/components/TradeFormDrawer'
import { OperationRecordsDrawer } from '@/components/OperationRecordsDrawer'
import { KLineModal } from '@/components/KLineModal'
import { StockChartModal } from '@/components/StockChartModal'
import { AlertDialog } from '@/components/AlertDialog'
import { Modal } from '@/components/Modal'
import { toast } from '@/components/Toast'
import { loadAlerts, saveAlerts, evaluateAlerts, fireNotification, type AlertMap } from '@/lib/alerts'
import { EChart } from '@/components/EChart'
import { TreemapChart } from '@/components/TreemapChart'
import { useChartTheme } from '@/lib/colors'
import { buildHoldPieOption, buildIntradayProfitOption } from '@/lib/chartOptions'

/** 派生字段：市值 / 盈亏金额 / 盈亏比例 / 持仓天数 */
type Row = Position & {
  marketValue: number
  profit: number
  profitRate: number
  holdDays: number | null
  /** 当天已清仓（vol = 0），次日会从列表消失 */
  cleared: boolean
  /** 今日盈亏（含当日买卖已实现） */
  todayProfit: number | null
  /** 今日盈亏比例 */
  todayProfitRate: number | null
  /**
   * 回本涨幅（%）：从现价涨到保本价还需要多少。
   * (保本价 − 现价) / 现价 × 100，≤ 0 表示已回本。
   */
  needPct: number
  /** 当期成本（上一次清仓以来的保本价）—— 当前盈亏按它算 */
  costBasis: number
  /** 全历史累计保本价（含以前卖出/清仓的盈亏），仅用于提示 */
  cumulativeCost: number
}

const EMPTY_BASE_COST = 0

export default function Current() {
  const qc = useQueryClient()
  const codeMap = useCodeMap()

  const { data: positions, isLoading } = useQuery({
    queryKey: QK.currentPositions,
    queryFn: api.currentPositions,
    staleTime: 10_000,
  })

  // ===== 抽屉 / 弹窗状态 =====
  const [tradeDrawer, setTradeDrawer] = useState<{
    open: boolean
    side: TradeSide
    initial: { code?: string; vol?: number; price?: number } | null
  }>({ open: false, side: 'buy', initial: null })

  const [recordsFor, setRecordsFor] = useState<string | null>(null)

  /** 提醒规则（localStorage） */
  const [alerts, setAlerts] = useState<AlertMap>(() => loadAlerts())
  const [alertFor, setAlertFor] = useState<Row | null>(null)
  /** 点股票名弹出的行情弹窗 */
  const [chartFor, setChartFor] = useState<Row | null>(null)
  /** 手动刷新中（按钮转圈用） */
  const [refreshing, setRefreshing] = useState(false)
  /** 计算当日盈亏中 */
  const [computing, setComputing] = useState(false)
  /** 图表弹窗：仓位占比 / 盈亏分布 / 当日盈亏分布 */
  const [chartsModal, setChartsModal] = useState<null | 'hold' | 'profit' | 'today'>(null)

  const [kline, setKline] = useState<{
    code: string
    start: string
    end: string
  } | null>(null)

  const palette = useChartTheme()

  const [showHistory, setShowHistory] = useState(false)
  const [historyDay, setHistoryDay] = useState('')

  // ===== 当日分时盈亏 =====
  const { data: intraday } = useQuery({
    queryKey: QK.intradayProfit,
    queryFn: api.intradayProfit,
    // 后端已加秒级快照覆盖层（腾讯 qt，2 秒缓存），这里盘中 5 秒轮询；
    // 集合竞价/午休 15 秒；收盘后不轮询
    refetchInterval: (q) => {
      const st = q.state.data?.status
      if (st === 'TRADING') return 5_000
      if (st === 'PRE_OPEN' || st === 'BREAK') return 15_000
      return false
    },
    staleTime: 3_000,
  })

  const { data: historyDays } = useQuery({
    queryKey: ['intraday-profit-days'],
    queryFn: () => api.intradayProfitDays(120),
    enabled: showHistory,
    staleTime: 60_000,
  })
  useEffect(() => {
    if (showHistory && !historyDay && historyDays?.length) {
      setHistoryDay(historyDays[0])
    }
  }, [showHistory, historyDay, historyDays])

  const { data: historyCurve, isLoading: historyLoading } = useQuery({
    queryKey: ['intraday-profit-history', historyDay],
    queryFn: () => api.intradayProfitHistory(historyDay),
    enabled: showHistory && !!historyDay,
    staleTime: 5 * 60_000,
  })
  const historyOption = useMemo(
    () => buildIntradayProfitOption(historyCurve?.times ?? [], historyCurve?.profits ?? [], palette),
    [historyCurve, palette],
  )

  const intradayOption = useMemo(
    () => buildIntradayProfitOption(intraday?.times ?? [], intraday?.profits ?? [], palette),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [intraday?.times, intraday?.profits, palette],
  )

  // ===== 行数据 + 派生计算（口径与旧版一致）=====
  // 分时接口顺带返回了各持仓最新价（腾讯批量快照），这里优先用它，
  // 这样曲线刷新时表格与饼图同步刷新，且不需要额外请求持仓接口
  const livePrices = intraday?.prices

  const rows = useMemo<Row[]>(() => {
    return (positions ?? []).map((p) => {
      const live = livePrices?.[p.code]
      const price =
        typeof live === 'number' && live > 0
          ? live
          : typeof p.price === 'number'
            ? p.price
            : 0
      const vol = typeof p.vol === 'number' ? p.vol : 0
      // 累计保本价（全历史口径，含以前卖出的盈亏）——只作参考
      const cumulativeCost =
        typeof p.currentCost === 'number'
          ? p.currentCost
          : typeof p.cost === 'number'
            ? p.cost
            : EMPTY_BASE_COST
      // 当前盈亏用「当期成本」：只算上一次清仓之后的成交（本轮卖出的盈亏要算，
      // 以前清仓轮次的盈亏不算）。002298 从没清过仓，所以它的当期成本 = 累计保本价 123.84
      const baseCost =
        typeof p.termCost === 'number' && p.termCost > 0 ? p.termCost : cumulativeCost

      // 当天清仓（vol = 0）：市值/成本都是 0，盈亏改用「当日已实现」，
      // 否则这一行全是 0，看不出结果
      const cleared = vol === 0
      const marketValue = price * vol
      const profit = cleared
        ? (intraday?.todayProfits?.[p.code] ?? 0)
        : (price - baseCost) * vol
      const profitRate = cleared ? 0 : baseCost > 0 ? ((price - baseCost) * 100) / baseCost : 0
      // 旧版：now.diff(buildPositionTime, 'days') + 1
      const holdDays = p.buildPositionTime
        ? dayjs().diff(dayjs(p.buildPositionTime), 'day') + 1
        : null

      const todayProfit = intraday?.todayProfits?.[p.code] ?? null
      // 当日盈亏比例 = 当日盈亏 / 当前持仓市值（清仓/无市值时无法计算）
      const todayProfitRate =
        todayProfit != null && marketValue > 0 ? todayProfit / marketValue : null
      // 回本涨幅：现价涨到保本价还需要多少。已清仓或没价格时按 0 处理（显示 —）
      const needPct =
        !cleared && price > 0 && baseCost > 0 ? ((baseCost - price) / price) * 100 : 0

      return {
        ...p,
        price,
        marketValue,
        profit,
        profitRate,
        holdDays,
        cleared,
        todayProfit,
        todayProfitRate,
        needPct,
        costBasis: baseCost,
        cumulativeCost,
      }
    })
  }, [positions, livePrices, intraday?.todayProfits])

  // ===== 表格排序（数据量小，直接本地排序）=====
  // 默认按市值降序（大仓位在前）
  const [sort, setSort] = useState<{ field: string; order: 'ascend' | 'descend' | null }>({
    field: 'marketValue',
    order: 'descend',
  })

  /** 可排序列的取值 */
  const sortValue = (r: Row, field: string): number => {
    switch (field) {
      case 'price':
        return r.price ?? 0
      case 'marketValue':
        return r.marketValue
      case 'currentCost':
        return r.costBasis
      case 'needPct':
        return r.needPct
      case 'profitRate':
        return r.profitRate
      case 'profit':
        return r.profit
      case 'todayProfit':
        return r.todayProfit ?? 0
      case 'todayProfitRate':
        return r.todayProfitRate ?? 0
      default:
        return 0
    }
  }

  const sortedRows = useMemo(() => {
    if (!sort.field || !sort.order) return rows
    const dir = sort.order === 'ascend' ? 1 : -1
    return [...rows].sort((a, b) => (sortValue(a, sort.field) - sortValue(b, sort.field)) * dir)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort])

  // ===== 底部汇总 =====
  const totals = useMemo(() => {
    let marketValue = 0
    let profit = 0
    rows.forEach((r) => {
      marketValue += r.marketValue
      if (!r.cleared) profit += r.profit
    })
    return { marketValue, profit }
  }, [rows])

  // 整体当日盈亏比例 = 当日盈亏 / 当前持仓市值
  const overallTodayProfitRate =
    intraday?.dayProfit != null && totals.marketValue > 0 ? intraday.dayProfit / totals.marketValue : null

  // ===== 两个饼图：仓位占比 / 盈亏占比 =====
  const holdPieData = useMemo(
    () =>
      rows.filter((r) => !r.cleared).map((r) => ({
        name: lookupName(codeMap, r.code) || r.code,
        value: r.marketValue,
      })),
    [rows, codeMap],
  )

  const profitPieData = useMemo(
    () =>
      rows.filter((r) => !r.cleared).map((r) => ({
        name: lookupName(codeMap, r.code) || r.code,
        value: r.profit,
      })),
    [rows, codeMap],
  )

  // 当日盈亏分布（含当天已清仓股票的已实现盈亏）
  const todayHeatItems = useMemo(
    () =>
      rows
        .map((r) => ({
          name: lookupName(codeMap, r.code) || r.code,
          value: r.todayProfit ?? 0,
          signed: r.todayProfit ?? 0,
        }))
        .filter((d) => Math.abs(d.value) > 0.005),
    [rows, codeMap],
  )

  const holdPieOption = useMemo(
    () =>
      buildHoldPieOption(holdPieData, palette, {
        title: '当前仓位占比',
        subtext: '按持仓市值',
        wide: true,
      }),
    [holdPieData, palette],
  )


  // ===== 提醒检查：每次行情刷新后比对一次 =====
  const priceMap = intraday?.prices
  const prevCloseMap = intraday?.prevCloses
  // 只有 vol > 0 才算持仓：清仓当天列表里还有 0 股的行，不能触发提醒
  const heldKey = rows
    .filter((r) => (r.vol ?? 0) > 0)
    .map((r) => r.code)
    .sort()
    .join(',')
  // 成本变了（补仓/减仓）要同步止损止盈，所以成本也要进依赖
  const costKey = rows
    .map((r) => `${r.code}:${r.costBasis}`)
    .sort()
    .join(';')
  useEffect(() => {
    if (!priceMap || !prevCloseMap) return
    const heldCodes = new Set(heldKey ? heldKey.split(',') : [])
    const costs: Record<string, number> = {}
    rows.forEach((r) => {
      costs[r.code] = r.costBasis
    })
    const { events, map } = evaluateAlerts(loadAlerts(), {
      prices: priceMap,
      prevCloses: prevCloseMap,
      costs,
      heldCodes,
    })
    // 即使没有触发，成本同步也可能改了价格，要刷新本地状态
    setAlerts((prev) => (JSON.stringify(prev) === JSON.stringify(map) ? prev : map))
    events.forEach((e) => {
      const row = rows.find((r) => r.code === e.code)
      const label = row ? lookupName(codeMap, row.code) : e.code
      if (!fireNotification(label, e)) {
        // 没有通知权限时至少页面内提示
        toast(`${label} ${e.code} 触发提醒：现价 ${e.price.toFixed(2)}`, 'error')
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceMap, prevCloseMap, heldKey, costKey])

  // ===== 行内动作 =====
  const closeTradeDrawer = useCallback(
    () => setTradeDrawer((s) => ({ ...s, open: false })),
    [],
  )

  const openTrade = (side: TradeSide, row?: Row) => {
    if (!row) {
      // 工具栏按钮：空白表单
      setTradeDrawer({ open: true, side, initial: null })
      return
    }
    // 行内按钮：预填该股票的代码/价格（卖出还带上持仓数量）
    setTradeDrawer({
      open: true,
      side,
      initial: { code: row.code, vol: row.vol, price: row.price },
    })
  }

  const openKline = (row: Row) => {
    const today = dayjs().format('YYYY-MM-DD')
    const start = row.buildPositionTime
      ? dayjs(row.buildPositionTime).format('YYYY-MM-DD')
      : today
    setKline({ code: row.code, start, end: today })
  }

  const columns: Column<Row>[] = useMemo(
    () => [
      {
        key: 'name',
        title: '股票名称',
        width: 96,
        fixed: 'left',
        render: (r) => (
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <button
              onClick={() => setChartFor(r)}
              title="查看行情"
              className="font-medium text-left transition-colors hover:text-accent hover:underline"
            >
              {lookupName(codeMap, r.code)}
            </button>
            {r.cleared && (
              <span className="rounded bg-elevated px-1 py-0.5 text-[9px] text-muted">已清仓</span>
            )}
          </span>
        ),
        rowKey: (r) => r.code,
      },
      {
        key: 'code',
        title: '股票代码',
        width: 84,
        fixed: 'left',
        render: (r) => <span className="num whitespace-nowrap text-secondary">{r.code}</span>,
        rowKey: (r) => r.code,
      },
      {
        key: 'price',
        title: '当前价格',
        width: 84,
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtMoney(r.price ?? 0)}</span>,
        rowKey: (r) => r.code,
      },
      {
        key: 'vol',
        title: '数量',
        width: 76,
        numeric: true,
        render: (r) => <span className="num">{r.vol}</span>,
        rowKey: (r) => r.code,
      },
      {
        key: 'marketValue',
        title: '市值',
        width: 108,
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtMoney(r.marketValue)}</span>,
        rowKey: (r) => r.code,
      },
      {
        key: 'currentCost',
        title: '当前成本',
        width: 94,
        numeric: true,
        sortable: true,
        render: (r) =>
          r.cleared ? (
            <span className="num text-muted">—</span>
          ) : (
            <span
              className="num"
              title={
                Math.abs(r.cumulativeCost - r.costBasis) > 0.005
                  ? `当期成本（上一次清仓以来的保本价，含本轮卖出盈亏）\n累计保本价 ${r.cumulativeCost.toFixed(2)}（全历史口径）`
                  : '当期成本（上一次清仓以来的保本价，含本轮卖出盈亏）'
              }
            >
              {fmtMoney(r.costBasis)}
            </span>
          ),
        rowKey: (r) => r.code,
      },
      {
        key: 'needPct',
        title: '回本涨幅',
        width: 90,
        numeric: true,
        sortable: true,
        render: (r) =>
          r.cleared ? (
            <span className="num text-muted">—</span>
          ) : r.needPct <= 0 ? (
            <span className="num whitespace-nowrap text-bull">已回本</span>
          ) : (
            <span className="num whitespace-nowrap text-bear">{r.needPct.toFixed(2)} %</span>
          ),
        rowKey: (r) => r.code,
      },
      {
        key: 'profitRate',
        title: '当前盈亏比例',
        width: 96,
        numeric: true,
        sortable: true,
        render: (r) => (
          <span className={cn('num whitespace-nowrap', r.profitRate > 0 ? 'text-bull' : r.profitRate < 0 ? 'text-bear' : 'text-muted')}>
            {r.cleared ? '—' : `${r.profitRate.toFixed(2)} %`}
          </span>
        ),
        rowKey: (r) => r.code,
      },
      {
        key: 'profit',
        title: '当前盈亏金额',
        width: 104,
        numeric: true,
        sortable: true,
        render: (r) =>
          r.cleared ? (
            <span className="num text-muted">—</span>
          ) : (
            <span className={cn('num whitespace-nowrap font-medium', r.profit > 0 ? 'text-bull' : r.profit < 0 ? 'text-bear' : 'text-muted')}>
              {fmtMoney(r.profit)}
            </span>
          ),
        rowKey: (r) => r.code,
      },
      {
        key: 'todayProfit',
        title: '今日盈亏',
        width: 138,
        numeric: true,
        sortable: true,
        render: (r) =>
          r.todayProfit == null ? (
            <span className="num text-muted">—</span>
          ) : (
            <span
              className={cn(
                'num whitespace-nowrap font-medium',
                r.todayProfit > 0 ? 'text-bull' : r.todayProfit < 0 ? 'text-bear' : 'text-muted',
              )}
            >
              {fmtMoney(r.todayProfit)}
              {r.todayProfitRate != null && (
                <span className="ml-1 text-[11px] font-normal opacity-80">
                  ({r.todayProfitRate > 0 ? '+' : ''}
                  {(r.todayProfitRate * 100).toFixed(2)}%)
                </span>
              )}
            </span>
          ),
        rowKey: (r) => r.code,
      },
      {
        key: 'lastClearTime',
        title: '上次清仓时间',
        width: 96,
        render: (r) => (
          <span
            className="num whitespace-nowrap text-secondary"
            title={r.lastClearTime ? dayjs(r.lastClearTime).format('YYYY-MM-DD HH:mm:ss') : '首次建仓'}
          >
            {r.lastClearTime ? dayjs(r.lastClearTime).format('YYYY-MM-DD') : '首次建仓'}
          </span>
        ),
        rowKey: (r) => r.code,
      },
      {
        key: 'buildPositionTime',
        title: '建仓时间',
        width: 96,
        render: (r) => (
          <span
            className="num whitespace-nowrap text-secondary"
            title={r.buildPositionTime ? dayjs(r.buildPositionTime).format('YYYY-MM-DD HH:mm:ss') : '-'}
          >
            {r.buildPositionTime ? dayjs(r.buildPositionTime).format('YYYY-MM-DD') : '-'}
          </span>
        ),
        rowKey: (r) => r.code,
      },
      {
        key: 'holdDays',
        title: '持仓时间',
        width: 68,
        numeric: true,
        render: (r) => (
          <span className="num whitespace-nowrap">
            {r.holdDays != null ? `${r.holdDays}天` : '-'}
          </span>
        ),
        rowKey: (r) => r.code,
      },
      {
        key: 'action',
        title: '操作',
        width: 180,
        fixed: 'right',
        headClassName: 'text-center',
        render: (r) => (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            {!r.cleared && (
              <>
                <button
                  onClick={() => openTrade('buy', r)}
                  className="text-[12px] text-bull transition-colors hover:underline"
                >
                  买入
                </button>
                <button
                  onClick={() => openTrade('sell', r)}
                  className="text-[12px] text-bear transition-colors hover:underline"
                >
                  卖出
                </button>
              </>
            )}
            <button
              onClick={() => setRecordsFor(r.code)}
              className="text-[12px] text-accent transition-colors hover:underline"
            >
              记录
            </button>
            {/* 0 股（今天刚清仓）不给设提醒：提醒只对持仓股生效 */}
            {(r.vol ?? 0) > 0 && (
              <button
                onClick={() => setAlertFor(r)}
                className={cn(
                  'flex items-center gap-1 text-[12px] transition-colors hover:underline',
                  alerts[r.code]?.enabled ? 'text-warning' : 'text-accent',
                )}
              >
                <Bell size={11} />
                {alerts[r.code]?.enabled ? '提醒中' : '提醒'}
              </button>
            )}
            <button
              onClick={() => openKline(r)}
              className="text-[12px] text-accent transition-colors hover:underline"
            >
              K线
            </button>
          </div>
        ),
        rowKey: (r) => r.code,
      },
    ],
    // alerts 必须进依赖：操作列的「提醒 / 提醒中」是闭包渲染的，
    // 漏掉它就会一直显示保存前的状态（点了保存但按钮不变）
    [codeMap, alerts],
  )

  // 手动刷新：同时刷持仓和当日盈亏（表格价格其实来自 intraday，只刷持仓不会变价），
  // 并保证转圈至少转 600ms，否则请求太快动画一闪而过看不见
  const handleRefresh = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await Promise.all([
        qc.invalidateQueries({ queryKey: QK.currentPositions }),
        qc.invalidateQueries({ queryKey: QK.intradayProfit }),
        new Promise((r) => setTimeout(r, 600)),
      ])
    } finally {
      setRefreshing(false)
    }
  }, [qc, refreshing])

  // 计算当日实时盈亏：按今日录入的买卖记录重算持仓 + 当日分时盈亏
  const handleComputeToday = useCallback(async () => {
    if (computing) return
    setComputing(true)
    try {
      const res = await api.computeTodayProfit()
      await Promise.all([
        qc.invalidateQueries({ queryKey: QK.currentPositions }),
        qc.invalidateQueries({ queryKey: QK.intradayProfit }),
        qc.invalidateQueries({ queryKey: ['intraday-profit-days'] }),
        qc.invalidateQueries({ queryKey: ['intraday-profit-history'] }),
      ])
      const sign = res.dayProfit > 0 ? '+' : ''
      toast(
        `已计算当日盈亏：${sign}${fmtMoney(res.dayProfit)}（${res.positionCount} 只持仓）`,
        'success',
      )
    } catch (e) {
      toast(e instanceof Error ? e.message : '计算当日盈亏失败', 'error')
    } finally {
      setComputing(false)
    }
  }, [qc, computing])

  return (
    <div className="flex flex-col gap-4">
      {/* 工具栏 */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-lg font-semibold">当前持仓</h1>
        <Button variant="primary" onClick={() => openTrade('buy')}>
          <Plus size={13} />
          买入
        </Button>
        <Button variant="primary" onClick={() => openTrade('sell')}>
          <Minus size={13} />
          卖出
        </Button>
        <Button
          onClick={handleComputeToday}
          disabled={computing}
          aria-busy={computing}
          title="按今日录入的买入/卖出记录，重新计算持仓与当日实时盈亏"
        >
          <Calculator size={13} className={computing ? 'animate-pulse' : undefined} />
          {computing ? '计算中…' : '计算当日盈亏'}
        </Button>
        <Button onClick={() => setChartsModal('hold')} title="查看当前仓位占比">
          <PieChart size={13} />
          仓位占比
        </Button>
        <Button onClick={() => setChartsModal('profit')} title="查看当前盈亏分布">
          <LayoutGrid size={13} />
          盈亏分布
        </Button>
        <Button onClick={() => setChartsModal('today')} title="查看当日盈亏分布">
          <BarChart3 size={13} />
          当日盈亏
        </Button>
        <Button
          onClick={handleRefresh}
          disabled={refreshing}
          aria-busy={refreshing}
          title="刷新持仓"
        >
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : undefined} />
          刷新
        </Button>
      </div>

      {/* 当日盈亏面板 + 分时曲线 */}
      <div className="rounded-card border border-border bg-surface p-4">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
            <div>
              <div className="mb-1 flex items-center gap-2 text-[12px] text-muted">
                当日盈亏
                <span className="rounded bg-elevated px-1.5 py-0.5 text-[10.5px]">
                  {intraday?.today === false ? `${intraday?.day}（上一交易日）` : '今日'}
                </span>
              </div>
              <div
                className={cn(
                  'num text-[26px] font-semibold leading-none',
                  (intraday?.dayProfit ?? 0) > 0
                    ? 'text-bull'
                    : (intraday?.dayProfit ?? 0) < 0
                      ? 'text-bear'
                      : 'text-muted',
                )}
              >
                {(intraday?.dayProfit ?? 0) > 0 ? '+' : ''}
                {fmtMoneyComma(intraday?.dayProfit ?? 0)}
                {overallTodayProfitRate != null && (
                  <span className="ml-2 text-[15px] font-medium opacity-85">
                    ({overallTodayProfitRate > 0 ? '+' : ''}
                    {(overallTodayProfitRate * 100).toFixed(2)}%)
                  </span>
                )}
              </div>
            </div>
            <Stat label="当前盈亏" value={fmtMoneyComma(totals.profit)} tone={totals.profit} />
            <Stat label="当前市值" value={fmtMoneyComma(totals.marketValue)} />
          </div>
          <div className="text-right text-[11px] text-muted">
            <div className="flex items-center justify-end gap-1.5">
              {intraday?.status === 'TRADING' && (
                <span className="inline-flex items-center gap-1 rounded bg-bull/12 px-1.5 py-0.5 text-[10.5px] text-bull">
                  <i className="h-1 w-1 animate-pulse rounded-full bg-bull" />
                  实时 · 5 秒
                </span>
              )}
              <span>更新于 {intraday?.updatedAt ?? '—'}</span>
            </div>
            <div className="mt-0.5" title="期末持仓市值 − 昨收持仓市值 − 今日买入 + 今日卖出（含费用）">
              含今日买卖已实现盈亏
            </div>
            <button
              onClick={() => setShowHistory(true)}
              className="mt-1 inline-flex items-center gap-1 text-[11px] text-accent transition-colors hover:underline"
            >
              <History size={11} /> 历史分时
            </button>
          </div>
        </div>

        {/* 不开盘时（集合竞价/收盘/周末）展示最近一个交易日的完整曲线 */}
        {intraday && intraday.times.length > 0 ? (
          <EChart option={intradayOption} height={240} />
        ) : (
          <div className="flex h-[240px] items-center justify-center text-[12.5px] text-muted">
            暂无分时数据
          </div>
        )}
      </div>

      {/* 持仓表 */}
      <div className="rounded-card border border-border bg-surface">
        {isLoading && rows.length === 0 ? (
          <PageLoading />
        ) : (
          <Table
            dense
            columns={columns}
            data={sortedRows}
            empty="当前没有持仓"
            page={undefined}
            sortField={sort.field}
            sortOrder={sort.order}
            onSortChange={(field, order) => setSort({ field: order ? field : '', order })}
          />
        )}
      </div>

      {/* 底部汇总（对应旧版 footer） */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-elevated/60 px-4 py-3">
        <div className="text-[14px]">
          <span className="text-secondary">当前市值: </span>
          <span className="num font-semibold text-accent">{fmtMoney(totals.marketValue)}</span>
        </div>
        <div className="text-[14px]">
          <span className="text-secondary">当前盈亏: </span>
          <span
            className={cn(
              'num font-semibold',
              totals.profit > 0 ? 'text-bull' : totals.profit < 0 ? 'text-bear' : 'text-muted',
            )}
          >
            {totals.profit > 0 ? '+' : ''}
            {fmtMoney(totals.profit)}
          </span>
        </div>
      </div>

      {/* 买入 / 卖出 抽屉 */}
      <TradeFormDrawer
        open={tradeDrawer.open}
        side={tradeDrawer.side}
        initial={tradeDrawer.initial}
        onClose={closeTradeDrawer}
        onSuccess={() => {
          // 旧版：计算完成后 reload 表格
          qc.invalidateQueries({ queryKey: QK.currentPositions })
        }}
      />

      {/* 操作记录抽屉 */}
      <OperationRecordsDrawer
        open={recordsFor !== null}
        code={recordsFor ?? ''}
        onClose={() => setRecordsFor(null)}
      />

      {/* 仓位占比 / 盈亏分布 弹窗 */}
      {chartsModal && (
        <Modal
          onClose={() => setChartsModal(null)}
          ariaLabel={
            chartsModal === 'hold' ? '当前仓位占比' : chartsModal === 'profit' ? '当前盈亏分布' : '当日盈亏分布'
          }
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[92vw] max-w-[1040px] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="text-sm font-medium">
              {chartsModal === 'hold' ? '当前仓位占比' : chartsModal === 'profit' ? '当前盈亏分布' : '当日盈亏分布'}
              <span className="ml-2 text-[12px] font-normal text-muted">
                {chartsModal === 'hold' ? '按持仓市值' : '面积按 |盈亏|，红=盈利 绿=亏损'}
              </span>
            </div>
            <button
              onClick={() => setChartsModal(null)}
              aria-label="关闭"
              className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            >
              ✕
            </button>
          </div>
          <div className="p-3">
            {chartsModal === 'hold' ? (
              <EChart option={holdPieOption} height={520} />
            ) : chartsModal === 'profit' ? (
              <TreemapChart
                items={profitPieData.map((d) => ({ ...d, signed: d.value }))}
                height={520}
                colorBy="sign"
              />
            ) : todayHeatItems.length === 0 ? (
              <div className="flex h-[520px] items-center justify-center text-sm text-muted">当日暂无盈亏数据</div>
            ) : (
              <TreemapChart items={todayHeatItems} height={520} colorBy="sign" />
            )}
          </div>
        </Modal>
      )}

      {/* 行情弹窗：分时 / 日K / 周K / 月K */}
      {chartFor && (
        <StockChartModal
          code={chartFor.code}
          name={lookupName(codeMap, chartFor.code)}
          onClose={() => setChartFor(null)}
        />
      )}

      {/* 历史分时盈亏（已归档） */}
      {showHistory && (
        <Modal
          onClose={() => setShowHistory(false)}
          ariaLabel="历史分时盈亏"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[92vw] max-w-[900px] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <History size={15} className="text-accent" />
            <span className="text-sm font-medium">历史分时盈亏</span>
            <select
              value={historyDay}
              onChange={(e) => setHistoryDay(e.target.value)}
              className="num ml-2 h-7 rounded-btn border border-border bg-surface px-1.5 text-[11.5px] text-secondary outline-none"
            >
              {(historyDays ?? []).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <button
              onClick={() => setShowHistory(false)}
              aria-label="关闭"
              className="ml-auto rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            >
              ✕
            </button>
          </div>
          <div className="p-3">
            {historyLoading ? (
              <PageLoading />
            ) : (historyCurve?.times.length ?? 0) === 0 ? (
              <div className="flex h-64 items-center justify-center text-[12.5px] text-muted">
                该交易日暂无归档数据
              </div>
            ) : (
              <>
                <EChart option={historyOption} height={340} />
                <div className="mt-1 flex items-center justify-between px-1 text-[11px] text-muted">
                  <span>
                    {historyCurve?.times[0]} ~ {historyCurve?.times[historyCurve.times.length - 1]} ·{' '}
                    {historyCurve?.times.length} 个点
                  </span>
                  <span>
                    收盘当日盈亏{' '}
                    <span
                      className={cn(
                        'num',
                        (historyCurve?.profits[historyCurve.profits.length - 1] ?? 0) >= 0 ? 'text-bull' : 'text-bear',
                      )}
                    >
                      {fmtMoneyComma(historyCurve?.profits[historyCurve.profits.length - 1] ?? 0)}
                    </span>
                  </span>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}

      {/* 提醒设置弹窗 */}
      {alertFor && (
        <AlertDialog
          code={alertFor.code}
          name={lookupName(codeMap, alertFor.code)}
          cost={alertFor.costBasis}
          price={alertFor.price ?? 0}
          rule={alerts[alertFor.code]}
          onSave={(rule) => {
            const next = { ...alerts, [alertFor.code]: rule }
            setAlerts(next)
            saveAlerts(next)
          }}
          onDelete={() => {
            const next = { ...alerts }
            delete next[alertFor.code]
            setAlerts(next)
            saveAlerts(next)
          }}
          onClose={() => setAlertFor(null)}
        />
      )}

      {/* K线弹窗（含当前持仓周期买卖点） */}
      {kline && (
        <KLineModal
          code={kline.code}
          name={lookupName(codeMap, kline.code)}
          start={kline.start}
          end={kline.end}
          pointsSource={{ type: 'current' }}
          onClose={() => setKline(null)}
        />
      )}
    </div>
  )
}

/** 面板里的小指标 */
function Stat({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return (
    <div>
      <div className="mb-1 text-[12px] text-muted">{label}</div>
      <div
        className={cn(
          'num text-[15px] font-medium leading-none',
          tone == null ? 'text-foreground' : tone > 0 ? 'text-bull' : tone < 0 ? 'text-bear' : 'text-muted',
        )}
      >
        {value}
      </div>
    </div>
  )
}
