import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Flame, Loader2, RefreshCw } from 'lucide-react'
import { api, type LimitLadderStock } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Card } from '@/components/ui'
import { StockChartModal } from '@/components/StockChartModal'

type Direction = 'up' | 'down'
type StatusKey = 'limit_up' | 'broken' | 'failed' | 'limit_down' | 'recovery'

const BOARD_TYPES = ['主板', '创业板', '科创板', '北交所'] as const

const STATUS_META: Record<StatusKey, { label: string; cls: string }> = {
  limit_up: { label: '涨停', cls: 'border-bull/40 bg-bull/10 text-bull' },
  broken: { label: '炸板', cls: 'border-warning/40 bg-warning/10 text-warning' },
  failed: { label: '断板', cls: 'border-border bg-elevated text-muted' },
  limit_down: { label: '跌停', cls: 'border-bear/40 bg-bear/10 text-bear' },
  recovery: { label: '翘板', cls: 'border-accent/40 bg-accent/10 text-accent' },
}

function fmtMoney(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`
  return `${(v / 1e4).toFixed(0)} 万`
}

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function stockStatus(s: LimitLadderStock, direction: Direction): StatusKey {
  if (s.status) return s.status as StatusKey
  return direction === 'down' ? 'limit_down' : 'limit_up'
}

/**
 * 连板梯队（参考 tick-stock-panel /limit-ladder 的核心能力）：
 * 按连板数分组展示 涨停/炸板/断板（或 跌停/翘板/止跌），点击个股打开 K 线。
 */
export default function LimitLadder() {
  const [direction, setDirection] = useState<Direction>('up')
  const [date, setDate] = useState('')
  const [statuses, setStatuses] = useState<Set<StatusKey>>(
    new Set<StatusKey>(['limit_up', 'broken', 'failed']),
  )
  const [boards, setBoards] = useState<Set<string>>(new Set(BOARD_TYPES))
  const [industry, setIndustry] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set())
  const [chart, setChart] = useState<{ code: string; name?: string } | null>(null)

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['limit-ladder', date, direction],
    queryFn: () => api.limitLadder(date || null, direction),
    staleTime: 30_000,
  })

  // 切换方向时重置状态筛选
  useEffect(() => {
    setStatuses(
      direction === 'up'
        ? new Set<StatusKey>(['limit_up', 'broken', 'failed'])
        : new Set<StatusKey>(['limit_down', 'recovery', 'failed']),
    )
    setIndustry(null)
    setCollapsed(new Set())
  }, [direction])

  const allStocks = useMemo(
    () => (data?.tiers ?? []).flatMap((t) => t.stocks),
    [data],
  )

  const statusCounts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const s of allStocks) {
      const st = stockStatus(s, direction)
      map[st] = (map[st] ?? 0) + 1
    }
    return map
  }, [allStocks, direction])

  const industries = useMemo(() => {
    const map = new Map<string, number>()
    for (const s of allStocks) {
      if (!s.industry) continue
      if (!statuses.has(stockStatus(s, direction))) continue
      if (!boards.has(s.boardType ?? '主板')) continue
      map.set(s.industry, (map.get(s.industry) ?? 0) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
  }, [allStocks, statuses, boards, direction])

  const filteredTiers = useMemo(() => {
    if (!data) return []
    return data.tiers
      .map((t) => ({
        ...t,
        stocks: t.stocks.filter((s) => {
          if (!statuses.has(stockStatus(s, direction))) return false
          if (!boards.has(s.boardType ?? '主板')) return false
          if (industry && s.industry !== industry) return false
          return true
        }),
      }))
      .filter((t) => t.stocks.length > 0)
  }, [data, statuses, boards, industry, direction])

  const toggleSet = <T,>(set: Set<T>, v: T, apply: (s: Set<T>) => void) => {
    const next = new Set(set)
    if (next.has(v)) next.delete(v)
    else next.add(v)
    apply(next)
  }

  const statusKeys: StatusKey[] =
    direction === 'up' ? ['limit_up', 'broken', 'failed'] : ['limit_down', 'recovery', 'failed']

  const total = filteredTiers.reduce((n, t) => n + t.stocks.length, 0)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Flame size={18} className="text-bull" />
            {direction === 'up' ? '连板梯队' : '连跌梯队'}
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            按连板数分组 · {direction === 'up' ? '涨停 / 炸板 / 断板' : '跌停 / 翘板 / 止跌'} · 数据日期{' '}
            <span className="num text-secondary">{data?.date ?? '—'}</span>
            {data && (
              <span className="ml-2">
                涨停 <span className="num text-bull">{data.counts.up}</span> / 跌停{' '}
                <span className="num text-bear">{data.counts.down}</span>
              </span>
            )}
          </div>
        </div>

        {/* 涨停 / 跌停切换 */}
        <div className="flex items-center rounded-btn border border-border p-0.5">
          <button
            onClick={() => setDirection('up')}
            className={cn(
              'rounded-[5px] px-2.5 py-1 text-[12px] transition-colors',
              direction === 'up' ? 'bg-bull/15 text-bull' : 'text-secondary hover:text-foreground',
            )}
          >
            涨停 <span className="num">{data?.counts.up ?? 0}</span>
          </button>
          <button
            onClick={() => setDirection('down')}
            className={cn(
              'rounded-[5px] px-2.5 py-1 text-[12px] transition-colors',
              direction === 'down' ? 'bg-bear/15 text-bear' : 'text-secondary hover:text-foreground',
            )}
          >
            跌停 <span className="num">{data?.counts.down ?? 0}</span>
          </button>
        </div>

        <input
          type="date"
          value={date}
          max={data?.latestDate}
          onChange={(e) => {
            setDate(e.target.value)
            setIndustry(null)
            setCollapsed(new Set())
          }}
          className="num h-8 rounded-input border border-border bg-surface px-2 text-[12px] text-secondary outline-none focus:border-accent"
          title="免费行情接口只保留最近约一个月的历史"
        />
        {date && (
          <button
            onClick={() => setDate('')}
            className="h-8 rounded-btn border border-border px-2.5 text-[12px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
          >
            最新
          </button>
        )}
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} /> 刷新
        </button>
      </div>

      {/* 状态 + 板块筛选 */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11.5px] text-muted">状态</span>
          {statusKeys.map((k) => {
            const meta = STATUS_META[k]
            const on = statuses.has(k)
            const count = k === 'broken' && direction === 'up'
              ? data?.brokenCount ?? statusCounts[k] ?? 0
              : k === 'failed'
                ? data?.failedCount ?? statusCounts[k] ?? 0
                : statusCounts[k] ?? 0
            return (
              <button
                key={k}
                onClick={() => toggleSet(statuses, k, setStatuses)}
                className={cn(
                  'rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                  on ? meta.cls : 'border-border text-muted hover:text-secondary',
                )}
              >
                {meta.label} <span className="num opacity-80">{count}</span>
              </button>
            )
          })}
          <span className="mx-2 h-3 w-px bg-border" />
          <span className="mr-1 text-[11.5px] text-muted">板块</span>
          {BOARD_TYPES.map((b) => (
            <button
              key={b}
              onClick={() => toggleSet(boards, b, setBoards)}
              className={cn(
                'rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                boards.has(b)
                  ? 'border-accent/40 bg-accent/10 text-accent'
                  : 'border-border text-muted hover:text-secondary',
              )}
            >
              {b}
            </button>
          ))}
          <span className="ml-auto num text-[11px] text-muted">
            共 {total} 只 · {filteredTiers.length} 个梯队
          </span>
        </div>

        {industries.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
            <span className="mr-1 text-[11.5px] text-muted">行业</span>
            {industries.map(([name, count]) => (
              <button
                key={name}
                onClick={() => setIndustry((cur) => (cur === name ? null : name))}
                className={cn(
                  'rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                  industry === name
                    ? 'border-warning/40 bg-warning/10 text-warning'
                    : 'border-border text-muted hover:text-secondary',
                )}
              >
                {name} <span className="num opacity-80">{count}</span>
              </button>
            ))}
          </div>
        )}
      </Card>

      {isLoading ? (
        <div className="flex h-64 items-center justify-center text-sm text-muted">
          <Loader2 size={16} className="mr-2 animate-spin" /> 加载中…
        </div>
      ) : isError ? (
        <Card className="flex h-48 flex-col items-center justify-center gap-2 text-sm text-muted">
          <div>连板数据加载失败</div>
          <button onClick={() => refetch()} className="text-[12px] text-accent hover:underline">
            重试
          </button>
        </Card>
      ) : filteredTiers.length === 0 ? (
        <Card className="flex h-48 flex-col items-center justify-center gap-1 text-sm text-muted">
          <div>该日期没有符合条件的梯队数据</div>
          <div className="text-[12px]">免费接口只保留最近约一个月；可尝试切换日期或放宽筛选</div>
        </Card>
      ) : (
        <div className="flex flex-col gap-2">
          {filteredTiers.map((t) => {
            const isCollapsed = collapsed.has(t.boards)
            const counts = t.stocks.reduce<Record<string, number>>((m, s) => {
              const k = stockStatus(s, direction)
              m[k] = (m[k] ?? 0) + 1
              return m
            }, {})
            return (
              <Card key={t.boards} className="overflow-hidden p-0">
                <button
                  onClick={() =>
                    setCollapsed((s) => {
                      const next = new Set(s)
                      if (next.has(t.boards)) next.delete(t.boards)
                      else next.add(t.boards)
                      return next
                    })
                  }
                  className="flex w-full items-center gap-2 border-b border-border/60 px-3 py-2 text-left transition-colors hover:bg-elevated/30"
                >
                  {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  <Flame
                    size={14}
                    className={cn(
                      t.boards >= 5 ? 'text-bull' : t.boards >= 3 ? 'text-warning' : 'text-muted',
                    )}
                  />
                  <span
                    className={cn(
                      'num text-[13px] font-semibold',
                      t.boards >= 5 ? 'text-bull' : t.boards >= 3 ? 'text-warning' : 'text-foreground',
                    )}
                  >
                    {t.label}
                  </span>
                  <span className="num text-[11.5px] text-muted">{t.stocks.length} 只</span>
                  <span className="ml-auto flex items-center gap-2 text-[10.5px]">
                    {statusKeys.map((k) =>
                      counts[k] ? (
                        <span key={k} className={STATUS_META[k].cls.split(' ').filter((c) => c.startsWith('text-')).join(' ')}>
                          {STATUS_META[k].label} {counts[k]}
                        </span>
                      ) : null,
                    )}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="grid grid-cols-1 gap-2 p-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {t.stocks.map((s) => (
                      <StockCard
                        key={`${s.code}-${s.status}`}
                        stock={s}
                        direction={direction}
                        onClick={() => setChart({ code: s.code, name: s.name ?? undefined })}
                      />
                    ))}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {chart && (
        <StockChartModal code={chart.code} name={chart.name} onClose={() => setChart(null)} />
      )}
    </div>
  )
}

function StockCard({
  stock,
  direction,
  onClick,
}: {
  stock: LimitLadderStock
  direction: Direction
  onClick: () => void
}) {
  const status = stockStatus(stock, direction)
  const meta = STATUS_META[status]
  const up = (stock.changePct ?? 0) >= 0
  return (
    <button
      onClick={onClick}
      className="group rounded-input border border-border/60 bg-elevated/20 p-2.5 text-left transition-colors hover:border-accent/40 hover:bg-elevated/50"
      title="点击查看 K 线"
    >
      <div className="flex items-center gap-2">
        <span className="truncate text-[12.5px] font-medium text-foreground">{stock.name}</span>
        <span className="num shrink-0 text-[10.5px] text-muted">{stock.code}</span>
        <span className={cn('ml-auto shrink-0 rounded-btn border px-1.5 py-0.5 text-[10px]', meta.cls)}>
          {meta.label}
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span
          className={cn(
            'num text-[15px] font-semibold',
            (stock.changePct ?? 0) > 0 ? 'text-bull' : (stock.changePct ?? 0) < 0 ? 'text-bear' : 'text-foreground',
          )}
        >
          {stock.price != null ? stock.price.toFixed(2) : '—'}
        </span>
        <span className={cn('num text-[11.5px]', up ? 'text-bull' : 'text-bear')}>
          {fmtPct(stock.changePct)}
        </span>
        <span className="num ml-auto text-[11px] text-secondary">{stock.boards} 板</span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-muted">
        {stock.ztDays != null && stock.ztCount != null && stock.ztCount > 0 && (
          <span>
            {stock.ztDays}天{stock.ztCount}板
          </span>
        )}
        {stock.sealFund != null && stock.sealFund > 0 && <span>封单 {fmtMoney(stock.sealFund)}</span>}
        {stock.firstSealTime && <span>首封 {stock.firstSealTime}</span>}
        {(stock.brokenTimes ?? 0) > 0 && <span>炸板 {stock.brokenTimes} 次</span>}
        {stock.industry && <span className="text-warning/80">{stock.industry}</span>}
        {stock.boardType && <span>{stock.boardType}</span>}
      </div>
    </button>
  )
}
