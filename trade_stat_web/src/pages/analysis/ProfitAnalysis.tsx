import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Card } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { EChart } from '@/components/EChart'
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

  const periodMap = unit === 'day' ? dayQ.data : unit === 'month' ? monthQ.data : yearQ.data

  /** 按盈亏排序的日期榜（盈利最大 / 亏损最大） */
  const periodRanks = useMemo(() => {
    const entries = Object.entries(periodMap ?? {})
      .filter(([, v]) => v !== 0)
      .map(([k, v]) => ({ label: fmtPeriod(k, unit), value: v }))
    // 盈利榜只放正数、亏损榜只放负数（年份少的时候不会把亏损年份混进盈利榜）
    const profit = entries.filter((e) => e.value > 0).sort((a, b) => b.value - a.value)
    const loss = entries.filter((e) => e.value < 0).sort((a, b) => a.value - b.value)
    return { profit, loss, count: entries.length }
  }, [periodMap, unit])

  const stockRanks = useMemo(() => {
    const withCode = (statsQ.data ?? []).map((s) => ({
      label: lookupName(codeMap, s.code) || s.code,
      sub: s.code,
      profit: s.profit,
      tradeCount: s.tradeCount,
      turnover: s.turnover,
      holdDays: s.holdDays,
    }))
    const byProfitDesc = [...withCode].sort((a, b) => b.profit - a.profit)
    return {
      profitTop: byProfitDesc
        .filter((s) => s.profit > 0)
        .map((s) => ({ label: s.label, sub: s.sub, value: s.profit })),
      lossTop: [...withCode]
        .sort((a, b) => a.profit - b.profit)
        .filter((s) => s.profit < 0)
        .map((s) => ({ label: s.label, sub: s.sub, value: s.profit })),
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
  }, [statsQ.data, codeMap])

  const loading = statsQ.isLoading || (!periodMap && (dayQ.isLoading || monthQ.isLoading || yearQ.isLoading))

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
            <div className="grid grid-cols-1 gap-4 p-4 pt-2 xl:grid-cols-2">
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-secondary">盈利 Top {TOP_N}</div>
                <TopBar rows={periodRanks.profit.slice(0, TOP_N)} palette={palette} tone="profit" format={fmtShort} height={330} />
              </div>
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-secondary">亏损 Top {TOP_N}</div>
                <TopBar rows={periodRanks.loss.slice(0, TOP_N)} palette={palette} tone="loss" format={fmtShort} height={330} />
              </div>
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
                <TopBar rows={stockRanks.profitTop.slice(0, TOP_N)} palette={palette} tone="profit" format={fmtShort} height={330} />
              </div>
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-secondary">亏损 Top {TOP_N}</div>
                <TopBar rows={stockRanks.lossTop.slice(0, TOP_N)} palette={palette} tone="loss" format={fmtShort} height={330} />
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
            <RankColumn
              title={`盈利 Top 100（${Math.min(100, stockRanks.profitTop.length)}）`}
              rows={stockRanks.profitTop.slice(0, 100)}
              tone="profit"
            />
            <RankColumn
              title={`亏损 Top 100（${Math.min(100, stockRanks.lossTop.length)}）`}
              rows={stockRanks.lossTop.slice(0, 100)}
              tone="loss"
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
            <RankColumn
              title={`盈利 Top 100（${Math.min(100, periodRanks.profit.length)}）`}
              rows={periodRanks.profit.slice(0, 100)}
              tone="profit"
            />
            <RankColumn
              title={`亏损 Top 100（${Math.min(100, periodRanks.loss.length)}）`}
              rows={periodRanks.loss.slice(0, 100)}
              tone="loss"
            />
          </div>
        </Modal>
      )}
    </div>
  )
}

/** 弹窗里的纯列表（100 条用列表比柱状图更紧凑） */
function RankColumn({
  title,
  rows,
  tone,
}: {
  title: string
  rows: Array<{ label: string; value: number }>
  tone: 'profit' | 'loss'
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-2 text-[12.5px] font-medium text-secondary">{title}</div>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {rows.length === 0 ? (
          <div className="flex h-24 items-center justify-center text-[12px] text-muted">暂无数据</div>
        ) : (
          <div className="flex flex-col gap-1">
            {rows.map((r, i) => (
              <div
                key={`${r.label}-${i}`}
                className="flex items-center gap-2 rounded-input border border-border/60 bg-base/30 px-2.5 py-1"
              >
                <span className="num w-8 shrink-0 text-[11px] text-muted">{i + 1}</span>
                <span className="num min-w-0 flex-1 truncate text-[12.5px]">{r.label}</span>
                <span
                  className={cn(
                    'num shrink-0 text-[12.5px] font-medium',
                    tone === 'profit' ? 'text-bull' : 'text-bear',
                  )}
                >
                  {fmtShort(r.value)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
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
}: {
  rows: Array<{ label: string; sub?: string; value: number }>
  palette: ChartPalette
  tone: 'profit' | 'loss' | 'neutral'
  format: (v: number) => string
  height?: number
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
        barWidth: 12,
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
  return <EChart option={option} height={height ?? rows.length * 30 + 20} />
}
