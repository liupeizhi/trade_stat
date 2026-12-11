import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { profitColorClass } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Card } from '@/components/ui'
import { cn } from '@/lib/cn'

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
  const today = dayjs().format('YYYY-MM-DD')
  const [unit, setUnit] = useState<Unit>('day')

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
    const profit = entries.filter((e) => e.value > 0).sort((a, b) => b.value - a.value).slice(0, TOP_N)
    const loss = entries.filter((e) => e.value < 0).sort((a, b) => a.value - b.value).slice(0, TOP_N)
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
      profitTop: byProfitDesc.filter((s) => s.profit > 0).slice(0, TOP_N).map((s) => ({ label: s.label, sub: s.sub, value: s.profit })),
      lossTop: [...withCode]
        .sort((a, b) => a.profit - b.profit)
        .filter((s) => s.profit < 0)
        .slice(0, TOP_N)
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
            }
          >
            <div className="grid grid-cols-1 gap-4 p-4 pt-2 xl:grid-cols-2">
              <RankList title={`盈利 Top ${TOP_N}`} rows={periodRanks.profit} format={fmtShort} tone="profit" />
              <RankList title={`亏损 Top ${TOP_N}`} rows={periodRanks.loss} format={fmtShort} tone="loss" />
            </div>
          </Card>

          {/* 股票盈亏 */}
          <Card className="p-0" title="盈亏最大的股票">
            <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-2">
              <RankList title={`盈利 Top ${TOP_N}`} rows={stockRanks.profitTop} format={fmtShort} tone="profit" />
              <RankList title={`亏损 Top ${TOP_N}`} rows={stockRanks.lossTop} format={fmtShort} tone="loss" />
            </div>
          </Card>

          {/* 操作次数 / 持股时长 / 交易流水 */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="p-0" title="操作次数最多">
              <div className="p-4">
                <RankList rows={stockRanks.tradeCount} format={(v) => `${v} 次`} tone="neutral" compact />
              </div>
            </Card>
            <Card className="p-0" title="持股时长最长">
              <div className="p-4">
                <RankList rows={stockRanks.holdDays} format={(v) => `${v} 天`} tone="neutral" compact />
              </div>
            </Card>
            <Card className="p-0" title="交易流水最大">
              <div className="p-4">
                <RankList rows={stockRanks.turnover} format={(v) => `¥${fmtShort(v)}`} tone="neutral" compact />
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * 榜单：名次 + 名称/代码 + 数值。
 *
 * tone=profit 只把正数染红，tone=loss 只把负数染绿，neutral 用普通文字色。
 */
function RankList({
  title,
  rows,
  format,
  tone,
  compact = false,
}: {
  title?: string
  rows: Array<{ label: string; sub?: string; value: number }>
  format: (v: number) => string
  tone: 'profit' | 'loss' | 'neutral'
  compact?: boolean
}) {
  return (
    <div className="min-w-0">
      {title && <div className="mb-2 text-[12.5px] font-medium text-secondary">{title}</div>}
      {rows.length === 0 ? (
        <div className="flex h-24 items-center justify-center text-[12px] text-muted">暂无数据</div>
      ) : (
        <div className={cn('flex flex-col', compact ? 'gap-1' : 'gap-1.5')}>
          {rows.map((r, i) => {
            const toneClass =
              tone === 'profit'
                ? profitColorClass(r.value)
                : tone === 'loss'
                  ? profitColorClass(r.value)
                  : 'text-foreground'
            return (
              <div
                key={`${r.label}-${i}`}
                className="flex items-center gap-2 rounded-input border border-border/60 bg-base/30 px-2.5 py-1.5"
              >
                <span
                  className={cn(
                    'num flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px]',
                    i < 3 ? 'bg-accent/15 text-accent' : 'bg-elevated text-muted',
                  )}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12.5px]">
                  {r.label}
                  {r.sub && <span className="num ml-1.5 text-[11px] text-muted">{r.sub}</span>}
                </span>
                <span className={cn('num shrink-0 text-[12.5px] font-medium', toneClass)}>{format(r.value)}</span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
