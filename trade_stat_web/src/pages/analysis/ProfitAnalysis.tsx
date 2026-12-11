import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoneyComma, profitColorClass } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Card } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { EChart } from '@/components/EChart'
import { TreemapChart } from '@/components/TreemapChart'
import { buildHoldPieOption, buildProfitTimelineOption } from '@/lib/chartOptions'
import { useChartTheme, type ChartPalette } from '@/lib/colors'
import { cn } from '@/lib/cn'
import type { EChartsOption } from 'echarts'

type Unit = 'day' | 'month' | 'year'
const UNITS: Array<{ key: Unit; label: string }> = [
  { key: 'day', label: '日' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
]

const TOP_N = 10

/** 万/亿缩写，图表与列表用 */
function fmtShort(v: number): string {
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(2)}万`
  return `${sign}${abs.toFixed(0)}`
}

function fmtPeriod(key: string, unit: Unit): string {
  if (unit === 'month') return key.replace('-', '年') + '月'
  if (unit === 'year') return `${key}年`
  return key
}

/**
 * 盈亏分析：各种「Top 10」。
 *
 * - 日期维度（日/月/年）：盈亏最大 / 亏损最大的前 10
 * - 股票维度：盈利 / 亏损最大、操作次数、持股时长、交易流水
 */
export default function ProfitAnalysis() {
  const codeMap = useCodeMap()
  const palette = useChartTheme()
  const today = dayjs().format('YYYY-MM-DD')
  const [unit, setUnit] = useState<Unit>('day')
  /** 「查看更多」弹窗（日/月 前 100 条） */
  const [moreOpen, setMoreOpen] = useState(false)
  /** 「查看更多」弹窗（股票前 100 条） */
  const [moreStocksOpen, setMoreStocksOpen] = useState(false)
  /** 点击日期柱 → 查看该日/该月的明细 */
  const [periodDetail, setPeriodDetail] = useState<{ unit: Unit; key: string } | null>(null)
  /** 点击股票柱 → 弹出该股的个股分析信息 */
  const [stockDetail, setStockDetail] = useState<{ code: string; name: string; tradeCount: number } | null>(null)

  const dayQ = useQuery({
    queryKey: QK.profitCalendar('day', 'all'),
    queryFn: () => api.profitCalendar('day', '2000-01-01', today),
    staleTime: 5 * 60_000,
  })
  const monthQ = useQuery({
    queryKey: QK.profitCalendar('month', 'all'),
    queryFn: () => api.profitCalendar('month', '2000-01-01', today),
    staleTime: 5 * 60_000,
  })
  const yearQ = useQuery({
    queryKey: QK.profitCalendar('year', 'all'),
    queryFn: () => api.profitCalendar('year', '2000-01-01', today),
    staleTime: 5 * 60_000,
  })
  const statsQ = useQuery({
    queryKey: QK.stockStats,
    queryFn: api.stockStats,
    staleTime: 60_000,
  })

  // 已清仓股票及其已实现盈亏（只算清过仓的轮次）
  const clearedQ = useQuery({
    queryKey: ['history-codes'],
    queryFn: () => api.historyPositions({ pageSize: 2000, pageNo: 1, field: 'closeTime', order: 'desc' }),
    staleTime: 5 * 60_000,
  })
  const clearedProfit = useMemo(() => {
    const map = new Map<string, number>()
    for (const h of clearedQ.data?.data ?? []) {
      map.set(h.code, (map.get(h.code) ?? 0) + (h.profit ?? 0))
    }
    return map
  }, [clearedQ.data])

  const periodMap = unit === 'day' ? dayQ.data : unit === 'month' ? monthQ.data : yearQ.data

  /** 按盈亏排序的日期榜（盈利最大 / 亏损最大） */
  const periodRanks = useMemo(() => {
    const entries = Object.entries(periodMap ?? {})
      .filter(([, v]) => v !== 0)
      .map(([k, v]) => ({ label: fmtPeriod(k, unit), value: v, rawKey: k }))
    // 盈利榜只放正数、亏损榜只放负数（年份少的时候不会把亏损年份混进盈利榜）
    const profit = entries.filter((e) => e.value > 0).sort((a, b) => b.value - a.value)
    const loss = entries.filter((e) => e.value < 0).sort((a, b) => a.value - b.value)
    return { profit, loss, count: entries.length }
  }, [periodMap, unit])

  const stockRanks = useMemo(() => {
    const statsByCode = new Map((statsQ.data ?? []).map((s) => [s.code, s]))
    // 盈亏最大的股票只统计「已清仓」的：用各轮清仓利润求和（不含当前持仓浮盈）
    const withCode = [...clearedProfit.entries()].map(([code, profit]) => ({
      label: lookupName(codeMap, code) || code,
      sub: code,
      profit,
      tradeCount: statsByCode.get(code)?.tradeCount ?? 0,
      turnover: statsByCode.get(code)?.turnover ?? 0,
      holdDays: statsByCode.get(code)?.holdDays ?? 0,
    }))
    const byProfitDesc = [...withCode].sort((a, b) => b.profit - a.profit)
    return {
      profitTop: byProfitDesc
        .filter((s) => s.profit > 0)
        .map((s) => ({ label: s.label, sub: s.sub, value: s.profit, code: s.sub, tradeCount: s.tradeCount })),
      lossTop: [...withCode]
        .sort((a, b) => a.profit - b.profit)
        .filter((s) => s.profit < 0)
        .map((s) => ({ label: s.label, sub: s.sub, value: s.profit, code: s.sub, tradeCount: s.tradeCount })),
      tradeCount: [...withCode]
        .sort((a, b) => b.tradeCount - a.tradeCount)
        .slice(0, TOP_N)
        .map((s) => ({ label: s.label, sub: s.sub, value: s.tradeCount })),
      holdDays: [...withCode]
        .sort((a, b) => b.holdDays - a.holdDays)
        .slice(0, TOP_N)
        .map((s) => ({ label: s.label, sub: s.sub, value: s.holdDays })),
      turnover: [...withCode]
        .sort((a, b) => b.turnover - a.turnover)
        .slice(0, TOP_N)
        .map((s) => ({ label: s.label, sub: s.sub, value: s.turnover })),
    }
  }, [statsQ.data, clearedProfit, codeMap])

  // 时间轴：盈利/亏损各取前 10，合并成一条轴（按时间排序）
  // 与 buildProfitTimelineOption 内部同样的排序，保证点击下标能对上
  const timelineItems = useMemo(
    () =>
      [...periodRanks.profit.slice(0, TOP_N), ...periodRanks.loss.slice(0, TOP_N)].sort((a, b) =>
        a.label.localeCompare(b.label),
      ),
    [periodRanks],
  )
  const timelineOption = useMemo(
    () => buildProfitTimelineOption(timelineItems.map((i) => ({ label: i.label, value: i.value })), palette),
    [timelineItems, palette],
  )

  const loading =
    statsQ.isLoading ||
    clearedQ.isLoading ||
    (!periodMap && (dayQ.isLoading || monthQ.isLoading || yearQ.isLoading))

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">盈亏分析</h1>

      {loading ? (
        <Card className="flex h-40 items-center justify-center text-sm text-muted">加载中…</Card>
      ) : (
        <>
          {/* 日期维度 */}
          <Card
            className="p-4"
            title="盈亏最大的日期"
            extra={
              <div className="flex items-center gap-2">
                <div className="flex items-center rounded-btn border border-border p-0.5">
                  {UNITS.map((u) => (
                    <button
                      key={u.key}
                      onClick={() => setUnit(u.key)}
                      className={cn(
                        'rounded-[5px] px-2.5 py-0.5 text-[12px] transition-colors',
                        unit === u.key ? 'bg-accent/15 text-accent' : 'text-secondary hover:bg-elevated hover:text-foreground',
                      )}
                    >
                      {u.label}
                    </button>
                  ))}
                </div>
                {unit !== 'year' && (
                  <button
                    onClick={() => setMoreOpen(true)}
                    className="rounded-btn border border-border px-2.5 py-1 text-[12px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
                  >
                    查看更多
                  </button>
                )}
              </div>
            }
          >
            <div className="p-4 pt-2">
              <div className="mb-2 text-[12.5px] font-medium text-secondary">
                盈利 / 亏损 Top {TOP_N} 时间轴（间隔为近似表示）
              </div>
              <EChart
                option={timelineOption}
                height={380}
                onClick={(params) => {
                  const idx = (params as { dataIndex?: number } | undefined)?.dataIndex
                  if (idx == null) return
                  const it = timelineItems[idx]
                  if (it?.rawKey) setPeriodDetail({ unit, key: String(it.rawKey) })
                }}
              />
            </div>
          </Card>

          {/* 股票盈亏 */}
          <Card
            className="p-0"
            title="盈亏最大的股票"
            extra={
              <button
                onClick={() => setMoreStocksOpen(true)}
                className="rounded-btn border border-border px-2.5 py-1 text-[12px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
              >
                查看更多
              </button>
            }
          >
            <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-2">
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-secondary">盈利 Top {TOP_N}</div>
                <TopBar
                  rows={stockRanks.profitTop.slice(0, TOP_N)}
                  palette={palette}
                  tone="profit"
                  format={fmtShort}
                  height={330}
                  onBarClick={(row) =>
                    row.code && setStockDetail({ code: row.code, name: row.label, tradeCount: Number(row.tradeCount ?? 0) })
                  }
                />
              </div>
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-secondary">亏损 Top {TOP_N}</div>
                <TopBar
                  rows={stockRanks.lossTop.slice(0, TOP_N)}
                  palette={palette}
                  tone="loss"
                  format={fmtShort}
                  height={330}
                  onBarClick={(row) =>
                    row.code && setStockDetail({ code: row.code, name: row.label, tradeCount: Number(row.tradeCount ?? 0) })
                  }
                />
              </div>
            </div>
          </Card>

          {/* 操作次数 / 持股时长 / 交易流水 */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="p-0" title="操作次数最多">
              <div className="p-4">
                <TopBar rows={stockRanks.tradeCount} palette={palette} tone="neutral" format={(v) => `${v} 次`} height={320} />
              </div>
            </Card>
            <Card className="p-0" title="持股时长最长">
              <div className="p-4">
                <TopBar rows={stockRanks.holdDays} palette={palette} tone="neutral" format={(v) => `${v} 天`} height={320} />
              </div>
            </Card>
            <Card className="p-0" title="交易流水最大">
              <div className="p-4">
                <TopBar rows={stockRanks.turnover} palette={palette} tone="neutral" format={(v) => `¥${fmtShort(v)}`} height={320} />
              </div>
            </Card>
          </div>
        </>
      )}

      {/* 点击股票柱 → 该股的个股分析信息 */}
      {stockDetail && (
        <StockDetailModal
          code={stockDetail.code}
          name={stockDetail.name}
          tradeCount={stockDetail.tradeCount}
          onClose={() => setStockDetail(null)}
        />
      )}

      {/* 点击日期柱 → 该期间盈亏明细 */}
      {periodDetail && (
        <PeriodDetailModal
          unit={periodDetail.unit}
          periodKey={periodDetail.key}
          onClose={() => setPeriodDetail(null)}
        />
      )}

      {/* 查看更多：股票前 100 条 */}
      {moreStocksOpen && (
        <Modal
          onClose={() => setMoreStocksOpen(false)}
          ariaLabel="盈亏最大的股票 Top 100"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[92vw] max-w-[1040px] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="text-sm font-medium">
              盈亏最大的股票
              <span className="ml-2 text-[12px] font-normal text-muted">按累计盈亏排序，盈利/亏损各取前 100 条</span>
            </div>
            <button
              onClick={() => setMoreStocksOpen(false)}
              aria-label="关闭"
              className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            >
              ✕
            </button>
          </div>
          <div className="grid h-[70vh] grid-cols-1 grid-rows-2 gap-4 p-4 xl:h-[68vh] xl:grid-cols-2 xl:grid-rows-1">
            <RankBarColumn
              title={`盈利 Top 100（${Math.min(100, stockRanks.profitTop.length)}）`}
              rows={stockRanks.profitTop.slice(0, 100)}
              palette={palette}
              tone="profit"
              onBarClick={(row) =>
                row.code && setStockDetail({ code: row.code, name: row.label, tradeCount: Number(row.tradeCount ?? 0) })
              }
            />
            <RankBarColumn
              title={`亏损 Top 100（${Math.min(100, stockRanks.lossTop.length)}）`}
              rows={stockRanks.lossTop.slice(0, 100)}
              palette={palette}
              tone="loss"
              onBarClick={(row) =>
                row.code && setStockDetail({ code: row.code, name: row.label, tradeCount: Number(row.tradeCount ?? 0) })
              }
            />
          </div>
        </Modal>
      )}

      {/* 查看更多：日/月 前 100 条 */}
      {moreOpen && (
        <Modal
          onClose={() => setMoreOpen(false)}
          ariaLabel="盈亏最大的日期 Top 100"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[92vw] max-w-[1040px] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="text-sm font-medium">
              盈亏最大的日期（{unit === 'day' ? '日' : '月'}）
              <span className="ml-2 text-[12px] font-normal text-muted">按盈亏排序，盈利/亏损各取前 100 条</span>
            </div>
            <button
              onClick={() => setMoreOpen(false)}
              aria-label="关闭"
              className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            >
              ✕
            </button>
          </div>
          <div className="grid h-[70vh] grid-cols-1 grid-rows-2 gap-4 p-4 xl:h-[68vh] xl:grid-cols-2 xl:grid-rows-1">
            <RankBarColumn
              title={`盈利 Top 100（${Math.min(100, periodRanks.profit.length)}）`}
              rows={periodRanks.profit.slice(0, 100)}
              palette={palette}
              tone="profit"
              onBarClick={(row) => setPeriodDetail({ unit: unit as Unit, key: String(row.rawKey ?? '') })}
            />
            <RankBarColumn
              title={`亏损 Top 100（${Math.min(100, periodRanks.loss.length)}）`}
              rows={periodRanks.loss.slice(0, 100)}
              palette={palette}
              tone="loss"
              onBarClick={(row) => setPeriodDetail({ unit: unit as Unit, key: String(row.rawKey ?? '') })}
            />
          </div>
        </Modal>
      )}
    </div>
  )
}

/** 弹窗里的柱状图列：100 条竖向滚动，图本身按行数撑高 */
function RankBarColumn({
  title,
  rows,
  palette,
  tone,
  onBarClick,
}: {
  title: string
  rows: Array<{ label: string; sub?: string; value: number; rawKey?: string; code?: string; tradeCount?: number }>
  palette: ChartPalette
  tone: 'profit' | 'loss'
  onBarClick?: (row: { label: string; sub?: string; value: number; rawKey?: string; code?: string; tradeCount?: number }) => void
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-2 shrink-0 text-[12.5px] font-medium text-secondary">{title}</div>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <TopBar
          rows={rows}
          palette={palette}
          tone={tone}
          format={fmtShort}
          height={Math.max(1, rows.length) * 22 + 16}
          onBarClick={onBarClick}
        />
      </div>
    </div>
  )
}



/**
 * 点股票柱后弹出：该股的个股分析信息（清仓次数/总盈亏/持股时长/交易次数 + 清仓记录）。
 */
function StockDetailModal({
  code,
  name,
  tradeCount,
  onClose,
}: {
  code: string
  name: string
  tradeCount: number
  onClose: () => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['stock-detail-clears', code],
    queryFn: () => api.historyPositions({ code, pageSize: 200, pageNo: 1, field: 'closeTime', order: 'desc' }),
    staleTime: 60_000,
  })
  const clears = data?.data ?? []
  const totalProfit = clears.reduce((s, c) => s + (c.profit ?? 0), 0)
  const holdDays = clears.reduce((s, c) => s + (c.holdDays ?? 0), 0)

  const statsQuery = useQuery({
    queryKey: QK.stockStats,
    queryFn: api.stockStats,
    staleTime: 60_000,
  })
  const stat = (statsQuery.data ?? []).find((s) => s.code === code)

  return (
    <Modal
      onClose={onClose}
      ariaLabel={`${name} 个股分析`}
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[92vw] max-w-[1000px] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-baseline gap-2 text-sm font-medium">
          {name}
          <span className="num text-[12px] font-normal text-secondary">{code}</span>
          <span className="text-[12px] font-normal text-muted">个股分析</span>
        </div>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          ✕
        </button>
      </div>

      <div className="p-4">
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <MiniStat label="清仓次数" value={`${clears.length} 次`} />
          <MiniStat label="总盈亏" value={fmtMoneyComma(totalProfit)} tone={totalProfit} />
          <MiniStat label="持股总时长" value={`${holdDays} 天`} />
          <MiniStat label="交易次数" value={`${tradeCount} 次`} />
          <MiniStat label="总印花税" value={stat ? fmtMoneyComma(stat.tax) : '—'} />
          <MiniStat label="佣金费用" value={stat ? fmtMoneyComma(stat.commission) : '—'} />
        </div>

        {isLoading && clears.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted">加载中…</div>
        ) : clears.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted">该股票暂无清仓记录</div>
        ) : (
          <div className="max-h-[52vh] overflow-y-auto">
            <table className="w-full text-left">
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-border text-[12px] text-muted">
                  <th className="py-1.5 font-medium">序号</th>
                  <th className="py-1.5 font-medium">开仓时间</th>
                  <th className="py-1.5 font-medium">清仓时间</th>
                  <th className="py-1.5 text-right font-medium">时长</th>
                  <th className="py-1.5 text-right font-medium">总支出</th>
                  <th className="py-1.5 text-right font-medium">总收入</th>
                  <th className="py-1.5 text-right font-medium">盈亏</th>
                  <th className="py-1.5 text-right font-medium">收益率</th>
                </tr>
              </thead>
              <tbody>
                {clears.map((c, i) => (
                  <tr key={`${c.term ?? c.closeTime}-${i}`} className="border-b border-border/50 last:border-0">
                    <td className="num py-2 text-[13px] text-muted">{clears.length - i}</td>
                    <td className="num py-2 text-[13px]">{dayjs(c.openTime).format('YYYY-MM-DD')}</td>
                    <td className="num py-2 text-[13px]">{dayjs(c.closeTime ?? undefined).format('YYYY-MM-DD')}</td>
                    <td className="num py-2 text-right text-[13px]">{c.holdDays} 天</td>
                    <td className="num py-2 text-right text-[13px]">{fmtMoneyComma(c.expend)}</td>
                    <td className="num py-2 text-right text-[13px]">{fmtMoneyComma(c.income)}</td>
                    <td className={cn('num py-2 text-right text-[13px] font-medium', profitColorClass(c.profit))}>
                      {fmtMoneyComma(c.profit)}
                    </td>
                    <td className={cn('num py-2 text-right text-[13px]', profitColorClass(c.profit))}>
                      {(c.profitRate * 100).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}

function MiniStat({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return (
    <div className="rounded-input border border-border bg-base/30 px-3 py-2">
      <div className="mb-0.5 text-[11.5px] text-muted">{label}</div>
      <div className={cn('num text-[15px] font-semibold', tone != null && profitColorClass(tone))}>{value}</div>
    </div>
  )
}

/**
 * 某一天 / 某一个月的盈亏明细（点日期柱后弹出）。
 *
 * 日：和盈亏日历的日视图一致 —— 持仓市值占比饼图 + 当日盈亏热力图
 * 月/年：每只股票当月/当年盈亏表 + 热力图（与月/年视图一致）
 */
function PeriodDetailModal({
  unit,
  periodKey,
  onClose,
}: {
  unit: Unit
  periodKey: string
  onClose: () => void
}) {
  const codeMap = useCodeMap()
  const palette = useChartTheme()

  const range = useMemo(() => {
    if (unit === 'day') return { start: periodKey, end: periodKey }
    if (unit === 'year') return { start: `${periodKey}-01-01`, end: `${periodKey}-12-31` }
    return { start: `${periodKey}-01`, end: dayjs(`${periodKey}-01`).endOf('month').format('YYYY-MM-DD') }
  }, [unit, periodKey])

  const { data, isLoading } = useQuery({
    queryKey: ['period-detail', unit, periodKey],
    queryFn: () => api.profitHistory(range.start, range.end),
    enabled: !!periodKey,
    staleTime: 60_000,
  })

  const rows = useMemo(() => Object.values(data ?? {}).flat(), [data])
  const title = unit === 'day' ? periodKey : unit === 'month' ? `${periodKey.replace('-', '年')}月` : `${periodKey}年`
  const total = rows.reduce((s, r) => s + (r.dayProfit ?? 0), 0)

  // 日：持仓市值占比（饼图） + 当日盈亏（热力图）
  const holdItems = useMemo(
    () =>
      rows.map((r) => ({
        name: lookupName(codeMap, r.code ?? '') || r.code || '',
        value: (r.vol ?? 0) * (r.price ?? 0),
      })),
    [rows, codeMap],
  )
  const holdOption = useMemo(
    () => buildHoldPieOption(holdItems, palette, { title: '当日持仓市值占比', subtext: '按持仓市值', wide: true }),
    [holdItems, palette],
  )

  // 月/年：按股票汇总当期盈亏
  const monthItems = useMemo(() => {
    const map = new Map<string, number>()
    rows.forEach((r) => {
      if (!r.code) return
      map.set(r.code, (map.get(r.code) ?? 0) + (r.dayProfit ?? 0))
    })
    return [...map.entries()]
      .map(([code, value]) => ({ code, name: lookupName(codeMap, code) || code, value }))
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  }, [rows, codeMap])
  const monthTotalAbs = monthItems.reduce((s, r) => s + Math.abs(r.value), 0) || 1

  // 日视图的热力图数据
  const dayItems = useMemo(
    () => rows.map((r) => ({ name: lookupName(codeMap, r.code ?? '') || r.code || '', value: r.dayProfit ?? 0 })),
    [rows, codeMap],
  )

  return (
    <Modal
      onClose={onClose}
      ariaLabel={`${title} 盈亏明细`}
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[92vw] max-w-[1040px] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-baseline gap-2 text-sm font-medium">
          {title} 盈亏明细
          <span className="text-[12px] font-normal text-muted">
            {unit === 'day' ? '当日盈亏' : unit === 'month' ? '当月盈亏' : '当年盈亏'}
          </span>
          <span className={cn('num font-semibold', total > 0 ? 'text-bull' : total < 0 ? 'text-bear' : 'text-muted')}>
            {total >= 0 ? '+' : ''}
            {fmtMoneyComma(total)}
          </span>
        </div>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          ✕
        </button>
      </div>

      <div className="p-3">
        {isLoading && rows.length === 0 ? (
          <div className="flex h-40 items-center justify-center text-sm text-muted">加载中…</div>
        ) : rows.length === 0 ? (
          <div className="flex h-40 items-center justify-center text-sm text-muted">该期间没有持仓记录</div>
        ) : unit === 'day' ? (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <div className="rounded-input border border-border bg-base/40 p-2">
              <EChart option={holdOption} height={460} />
            </div>
            <div className="rounded-input border border-border bg-base/40 p-2">
              <TreemapChart
                items={dayItems.map((d) => ({ ...d, signed: d.value }))}
                height={460}
                colorBy="sign"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
            <div className="max-h-[460px] overflow-y-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border text-[12px] text-muted">
                    <th className="py-1.5 font-medium">股票</th>
                    <th className="py-1.5 text-right font-medium">
                      {unit === 'year' ? '当年盈亏' : '当月盈亏'}
                    </th>
                    <th className="py-1.5 text-right font-medium">占比</th>
                  </tr>
                </thead>
                <tbody>
                  {monthItems.map((r) => (
                    <tr key={r.code} className="border-b border-border/50 last:border-0">
                      <td className="py-2 text-[13px]">{r.name}</td>
                      <td className={cn('num py-2 text-right text-[13px]', profitColorClass(r.value))}>
                        {fmtMoneyComma(r.value)}
                      </td>
                      <td className="num py-2 text-right text-[13px] text-secondary">
                        {((Math.abs(r.value) / monthTotalAbs) * 100).toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rounded-input border border-border bg-base/40 p-2">
              <TreemapChart
                items={monthItems.map((r) => ({ name: r.name, value: r.value, signed: r.value }))}
                height={420}
                colorBy="sign"
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

/**
 * Top 10 横向柱状图。
 *
 * 条目从下往上排（第 1 名在最上方），柱长按 |值|，数值标在柱尾；
 * 盈利红、亏损绿、其他指标用主题色。
 */
function TopBar({
  rows,
  palette,
  tone,
  format,
  height,
  onBarClick,
}: {
  rows: Array<{ label: string; sub?: string; value: number; rawKey?: string; code?: string; tradeCount?: number }>
  palette: ChartPalette
  tone: 'profit' | 'loss' | 'neutral'
  format: (v: number) => string
  height?: number
  onBarClick?: (row: { label: string; sub?: string; value: number; rawKey?: string; code?: string; tradeCount?: number }) => void
}) {
  if (rows.length === 0) {
    return <div className="flex h-24 items-center justify-center text-[12px] text-muted">暂无数据</div>
  }
  const color = tone === 'profit' ? palette.up : tone === 'loss' ? palette.down : palette.accent
  const rev = [...rows].reverse()
  const maxAbs = Math.max(...rows.map((r) => Math.abs(r.value)), 1)
  const option: EChartsOption = {
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 4, right: 72, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' as const },
      backgroundColor: palette.axis,
      borderColor: palette.axis,
      textStyle: { color: palette.text, fontSize: 11 },
      formatter: (params: unknown) => {
        const arr = Array.isArray(params) ? params : [params]
        const idx = (arr[0] as { dataIndex?: number } | undefined)?.dataIndex ?? 0
        const r = rev[idx]
        if (!r) return ''
        return `${r.label}${r.sub ? ` ${r.sub}` : ''}<br/>${format(r.value)}`
      },
    },
    xAxis: {
      type: 'value' as const,
      show: false,
      max: maxAbs * 1.15,
    },
    yAxis: {
      type: 'category' as const,
      data: rev.map((r) => r.label),
      axisLabel: { color: palette.text, fontSize: 11 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: [
      {
        type: 'bar' as const,
        data: rev.map((r) => Math.abs(r.value)),
        barWidth: 10,
        itemStyle: { color, borderRadius: [0, 4, 4, 0] },
        label: {
          show: true,
          position: 'right' as const,
          color: palette.text,
          fontSize: 11,
          formatter: (p: { dataIndex: number }) => format(rev[p.dataIndex]?.value ?? 0),
        },
      },
    ],
  }
  return (
    <EChart
      option={option}
      height={height ?? rows.length * 30 + 20}
      onClick={
        onBarClick
          ? (params) => {
              const idx = (params as { dataIndex?: number } | undefined)?.dataIndex
              if (idx == null) return
              const row = rev[idx]
              if (row) onBarClick(row)
            }
          : undefined
      }
    />
  )
}
