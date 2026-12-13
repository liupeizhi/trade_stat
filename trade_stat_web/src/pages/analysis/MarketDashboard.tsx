import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, LayoutDashboard, RefreshCw, Settings2, X } from 'lucide-react'
import { api, type DashboardLayoutItem, type MarketDashboardData } from '@/lib/api'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { PageLoading } from '@/components/PageLoading'

const WIDGETS: Array<{ i: string; label: string; defaultW: number }> = [
  { i: 'indices', label: '指数行情', defaultW: 12 },
  { i: 'kpi', label: '大盘指标', defaultW: 12 },
  { i: 'breadth', label: '涨跌分布', defaultW: 6 },
  { i: 'limit', label: '涨跌停 / 连板', defaultW: 6 },
  { i: 'concept', label: '概念热度', defaultW: 12 },
]

const W_CLASS: Record<number, string> = {
  4: 'md:col-span-4',
  6: 'md:col-span-6',
  8: 'md:col-span-8',
  12: 'md:col-span-12',
}

function localDay(offsetDays: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function fmtAmount(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)} 万亿`
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`
  return `${(v / 1e4).toFixed(0)} 万`
}

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

/** 市场看板：指数 / 涨跌分布 / 涨跌停与连板 / 成交额 / 概念热度，布局可自定义 */
export default function MarketDashboard() {
  const qc = useQueryClient()
  const [date, setDate] = useState('')
  const [dateReady, setDateReady] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<DashboardLayoutItem[]>([])

  const datesQuery = useQuery({
    queryKey: ['market-dashboard-dates'],
    queryFn: () => api.marketDashboardDates(120),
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
    queryKey: ['market-dashboard', date],
    queryFn: () => api.marketDashboard(date || null),
    enabled: dateReady,
    staleTime: 60_000,
    refetchInterval: date ? false : 120_000,
  })

  const layoutQuery = useQuery({
    queryKey: ['market-dashboard-layout'],
    queryFn: api.marketDashboardLayout,
    staleTime: 60_000,
  })

  const layout = useMemo(() => {
    const saved = layoutQuery.data
    if (saved && saved.length) {
      return saved
    }
    return WIDGETS.map((w) => ({ i: w.i, w: w.defaultW }))
  }, [layoutQuery.data])

  const refreshData = async () => {
    if (date) {
      refetch()
      return
    }
    try {
      const fresh = await api.marketDashboard(null, true)
      qc.setQueryData(['market-dashboard', date], fresh)
      qc.invalidateQueries({ queryKey: ['market-dashboard-dates'] })
    } catch (e) {
      toast(e instanceof Error ? e.message : '刷新失败', 'error')
    }
  }

  const maxSelectable = localDay(0)
  const minSelectable = localDay(-180)

  const openEditor = () => {
    setDraft(layout.map((x) => ({ ...x })))
    setEditing(true)
  }

  const saveEditor = async () => {
    try {
      await api.saveMarketDashboardLayout(draft)
      qc.invalidateQueries({ queryKey: ['market-dashboard-layout'] })
      setEditing(false)
      toast('布局已保存', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存失败', 'error')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <LayoutDashboard size={18} className="text-accent" /> 市场看板
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            {data?.date ?? '—'} {data?.time ? `· ${data.time}` : ''} · 默认最新交易日 · 已存{' '}
            {datesQuery.data?.length ?? 0} 个交易日，可回看历史
          </div>
        </div>
        <input
          type="date"
          value={date}
          min={minSelectable}
          max={maxSelectable}
          onChange={(e) => setDate(e.target.value)}
          className="num h-8 rounded-input border border-border bg-surface px-2 text-[12px] text-secondary outline-none focus:border-accent"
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
        <button
          onClick={openEditor}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
        >
          <Settings2 size={13} /> 自定义布局
        </button>
      </div>

      {!dateReady || isLoading ? (
        <PageLoading />
      ) : isError ? (
        <Card className="flex h-48 flex-col items-center justify-center gap-2 text-sm text-muted">
          <div>市场看板加载失败</div>
          <button onClick={() => refetch()} className="text-[12px] text-accent hover:underline">
            重试
          </button>
        </Card>
      ) : data?.empty ? (
        <Card className="flex h-48 flex-col items-center justify-center gap-1 text-sm text-muted">
          <div>{data.message ?? '该日期暂无快照'}</div>
          <div className="text-[12px]">市场看板每个交易日 15:40 生成快照</div>
        </Card>
      ) : data ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          {layout.map((item) => {
            const cls = W_CLASS[item.w] ?? 'md:col-span-12'
            if (item.i === 'indices') return <IndexWidget key={item.i} className={cls} data={data} />
            if (item.i === 'kpi') return <KpiWidget key={item.i} className={cls} data={data} />
            if (item.i === 'breadth') return <BreadthWidget key={item.i} className={cls} data={data} />
            if (item.i === 'limit') return <LimitWidget key={item.i} className={cls} data={data} />
            if (item.i === 'concept') return <ConceptWidget key={item.i} className={cls} data={data} />
            return null
          })}
        </div>
      ) : null}

      {editing && (
        <Modal
          onClose={() => setEditing(false)}
          ariaLabel="自定义布局"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[520px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <Settings2 size={14} className="text-accent" />
            <span className="text-sm font-medium">自定义布局</span>
            <button
              onClick={() => setEditing(false)}
              aria-label="关闭"
              className="ml-auto rounded p-1 text-muted hover:bg-elevated hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            {draft.map((item, idx) => {
              const meta = WIDGETS.find((w) => w.i === item.i)
              return (
                <div key={item.i} className="mb-2 flex flex-wrap items-center gap-2 rounded-input border border-border/60 px-2.5 py-2">
                  <span className="min-w-[100px] flex-1 text-[12.5px]">{meta?.label ?? item.i}</span>
                  <div className="flex items-center rounded-btn border border-border p-0.5">
                    {[4, 6, 8, 12].map((w) => (
                      <button
                        key={w}
                        onClick={() =>
                          setDraft((d) => d.map((x, i) => (i === idx ? { ...x, w } : x)))
                        }
                        className={cn(
                          'rounded-[4px] px-1.5 py-0.5 text-[10.5px] transition-colors',
                          item.w === w ? 'bg-accent/15 text-accent' : 'text-muted hover:text-foreground',
                        )}
                      >
                        {w === 12 ? '整行' : w === 6 ? '半行' : `${w}列`}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setDraft((d) => move(d, idx, -1))}
                    disabled={idx === 0}
                    className="rounded p-1 text-muted hover:text-foreground disabled:opacity-30"
                    title="上移"
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    onClick={() => setDraft((d) => move(d, idx, 1))}
                    disabled={idx === draft.length - 1}
                    className="rounded p-1 text-muted hover:text-foreground disabled:opacity-30"
                    title="下移"
                  >
                    <ChevronDown size={13} />
                  </button>
                  <button
                    onClick={() => setDraft((d) => d.filter((x) => x.i !== item.i))}
                    className="rounded p-1 text-muted hover:text-danger"
                    title="隐藏"
                  >
                    <X size={13} />
                  </button>
                </div>
              )
            })}

            {WIDGETS.filter((w) => !draft.some((d) => d.i === w.i)).length > 0 && (
              <div className="mt-3 border-t border-border/60 pt-2">
                <div className="mb-1.5 text-[11px] text-muted">已隐藏的组件（点击添加）</div>
                <div className="flex flex-wrap gap-1.5">
                  {WIDGETS.filter((w) => !draft.some((d) => d.i === w.i)).map((w) => (
                    <button
                      key={w.i}
                      onClick={() => setDraft((d) => [...d, { i: w.i, w: w.defaultW }])}
                      className="rounded-btn border border-border px-2 py-0.5 text-[11.5px] text-secondary hover:bg-elevated hover:text-foreground"
                    >
                      + {w.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between border-t border-border px-4 py-3">
            <button
              onClick={async () => {
                await api.resetMarketDashboardLayout()
                qc.invalidateQueries({ queryKey: ['market-dashboard-layout'] })
                setEditing(false)
                toast('已恢复默认布局', 'success')
              }}
              className="text-[12px] text-muted hover:text-foreground"
            >
              恢复默认
            </button>
            <div className="flex gap-2">
              <button
                onClick={() => setEditing(false)}
                className="rounded-btn border border-border px-3 py-1.5 text-[12.5px] text-secondary hover:bg-elevated"
              >
                取消
              </button>
              <button
                onClick={saveEditor}
                className="rounded-btn bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent/90"
              >
                保存布局
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function move<T>(list: T[], idx: number, delta: number): T[] {
  const to = idx + delta
  if (to < 0 || to >= list.length) return list
  const next = [...list]
  const [item] = next.splice(idx, 1)
  next.splice(to, 0, item)
  return next
}

function WidgetShell({ className, title, extra, children }: { className: string; title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className={cn('p-0', className)}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-[12.5px] font-medium">{title}</span>
        {extra && <span className="ml-auto text-[11px] text-muted">{extra}</span>}
      </div>
      <div className="p-3">{children}</div>
    </Card>
  )
}

function IndexWidget({ className, data }: { className: string; data: MarketDashboardData }) {
  const list = data.indices ?? []
  return (
    <Card className={cn('p-0', className)}>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card bg-border md:grid-cols-4">
        {list.map((it) => (
          <div key={it.code} className="bg-surface px-3 py-2.5">
            <div className="flex items-baseline gap-2">
              <span className="text-[12px] text-secondary">{it.name}</span>
              <span className={cn('num ml-auto text-[15px] font-semibold', it.pct > 0 ? 'text-bull' : it.pct < 0 ? 'text-bear' : 'text-foreground')}>
                {it.price?.toFixed(2)}
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-muted">
              <span className={cn('num', it.pct > 0 ? 'text-bull' : it.pct < 0 ? 'text-bear' : 'text-muted')}>
                {fmtPct(it.pct)}
              </span>
              <span className="num">成交 {fmtAmount(it.amount)}</span>
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

function KpiWidget({ className, data }: { className: string; data: MarketDashboardData }) {
  const b = data.breadth
  const l = data.limit
  const items = [
    {
      label: '个股涨 / 平 / 跌',
      value: (
        <>
          <span className="text-bull">{b?.up ?? '—'}</span>
          <span className="text-muted">/</span>
          <span className="text-muted">{b?.flat ?? '—'}</span>
          <span className="text-muted">/</span>
          <span className="text-bear">{b?.down ?? '—'}</span>
        </>
      ),
      sub: `上涨率 ${b?.upPct ?? 0}%`,
    },
    {
      label: '强势 / 弱势',
      value: (
        <>
          <span className="text-bull">{b?.strongUp ?? 0}</span>
          <span className="text-muted">/</span>
          <span className="text-bear">{b?.strongDown ?? 0}</span>
        </>
      ),
      sub: '涨跌 ≥3%',
    },
    {
      label: '涨停 / 跌停',
      value: (
        <>
          <span className="text-bull">{l?.up ?? 0}</span>
          <span className="text-muted">/</span>
          <span className="text-bear">{l?.down ?? 0}</span>
        </>
      ),
      sub: `炸板 ${l?.broken ?? 0}`,
    },
    { label: '最高连板', value: `${l?.maxBoards ?? 0} 板`, sub: `梯队 ${l?.tiers?.length ?? 0}` },
    { label: '两市成交额', value: fmtAmount(data.amount?.total), sub: `均额 ${fmtAmount(data.amount?.avg)}` },
  ]
  return (
    <Card className={cn('p-3', className)}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-5">
        {items.map((it) => (
          <div key={it.label}>
            <div className="text-[10.5px] text-muted">{it.label}</div>
            <div className="num mt-0.5 text-[16px] font-semibold leading-none">{it.value}</div>
            <div className="mt-0.5 text-[10px] text-muted">{it.sub}</div>
          </div>
        ))}
      </div>
    </Card>
  )
}

function BreadthWidget({ className, data }: { className: string; data: MarketDashboardData }) {
  const dist = data.breadth?.distribution ?? []
  const max = Math.max(1, ...dist.map((d) => d.count))
  return (
    <WidgetShell className={className} title="涨跌分布" extra={`${data.breadth?.count ?? 0} 只`}>
      <div className="flex h-full flex-col justify-center gap-1.5">
        {dist.map((d) => {
          const negative = d.label.startsWith('-') || d.label.startsWith('≤')
          const zero = d.label === '0'
          return (
            <div key={d.label} className="flex items-center gap-2 text-[11px]">
              <span className="num w-[52px] shrink-0 text-right text-muted">{d.label}</span>
              <div className="h-3 flex-1 overflow-hidden rounded-sm bg-elevated/40">
                <div
                  className={cn('h-full', zero ? 'bg-muted/40' : negative ? 'bg-bear/70' : 'bg-bull/70')}
                  style={{ width: `${(d.count / max) * 100}%` }}
                />
              </div>
              <span className="num w-10 shrink-0 text-right text-secondary">{d.count}</span>
            </div>
          )
        })}
      </div>
    </WidgetShell>
  )
}

function LimitWidget({ className, data }: { className: string; data: MarketDashboardData }) {
  const tiers = data.limit?.tiers ?? []
  const max = Math.max(1, ...tiers.map((t) => t.count))
  return (
    <WidgetShell
      className={className}
      title="涨跌停 / 连板梯队"
      extra={`涨停 ${data.limit?.up ?? 0} · 炸板 ${data.limit?.broken ?? 0} · 跌停 ${data.limit?.down ?? 0}`}
    >
      {tiers.length === 0 ? (
        <div className="flex h-32 items-center justify-center text-[12px] text-muted">暂无连板数据</div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {tiers.map((t) => (
            <div key={t.boards} className="flex items-center gap-2 text-[11px]">
              <span className="w-[46px] shrink-0 text-right text-muted">{t.label}</span>
              <div className="h-3 flex-1 overflow-hidden rounded-sm bg-elevated/40">
                <div
                  className={cn('h-full', t.boards >= 5 ? 'bg-bull/80' : t.boards >= 3 ? 'bg-warning/70' : 'bg-accent/60')}
                  style={{ width: `${(t.count / max) * 100}%` }}
                />
              </div>
              <span className="num w-8 shrink-0 text-right text-secondary">{t.count}</span>
            </div>
          ))}
        </div>
      )}
    </WidgetShell>
  )
}

function ConceptWidget({ className, data }: { className: string; data: MarketDashboardData }) {
  const list = data.concepts ?? []
  return (
    <WidgetShell className={className} title="概念热度 Top 10" extra={data.conceptDay ?? ''}>
      {list.length === 0 ? (
        <div className="flex h-24 items-center justify-center text-[12px] text-muted">暂无概念数据</div>
      ) : (
        <div className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
          {list.map((c, idx) => (
            <div key={c.code} className="flex items-center gap-2 border-b border-border/30 py-1 text-[11.5px] last:border-b-0">
              <span className="num w-4 text-muted">{idx + 1}</span>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className={cn('num', (c.pct ?? 0) > 0 ? 'text-bull' : (c.pct ?? 0) < 0 ? 'text-bear' : 'text-muted')}>
                {fmtPct(c.pct)}
              </span>
              <span className="num w-16 text-right text-muted">{fmtAmount(c.amount)}</span>
            </div>
          ))}
        </div>
      )}
    </WidgetShell>
  )
}
