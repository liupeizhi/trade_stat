import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, ChevronLeft, ChevronRight, Layers, Loader2, RefreshCw, Repeat, Search, TrendingDown, TrendingUp } from 'lucide-react'
import { api, type IndustryOverviewItem } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Card } from '@/components/ui'
import { StockChartModal } from '@/components/StockChartModal'
import { RpsRotationModal } from '@/components/RpsRotationModal'

type SortMode = 'heat' | 'pct' | 'down' | 'amount'
type StockSort = 'pct' | 'amount' | 'turnover'

const SORTS: Array<{ key: SortMode; label: string }> = [
  { key: 'heat', label: '热度' },
  { key: 'pct', label: '涨幅' },
  { key: 'down', label: '跌幅' },
  { key: 'amount', label: '成交额' },
]

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function fmtAmount(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  if (v >= 1e8) return `${(v / 1e8).toFixed(1)} 亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(0)} 万`
  return v.toFixed(0)
}

function fmtCap(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  if (v >= 1e8) return `${(v / 1e8).toFixed(1)} 亿`
  return `${(v / 1e4).toFixed(0)} 万`
}

/**
 * 行业分析（参考概念分析页面）：
 * 行业热度排行 + 市场宽度 + 领涨/领跌行业 + 选中行业的成分股，点击个股看 K 线。
 */
export default function ConceptAnalysis() {
  const qc = useQueryClient()
  // 支持从市场看板点板块带 ?code=BKxxxx 直接选中
  const [searchParams] = useSearchParams()
  const codeParam = searchParams.get('code')
  useEffect(() => {
    if (codeParam) setSelected(codeParam)
  }, [codeParam])
  const [date, setDate] = useState('')
  const [dateReady, setDateReady] = useState(false)
  const [showRps, setShowRps] = useState(false)
  const [search, setSearch] = useState('')
  const [sortMode, setSortMode] = useState<SortMode>('heat')
  const [selected, setSelected] = useState<string | null>(codeParam)
  const [stockSort, setStockSort] = useState<StockSort>('pct')
  const [page, setPage] = useState(1)
  const [chart, setChart] = useState<{ code: string; name?: string } | null>(null)

  // 先取「已有快照的日期」，默认落在最新交易日，避免一上来就请求外部接口
  const datesQuery = useQuery({
    queryKey: ['industry-dates'],
    queryFn: () => api.industryDates(120),
    staleTime: 5 * 60_000,
  })
  useEffect(() => {
    if (dateReady) return
    if (datesQuery.isSuccess || datesQuery.isError) {
      setDate(datesQuery.data?.[0] ?? '')
      setDateReady(true)
    }
  }, [dateReady, datesQuery.isSuccess, datesQuery.isError, datesQuery.data])

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['industry-overview', date],
    queryFn: () => api.industryOverview(date || null),
    staleTime: 30_000,
    enabled: dateReady,
    refetchInterval: date ? false : 60_000,
  })

  // 刷新：历史视图重读快照；「最新」视图强制回源一次并落库
  const refreshData = async () => {
    if (date) {
      refetch()
      return
    }
    try {
      const fresh = await api.industryOverview(null, true)
      qc.setQueryData(['industry-overview', date], fresh)
      qc.invalidateQueries({ queryKey: ['industry-dates'] })
    } catch {
      refetch()
    }
  }

  const industries = data?.industries ?? []

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = q ? industries.filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)) : industries
    const sorted = [...base].sort((a, b) => {
      switch (sortMode) {
        case 'pct':
          return (b.pct ?? 0) - (a.pct ?? 0)
        case 'down':
          return (a.pct ?? 0) - (b.pct ?? 0)
        case 'amount':
          return (b.amount ?? 0) - (a.amount ?? 0)
        default:
          return b.heatScore - a.heatScore
      }
    })
    return sorted.slice(0, 200)
  }, [industries, search, sortMode])

  const selectedIndustry = useMemo<IndustryOverviewItem | null>(
    () => filtered.find((c) => c.code === selected) ?? filtered[0] ?? null,
    [filtered, selected],
  )

  // 搜索/排序变化后，若选中项已不可见，自动落到第一项
  useEffect(() => {
    if (selectedIndustry && selectedIndustry.code !== selected) {
      setSelected(selectedIndustry.code)
      setPage(1)
    }
  }, [selectedIndustry, selected])

  const stocksQuery = useQuery({
    queryKey: ['industry-stocks', selectedIndustry?.code, stockSort, page],
    queryFn: () => api.industryStocks(selectedIndustry!.code, stockSort, page, 30),
    enabled: !!selectedIndustry,
    staleTime: 30_000,
  })

  const moversTop = useMemo(() => [...industries].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)).slice(0, 10), [industries])
  const moversBottom = useMemo(() => [...industries].sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0)).slice(0, 10), [industries])
  const strongest = moversTop[0]
  const weakest = moversBottom[0]
  const mostActive = useMemo(() => [...industries].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0], [industries])
  const breadth = data?.breadth
  const breadthTotal = (breadth?.up ?? 0) + (breadth?.down ?? 0) + (breadth?.flat ?? 0)

  const stocks = stocksQuery.data?.stocks ?? []
  const total = stocksQuery.data?.total ?? 0
  const maxPage = Math.max(1, Math.ceil(total / 30))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Building2 size={18} className="text-accent" /> 行业分析
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            {data?.date ?? data?.time ?? '—'} · <span className="num text-secondary">{data?.total ?? 0}</span> 个行业
            {breadth && (
              <span className="ml-3">
                上涨 <span className="num text-bull">{breadth.up}</span> / 下跌{' '}
                <span className="num text-bear">{breadth.down}</span> / 平盘{' '}
                <span className="num text-muted">{breadth.flat}</span>
              </span>
            )}
          </div>
        </div>
        <button
          onClick={() => setShowRps(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-warning/40 bg-warning/10 px-3 text-[12.5px] text-warning transition-colors hover:bg-warning/20"
        >
          <Repeat size={13} /> 涨幅RPS轮动
        </button>
        <input
          type="date"
          value={date}
          min={datesQuery.data?.slice(-1)[0] ?? undefined}
          max={datesQuery.data?.[0] ?? undefined}
          onChange={(e) => setDate(e.target.value)}
          className="num h-8 rounded-input border border-border bg-surface px-2 text-[12px] text-secondary outline-none focus:border-accent"
          title="选择交易日（无快照的日期会自动回退到最近交易日）"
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
          onClick={refreshData}
          disabled={isFetching}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} /> 刷新
        </button>
      </div>

      {data?.fallbackFrom && (
        <div className="rounded-input border border-warning/30 bg-warning/10 px-3 py-1.5 text-[11.5px] text-warning">
          所选日期 {data.fallbackFrom} 没有快照（可能是周末/节假日），已显示最近交易日 {data.date}
        </div>
      )}

      {!dateReady || isLoading ? (
        <div className="flex h-64 items-center justify-center text-sm text-muted">
          <Loader2 size={16} className="mr-2 animate-spin" /> 正在计算行业强度…
        </div>
      ) : isError ? (
        <Card className="flex h-48 flex-col items-center justify-center gap-2 text-sm text-muted">
          <div>行业数据加载失败</div>
          <button onClick={() => refetch()} className="text-[12px] text-accent hover:underline">
            重试
          </button>
        </Card>
      ) : (
        <>
          {/* 概览三卡 */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <HeroCard
              title="最强行业"
              icon={<TrendingUp size={14} className="text-bull" />}
              concept={strongest}
              tone="up"
              onSelect={(c) => setSelected(c.code)}
            />
            <HeroCard
              title="最弱行业"
              icon={<TrendingDown size={14} className="text-bear" />}
              concept={weakest}
              tone="down"
              onSelect={(c) => setSelected(c.code)}
            />
            <Card className="p-4">
              <div className="flex items-center gap-2 text-[12px] text-muted">
                <Layers size={14} className="text-accent" /> 行业宽度
              </div>
              <div className="mt-2 flex items-baseline gap-3">
                <span className="num text-[20px] font-semibold text-bull">{breadth?.up ?? 0}</span>
                <span className="text-[11px] text-muted">上涨</span>
                <span className="num text-[20px] font-semibold text-bear">{breadth?.down ?? 0}</span>
                <span className="text-[11px] text-muted">下跌</span>
                <span className="num text-[14px] text-muted">{breadth?.flat ?? 0}</span>
                <span className="text-[11px] text-muted">平</span>
              </div>
              <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-elevated">
                <div className="bg-bull/70" style={{ width: `${breadthTotal ? ((breadth?.up ?? 0) / breadthTotal) * 100 : 0}%` }} />
                <div className="bg-bear/70" style={{ width: `${breadthTotal ? ((breadth?.down ?? 0) / breadthTotal) * 100 : 0}%` }} />
                <div className="bg-border" style={{ width: `${breadthTotal ? ((breadth?.flat ?? 0) / breadthTotal) * 100 : 0}%` }} />
              </div>
              <div className="mt-2 text-[11px] text-muted">
                成交额最大：{mostActive ? `${mostActive.name} ${fmtAmount(mostActive.amount)}` : '—'}
              </div>
            </Card>
          </div>

          {/* 领涨 / 领跌行业 */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <MoverRow title="领涨行业 Top 10" items={moversTop} onSelect={setSelected} />
            <MoverRow title="领跌行业 Top 10" items={moversBottom} onSelect={setSelected} />
          </div>

          {/* 列表 + 详情 */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
            <Card className="flex max-h-[720px] flex-col p-0">
              <div className="border-b border-border p-2.5">
                <div className="relative">
                  <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索行业"
                    className="h-8 w-full rounded-input border border-border bg-elevated pl-7 pr-2 text-[12px] text-foreground outline-none placeholder:text-muted focus:border-accent"
                  />
                </div>
                <div className="mt-2 grid grid-cols-4 gap-0 overflow-hidden rounded-btn border border-border">
                  {SORTS.map((s) => (
                    <button
                      key={s.key}
                      onClick={() => setSortMode(s.key)}
                      className={cn(
                        'py-1 text-[11px] transition-colors',
                        sortMode === s.key ? 'bg-accent/15 text-accent' : 'bg-base text-muted hover:text-foreground',
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                {filtered.length === 0 ? (
                  <div className="px-3 py-10 text-center text-[12px] text-muted">
                    {industries.length === 0 ? '该日期暂无行业快照数据' : '没有匹配的行业'}
                  </div>
                ) : (
                  filtered.map((c) => {
                    const active = selectedIndustry?.code === c.code
                    return (
                      <button
                        key={c.code}
                        onClick={() => {
                          setSelected(c.code)
                          setPage(1)
                        }}
                        className={cn(
                          'flex w-full items-center gap-2 border-b border-border/40 px-2.5 py-2 text-left transition-colors last:border-b-0',
                          active ? 'bg-accent/10' : 'hover:bg-elevated/40',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className={cn('truncate text-[12px]', active ? 'text-accent' : 'text-foreground')}>
                            {c.name}
                          </div>
                          <div className="num text-[10px] text-muted">
                            涨 {c.upCount ?? '—'} · 跌 {c.downCount ?? '—'} · {fmtAmount(c.amount)}
                          </div>
                        </div>
                        <span className={cn('num shrink-0 text-[12.5px] font-medium', (c.pct ?? 0) > 0 ? 'text-bull' : (c.pct ?? 0) < 0 ? 'text-bear' : 'text-muted')}>
                          {fmtPct(c.pct)}
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            </Card>

            <Card className="p-0">
              {selectedIndustry ? (
                <>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-3 py-2.5">
                    <span className="text-[13px] font-medium">{selectedIndustry.name}</span>
                    <span className="num text-[10.5px] text-muted">{selectedIndustry.code}</span>
                    <span className={cn('num text-[15px] font-semibold', (selectedIndustry.pct ?? 0) > 0 ? 'text-bull' : (selectedIndustry.pct ?? 0) < 0 ? 'text-bear' : 'text-foreground')}>
                      {fmtPct(selectedIndustry.pct)}
                    </span>
                    <span className="text-[11px] text-muted">成交 {fmtAmount(selectedIndustry.amount)}</span>
                    <span className="text-[11px] text-muted">
                      涨 {selectedIndustry.upCount ?? '—'} / 跌 {selectedIndustry.downCount ?? '—'} / 平{' '}
                      {selectedIndustry.flatCount ?? '—'}
                    </span>
                    {selectedIndustry.leaderName && (
                      <button
                        onClick={() =>
                          selectedIndustry.leaderCode &&
                          setChart({ code: selectedIndustry.leaderCode, name: selectedIndustry.leaderName ?? undefined })
                        }
                        className="inline-flex items-center gap-1 rounded-btn border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-[11px] text-warning transition-colors hover:bg-warning/20"
                        title="点击查看领涨股 K 线"
                      >
                        领涨 {selectedIndustry.leaderName} <span className="num">{fmtPct(selectedIndustry.leaderPct)}</span>
                      </button>
                    )}
                    <span className="ml-auto text-[10.5px] text-muted">热度 {selectedIndustry.heatScore}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-3 py-2">
                    <span className="text-[11px] text-muted">成分股排序</span>
                    {(
                      [
                        { key: 'pct', label: '涨幅' },
                        { key: 'amount', label: '成交额' },
                        { key: 'turnover', label: '换手率' },
                      ] as Array<{ key: StockSort; label: string }>
                    ).map((s) => (
                      <button
                        key={s.key}
                        onClick={() => {
                          setStockSort(s.key)
                          setPage(1)
                        }}
                        className={cn(
                          'rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                          stockSort === s.key
                            ? 'border-accent/40 bg-accent/10 text-accent'
                            : 'border-border text-muted hover:text-secondary',
                        )}
                      >
                        {s.label}
                      </button>
                    ))}
                    <span className="ml-auto num text-[11px] text-muted">
                      共 {total} 只 · {page}/{maxPage}
                    </span>
                  </div>

                  {stocksQuery.isLoading ? (
                    <div className="flex h-64 items-center justify-center text-[12px] text-muted">加载成分股…</div>
                  ) : stocks.length === 0 ? (
                    <div className="flex h-64 flex-col items-center justify-center gap-2 text-[12px] text-muted">
                      <div>暂无成分股数据（行情接口可能限流）</div>
                      <button
                        onClick={() => stocksQuery.refetch()}
                        className="text-[11.5px] text-accent hover:underline"
                      >
                        重新加载
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-auto">
                      <table className="w-full text-[11.5px]">
                        <thead className="bg-surface">
                          <tr className="text-[10.5px] text-muted">
                            <th className="px-3 py-1.5 text-left font-normal">股票</th>
                            <th className="px-2 py-1.5 text-right font-normal">现价</th>
                            <th className="px-2 py-1.5 text-right font-normal">涨跌幅</th>
                            <th className="px-2 py-1.5 text-right font-normal">成交额</th>
                            <th className="px-2 py-1.5 text-right font-normal">换手率</th>
                            <th className="px-2 py-1.5 text-right font-normal">量比</th>
                            <th className="px-3 py-1.5 text-right font-normal">流通市值</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stocks.map((s) => (
                            <tr
                              key={s.code}
                              onClick={() => setChart({ code: s.code, name: s.name })}
                              className="cursor-pointer border-t border-border/40 hover:bg-elevated/40"
                            >
                              <td className="px-3 py-1.5">
                                <span className="text-foreground">{s.name}</span>
                                <span className="num ml-1 text-[10px] text-muted">{s.code}</span>
                              </td>
                              <td className={cn('num px-2 py-1.5 text-right', s.pct > 0 ? 'text-bull' : s.pct < 0 ? 'text-bear' : 'text-foreground')}>
                                {s.price.toFixed(2)}
                              </td>
                              <td className={cn('num px-2 py-1.5 text-right', s.pct > 0 ? 'text-bull' : s.pct < 0 ? 'text-bear' : 'text-muted')}>
                                {fmtPct(s.pct)}
                              </td>
                              <td className="num px-2 py-1.5 text-right text-secondary">{fmtAmount(s.amount)}</td>
                              <td className="num px-2 py-1.5 text-right text-secondary">
                                {Number.isFinite(s.turnoverRate) ? `${s.turnoverRate.toFixed(2)}%` : '—'}
                              </td>
                              <td className="num px-2 py-1.5 text-right text-secondary">
                                {Number.isFinite(s.volRatio) ? s.volRatio.toFixed(2) : '—'}
                              </td>
                              <td className="num px-3 py-1.5 text-right text-secondary">{fmtCap(s.floatCap)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 border-t border-border/60 px-3 py-2 text-[11px] text-muted">
                    <button
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page <= 1}
                      className="inline-flex h-6 items-center rounded-btn border border-border px-1.5 transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-40"
                    >
                      <ChevronLeft size={12} />
                    </button>
                    <span className="num">
                      {page} / {maxPage}
                    </span>
                    <button
                      onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
                      disabled={page >= maxPage}
                      className="inline-flex h-6 items-center rounded-btn border border-border px-1.5 transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-40"
                    >
                      <ChevronRight size={12} />
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex h-64 items-center justify-center text-[12px] text-muted">请选择一个行业</div>
              )}
            </Card>
          </div>
        </>
      )}

      {chart && <StockChartModal code={chart.code} name={chart.name} onClose={() => setChart(null)} />}
      {showRps && <RpsRotationModal kind="industry" onClose={() => setShowRps(false)} />}
    </div>
  )
}

function HeroCard({
  title,
  icon,
  concept,
  tone,
  onSelect,
}: {
  title: string
  icon: React.ReactNode
  concept?: IndustryOverviewItem
  tone: 'up' | 'down'
  onSelect: (c: IndustryOverviewItem) => void
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-[12px] text-muted">
        {icon} {title}
      </div>
      {concept ? (
        <button onClick={() => onSelect(concept)} className="mt-2 block w-full text-left">
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-medium text-foreground">{concept.name}</span>
            <span className={cn('num text-[16px] font-semibold', tone === 'up' ? 'text-bull' : 'text-bear')}>
              {fmtPct(concept.pct)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-muted">
            涨 {concept.upCount ?? '—'} / 跌 {concept.downCount ?? '—'} · 成交 {fmtAmount(concept.amount)}
          </div>
          {concept.leaderName && (
            <div className="mt-0.5 text-[11px] text-muted">
              领涨 {concept.leaderName} <span className="num">{fmtPct(concept.leaderPct)}</span>
            </div>
          )}
        </button>
      ) : (
        <div className="mt-2 text-[12px] text-muted">—</div>
      )}
    </Card>
  )
}

function MoverRow({
  title,
  items,
  onSelect,
}: {
  title: string
  items: IndustryOverviewItem[]
  onSelect: (code: string) => void
}) {
  return (
    <Card className="p-3">
      <div className="mb-1.5 text-[12px] text-muted">{title}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((c) => (
          <button
            key={c.code}
            onClick={() => onSelect(c.code)}
            className="inline-flex items-center gap-1 rounded-btn border border-border/60 bg-elevated/20 px-1.5 py-0.5 text-[11px] text-secondary transition-colors hover:border-accent/40 hover:text-foreground"
          >
            {c.name}
            <span className={cn('num', (c.pct ?? 0) > 0 ? 'text-bull' : (c.pct ?? 0) < 0 ? 'text-bear' : 'text-muted')}>
              {fmtPct(c.pct)}
            </span>
          </button>
        ))}
      </div>
    </Card>
  )
}
