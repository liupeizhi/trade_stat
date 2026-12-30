import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Flame,
  GripVertical,
  LayoutDashboard,
  RefreshCw,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react'
import {
  api,
  type DashboardLayoutItem,
  type MarketDashboardData,
  type MarketEmotionConfig,
  type MarketRankItem,
  type MarketStockRow,
  type MarketTrendDetailRow,
} from '@/lib/api'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { PageLoading } from '@/components/PageLoading'
import { StockChartModal } from '@/components/StockChartModal'
import { EChart } from '@/components/EChart'
import { useChartTheme } from '@/lib/colors'
import type { EChartsOption } from 'echarts'

const WIDGETS: Array<{ i: string; label: string; defaultW: number }> = [
  { i: 'indices', label: '指数行情', defaultW: 12 },
  { i: 'kpi', label: '大盘指标', defaultW: 12 },
  { i: 'distribution', label: '涨跌分布 / 广度', defaultW: 3 },
  { i: 'radar', label: '情绪雷达', defaultW: 3 },
  { i: 'trend', label: '趋势强度 / 实用监控', defaultW: 3 },
  { i: 'ladder', label: '涨停梯队', defaultW: 3 },
  { i: 'cap-breadth', label: '市值涨跌分布', defaultW: 6 },
  { i: 'holder-breadth', label: '股东户数涨跌分布', defaultW: 6 },
  { i: 'net-value-change', label: '全市场增值 / 贬值', defaultW: 12 },
  { i: 'concept-rank', label: '概念热度', defaultW: 4 },
  { i: 'industry-rank', label: '行业热度', defaultW: 4 },
  { i: 'monitor', label: '自选 / 持仓异动', defaultW: 4 },
  { i: 'gainers', label: '涨幅榜', defaultW: 2 },
  { i: 'losers', label: '跌幅榜', defaultW: 2 },
  { i: 'turnover', label: '成交额榜', defaultW: 2 },
  { i: 'activity', label: '活跃换手', defaultW: 2 },
]

const DEFAULT_LAYOUT: DashboardLayoutItem[] = WIDGETS.map((w) => ({ i: w.i, w: w.defaultW }))

const W_CLASS: Record<number, string> = {
  2: 'md:col-span-2',
  3: 'md:col-span-3',
  4: 'md:col-span-4',
  6: 'md:col-span-6',
  8: 'md:col-span-8',
  12: 'md:col-span-12',
}

const WIDTH_LABELS: Record<number, string> = {
  2: '1/6',
  3: '1/4',
  4: '1/3',
  6: '1/2',
  8: '2/3',
  12: '整行',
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

function scoreColor(score: number): string {
  if (score >= 70) return '#ef4444'
  if (score >= 55) return '#f59e0b'
  if (score >= 45) return '#eab308'
  if (score >= 30) return '#38bdf8'
  return '#22c55e'
}

function pctTone(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v === 0) return 'text-muted'
  return v > 0 ? 'text-bull' : 'text-bear'
}

/** 板块标签：沪市 / 深市 / 创业板 / 科创板 / 北交所 */
function boardTag(code?: string | null): { label: string; cls: string } | null {
  if (!code) return null
  if (code.startsWith('688') || code.startsWith('689')) return { label: '科', cls: 'border-amber-400/40 text-amber-500' }
  if (code.startsWith('300') || code.startsWith('301')) return { label: '创', cls: 'border-sky-400/40 text-sky-500' }
  if (code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) return { label: '北', cls: 'border-purple-400/40 text-purple-500' }
  if (code.startsWith('6')) return { label: '沪', cls: 'border-red-400/40 text-red-400' }
  return { label: '深', cls: 'border-emerald-400/40 text-emerald-500' }
}

/** 市场看板：指数 / 涨跌分布 / 情绪雷达 / 趋势 / 涨跌停 / 概念行业热度 / 四榜单 / 自选持仓异动 */
export default function MarketDashboard() {
  const qc = useQueryClient()
  const [date, setDate] = useState('')
  const [dateReady, setDateReady] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<DashboardLayoutItem[]>([])
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)
  const [chart, setChart] = useState<{ code: string; name?: string } | null>(null)
  const [industry, setIndustry] = useState<{ code: string; name: string } | null>(null)
  const [concept, setConcept] = useState<{ code: string; name: string } | null>(null)
  const [emotionOpen, setEmotionOpen] = useState(false)
  const [detail, setDetail] = useState<{ metric: string; title: string } | null>(null)
  const [listDetail, setListDetail] = useState<{
    title: string
    mode: 'pct' | 'amount' | 'turnover'
    rows: MarketStockRow[]
  } | null>(null)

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
    staleTime: 30_000,
    refetchInterval: date ? false : 60_000,
  })

  const layoutQuery = useQuery({
    queryKey: ['market-dashboard-layout'],
    queryFn: api.marketDashboardLayout,
    staleTime: 60_000,
  })

  const layout = useMemo(() => {
    const saved = layoutQuery.data
    if (saved && saved.length) {
      // 已有自定义布局时，把新增面板追加到末尾，避免新功能对老用户不可见
      const existing = new Set(saved.map((x) => x.i))
      const added = DEFAULT_LAYOUT.filter((x) => !existing.has(x.i))
      return added.length ? [...saved, ...added] : saved
    }
    return DEFAULT_LAYOUT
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
      toast('已重新计算今日市场看板', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '刷新失败', 'error')
    }
  }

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

  const industriesQuery = useQuery({
    queryKey: ['market-dashboard-industry', industry?.code],
    queryFn: () => api.marketDashboardIndustryStocks(industry!.code),
    enabled: !!industry,
    staleTime: 30_000,
  })

  const openStock = (code?: string | null, name?: string | null) => {
    if (code) setChart({ code, name: name ?? undefined })
  }

  const renderWidget = (id: string) => {
    if (!data) return null
    switch (id) {
      case 'indices':
        return <IndexWidget data={data} />
      case 'kpi':
        return <KpiWidget data={data} />
      case 'distribution':
        return <DistributionWidget data={data} />
      case 'radar':
        return <RadarWidget data={data} onConfig={() => setEmotionOpen(true)} />
      case 'trend':
        return <TrendWidget data={data} onDetail={(metric, title) => setDetail({ metric, title })} />
      case 'ladder':
        return <LadderWidget data={data} />
      case 'cap-breadth':
        return (
          <BreadthPieWidget
            title="市值涨跌分布"
            kind="cap"
            data={data.capBreadth}
            extra={data.capBreadth ? `覆盖 ${data.capBreadth.covered} 只 · 总市值加权` : undefined}
          />
        )
      case 'holder-breadth':
        return (
          <BreadthPieWidget
            title="股东户数涨跌分布"
            kind="holder"
            data={data.holderBreadth}
            extra={data.holderBreadth ? `覆盖 ${data.holderBreadth.covered} 只 · 最新披露股东户数` : undefined}
          />
        )
      case 'net-value-change':
        return <NetValueChangeWidget data={data.netMarketValue} />
      case 'concept-rank':
        return (
          <RankWidget
            title="概念热度"
            rank={data.conceptRank}
            extra={data.conceptRank?.day}
            link="/analysis/concept"
            linkTitle="打开概念分析页面"
            onStock={openStock}
            onGroup={(item) => setConcept({ code: item.code, name: item.name })}
          />
        )
      case 'industry-rank':
        return (
          <RankWidget
            title="行业热度"
            rank={data.industryRank}
            link="/analysis/industry"
            linkTitle="打开行业分析页面"
            onStock={openStock}
            onGroup={(item) => setIndustry({ code: item.code, name: item.name })}
          />
        )
      case 'monitor':
        return <MonitorWidget data={data} onStock={openStock} />
      case 'gainers':
        return (
          <StockList
            title="涨幅榜"
            rows={data.topGainers}
            mode="pct"
            onStock={openStock}
            onMore={(rows) => setListDetail({ title: '涨幅榜', mode: 'pct', rows })}
          />
        )
      case 'losers':
        return (
          <StockList
            title="跌幅榜"
            rows={data.topLosers}
            mode="pct"
            onStock={openStock}
            onMore={(rows) => setListDetail({ title: '跌幅榜', mode: 'pct', rows })}
          />
        )
      case 'turnover':
        return (
          <StockList
            title="成交额榜"
            rows={data.turnoverLeaders}
            mode="amount"
            onStock={openStock}
            onMore={(rows) => setListDetail({ title: '成交额榜', mode: 'amount', rows })}
          />
        )
      case 'activity':
        return (
          <StockList
            title="活跃换手"
            rows={data.activeLeaders}
            mode="turnover"
            onStock={openStock}
            onMore={(rows) => setListDetail({ title: '活跃换手', mode: 'turnover', rows })}
          />
        )
      default:
        return null
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <LayoutDashboard size={18} className="text-accent" /> 市场看板
            {data?.emotion && (
              <span
                className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                style={{
                  color: scoreColor(data.emotion.score),
                  borderColor: `${scoreColor(data.emotion.score)}66`,
                  background: `${scoreColor(data.emotion.score)}14`,
                }}
              >
                {data.emotion.label} · {data.emotion.score}
              </span>
            )}
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            {data?.date ?? '—'} {data?.time ? `· ${data.time}` : ''}
            {data?.realtime ? ' · 盘中实时' : ''} · 默认最新交易日 · 已存{' '}
            {datesQuery.data?.length ?? 0} 个交易日，可回看历史
          </div>
        </div>
        <input
          type="date"
          value={date}
          min={localDay(-180)}
          max={localDay(0)}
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
            const node = renderWidget(item.i)
            if (!node) return null
            return (
              <div key={item.i} className={cn('min-w-0', W_CLASS[item.w] ?? 'md:col-span-12')}>
                {node}
              </div>
            )
          })}
        </div>
      ) : null}

      {chart && <StockChartModal code={chart.code} name={chart.name} onClose={() => setChart(null)} />}

      {emotionOpen && <EmotionConfigDialog onClose={() => setEmotionOpen(false)} />}

      {listDetail && (
        <StockListDetailDialog
          title={listDetail.title}
          mode={listDetail.mode}
          rows={listDetail.rows}
          onStock={openStock}
          onClose={() => setListDetail(null)}
        />
      )}

      {detail && (
        <TrendDetailDialog
          metric={detail.metric}
          title={detail.title}
          day={data?.date}
          onStock={openStock}
          onClose={() => setDetail(null)}
        />
      )}

      {concept && (
        <ConceptStocksDialog
          code={concept.code}
          name={concept.name}
          onStock={openStock}
          onClose={() => setConcept(null)}
        />
      )}

      {industry && (
        <Modal
          onClose={() => setIndustry(null)}
          ariaLabel={industry.name}
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[720px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <Flame size={14} className="text-accent" />
            <span className="text-sm font-medium">{industry.name} · 成分股</span>
            <button
              onClick={() => setIndustry(null)}
              aria-label="关闭"
              className="ml-auto rounded p-1 text-muted hover:bg-elevated hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>
          <div className="max-h-[65vh] overflow-y-auto p-3">
            {industriesQuery.isLoading ? (
              <PageLoading />
            ) : (industriesQuery.data?.length ?? 0) === 0 ? (
              <div className="py-8 text-center text-[12px] text-muted">
                暂无成分数据（可在任务管理执行「行业成分同步」）
              </div>
            ) : (
              <table className="w-full text-[12px]">
                <thead className="text-[11px] text-muted">
                  <tr className="border-b border-border/60">
                    <th className="py-1.5 text-left font-normal">名称</th>
                    <th className="py-1.5 text-right font-normal">现价</th>
                    <th className="py-1.5 text-right font-normal">涨跌幅</th>
                    <th className="py-1.5 text-right font-normal">换手</th>
                    <th className="py-1.5 text-right font-normal">成交额</th>
                  </tr>
                </thead>
                <tbody>
                  {industriesQuery.data!.map((s) => (
                    <tr
                      key={s.code}
                      onClick={() => openStock(s.code, s.name)}
                      className="cursor-pointer border-b border-border/30 last:border-b-0 hover:bg-elevated/40"
                    >
                      <td className="py-1.5">
                        <span className="flex items-center gap-1.5">
                          <span>{s.name}</span>
                          <span className="num text-[10px] text-muted">{s.code}</span>
                        </span>
                      </td>
                      <td className="num py-1.5 text-right">{s.price == null ? '—' : s.price.toFixed(2)}</td>
                      <td className={cn('num py-1.5 text-right', pctTone(s.pct))}>{fmtPct(s.pct)}</td>
                      <td className="num py-1.5 text-right text-secondary">
                        {s.turnoverRate == null ? '—' : `${s.turnoverRate.toFixed(1)}%`}
                      </td>
                      <td className="num py-1.5 text-right text-secondary">{fmtAmount(s.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Modal>
      )}

      {editing && (
        <Modal
          onClose={() => setEditing(false)}
          ariaLabel="自定义布局"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[560px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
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
          <div className="max-h-[62vh] overflow-y-auto p-3">
            {draft.map((item, idx) => {
              const meta = WIDGETS.find((w) => w.i === item.i)
              return (
                <div
                  key={item.i}
                  onDragOver={(e) => {
                    if (dragIdx === null) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    if (dragOverIdx !== idx) setDragOverIdx(idx)
                  }}
                  onDragLeave={() => {
                    if (dragOverIdx === idx) setDragOverIdx(null)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const from = dragIdx
                    const to = idx
                    setDragIdx(null)
                    setDragOverIdx(null)
                    if (from === null || from === to) return
                    setDraft((d) => {
                      const next = [...d]
                      const [dragged] = next.splice(from, 1)
                      next.splice(to, 0, dragged)
                      return next
                    })
                  }}
                  className={cn(
                    'mb-2 flex flex-wrap items-center gap-1.5 rounded-input border px-2.5 py-2 transition-colors',
                    dragIdx === idx
                      ? 'border-accent/60 bg-accent/5 opacity-70'
                      : dragOverIdx === idx && dragIdx !== null
                        ? 'border-accent/60 bg-accent/5'
                        : 'border-border/60',
                  )}
                >
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      setDragIdx(idx)
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', String(idx))
                    }}
                    onDragEnd={() => {
                      setDragIdx(null)
                      setDragOverIdx(null)
                    }}
                    className="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded border border-border text-muted transition-colors hover:bg-elevated hover:text-foreground active:cursor-grabbing"
                    title="拖拽调整顺序"
                    aria-label="拖拽调整顺序"
                  >
                    <GripVertical size={13} />
                  </button>
                  <span className="min-w-[92px] flex-1 text-[12.5px]">{meta?.label ?? item.i}</span>
                  <div className="flex items-center rounded-btn border border-border p-0.5">
                    {[2, 3, 4, 6, 8, 12].map((w) => (
                      <button
                        key={w}
                        onClick={() => setDraft((d) => d.map((x, i) => (i === idx ? { ...x, w } : x)))}
                        className={cn(
                          'rounded-[4px] px-1.5 py-0.5 text-[10.5px] transition-colors',
                          item.w === w ? 'bg-accent/15 text-accent' : 'text-muted hover:text-foreground',
                        )}
                      >
                        {WIDTH_LABELS[w]}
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

function WidgetShell({
  title,
  extra,
  tone,
  link,
  linkTitle,
  children,
}: {
  title: string
  extra?: React.ReactNode
  tone?: string
  /** 卡片右上角跳转链接（如涨停梯队 → 连板梯队页） */
  link?: string
  linkTitle?: string
  children: React.ReactNode
}) {
  return (
    <Card className="h-full border-border p-0" style={tone ? { borderColor: tone } : undefined}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-[12.5px] font-medium">{title}</span>
        {extra != null && <span className={cn('truncate text-[11px] text-muted', link ? '' : 'ml-auto')}>{extra}</span>}
        {link && (
          <Link
            to={link}
            title={linkTitle ?? '打开详情页'}
            className={cn(
              'inline-flex shrink-0 items-center justify-center rounded p-0.5 text-muted transition-colors hover:bg-elevated hover:text-accent',
              extra == null && 'ml-auto',
            )}
          >
            <ArrowUpRight size={13} />
          </Link>
        )}
      </div>
      <div className="p-3">{children}</div>
    </Card>
  )
}

function MiniMetric({
  label,
  value,
  tone,
  onClick,
}: {
  label: string
  value: React.ReactNode
  tone?: string
  onClick?: () => void
}) {
  const inner = (
    <>
      <div className="flex items-center gap-1 text-[10px] text-muted">
        <span>{label}</span>
        {onClick && <ArrowUpRight size={9} className="opacity-0 transition-opacity group-hover:opacity-100" />}
      </div>
      <div className={cn('num mt-0.5 text-[13px] font-semibold leading-none', tone ?? 'text-foreground')}>{value}</div>
    </>
  )
  if (!onClick) {
    return <div className="rounded-input bg-elevated/40 px-2 py-1.5">{inner}</div>
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title="查看明细"
      className="group rounded-input border border-transparent bg-elevated/40 px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-elevated/70"
    >
      {inner}
    </button>
  )
}

function IndexWidget({ data }: { data: MarketDashboardData }) {
  const list = data.indices ?? []
  return (
    <Card className="p-0">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card bg-border md:grid-cols-4">
        {list.map((it) => (
          <div key={it.code} className="bg-surface px-3 py-2.5">
            <div className="flex items-baseline gap-2">
              <span className="text-[12px] text-secondary">{it.name}</span>
              <span className="num ml-auto text-[10px] text-muted">{it.code}</span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between">
              <span className={cn('num text-[17px] font-semibold', pctTone(it.pct))}>{it.price?.toFixed(2)}</span>
              <span className={cn('num text-[12px]', pctTone(it.pct))}>{fmtPct(it.pct)}</span>
            </div>
            <div className="mt-0.5 text-[10.5px] text-muted">
              成交 <span className="num">{fmtAmount(it.amount)}</span>
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

function KpiWidget({ data }: { data: MarketDashboardData }) {
  const b = data.breadth
  const l = data.limit
  const a = data.activity
  const topTier = l?.tiers?.find((t) => t.boards === l?.maxBoards)
  const topNames = (topTier?.stocks ?? [])
    .slice(0, 3)
    .map((s) => s.name)
    .filter(Boolean)
    .join(' · ')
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
      sub: `上涨率 ${b?.upPct ?? 0}% · 平均 ${fmtPct(b?.avgPct)}`,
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
      sub: `炸板 ${l?.broken ?? 0} · 封板率 ${l?.sealRate ?? 0}%`,
    },
    {
      label: '最高连板',
      value: `${l?.maxBoards ?? 0} 板`,
      sub: topNames || `梯队 ${l?.tiers?.length ?? 0}`,
    },
    {
      label: '两市成交额',
      value: fmtAmount(data.amount?.total),
      sub: `均额 ${fmtAmount(data.amount?.avg)}`,
    },
    {
      label: '换手 / 量比',
      value: `${a?.avgTurnover == null ? '—' : `${a.avgTurnover}%`} / ${a?.avgVolRatio == null ? '—' : a.avgVolRatio}`,
      sub: `高换手 ${a?.highTurnover ?? 0} · 放量占比 ${a?.highVolPct ?? 0}%`,
    },
  ]
  return (
    <Card className="p-3">
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-3 xl:grid-cols-6">
        {items.map((it) => (
          <div key={it.label} className="min-w-0">
            <div className="text-[10.5px] text-muted">{it.label}</div>
            <div className="num mt-0.5 text-[16px] font-semibold leading-none">{it.value}</div>
            <div className="mt-0.5 truncate text-[10px] text-muted">{it.sub}</div>
          </div>
        ))}
      </div>
    </Card>
  )
}

function fmtBigValue(v: number): string {
  if (!Number.isFinite(v)) return '—'
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)} 万亿`
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(0)} 万`
  return v.toFixed(0)
}

/** 全市场增值 / 贬值：上涨公司增加的市值 − 下跌公司跌掉的市值 */
function NetValueChangeWidget({ data }: { data?: MarketDashboardData['netMarketValue'] }) {
  if (!data || data.covered === 0) {
    return (
      <WidgetShell title="全市场增值 / 贬值" extra="按总市值较昨收变化">
        <div className="flex h-28 items-center justify-center text-[12px] text-muted">暂无市值变化数据</div>
      </WidgetShell>
    )
  }
  const net = data.net
  const positive = net > 0
  const negative = net < 0
  const tone = positive ? 'text-bull' : negative ? 'text-bear' : 'text-muted'
  const maxSide = Math.max(data.upIncrease, data.downDecrease, 1)
  const upW = (data.upIncrease / maxSide) * 100
  const downW = (data.downDecrease / maxSide) * 100
  return (
    <WidgetShell
      title="全市场增值 / 贬值"
      extra={`上涨公司增值 − 下跌公司贬值 · 覆盖 ${data.covered} 只`}
    >
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <div>
          <div className="mb-1 text-[11px] text-muted">全市场净增值</div>
          <div className={cn('num text-[26px] font-semibold leading-none', tone)}>
            {positive ? '+' : negative ? '-' : ''}
            {fmtBigValue(Math.abs(net))}
            <span className="ml-2 text-[14px] font-medium opacity-85">
              ({positive ? '+' : ''}
              {data.ratio.toFixed(2)}%)
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[12px]">
          <div>
            <div className="text-[10.5px] text-muted">上涨公司增值（{data.upStocks} 只）</div>
            <div className="num mt-0.5 text-[15px] font-semibold text-bull">+{fmtBigValue(data.upIncrease)}</div>
          </div>
          <div>
            <div className="text-[10.5px] text-muted">下跌公司贬值（{data.downStocks} 只）</div>
            <div className="num mt-0.5 text-[15px] font-semibold text-bear">-{fmtBigValue(data.downDecrease)}</div>
          </div>
          <div>
            <div className="text-[10.5px] text-muted">昨收总市值</div>
            <div className="num mt-0.5 text-[13px] text-secondary">{fmtBigValue(data.prevTotal)}</div>
          </div>
          <div>
            <div className="text-[10.5px] text-muted">当前总市值</div>
            <div className="num mt-0.5 text-[13px] text-secondary">{fmtBigValue(data.currentTotal)}</div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex h-2.5 items-center gap-px overflow-hidden rounded-full bg-elevated">
        <div className="flex h-full flex-1 justify-end">
          <div className="h-full rounded-l-full bg-bear/80" style={{ width: `${downW}%` }} title={`下跌公司贬值 ${fmtBigValue(data.downDecrease)}`} />
        </div>
        <div className="h-full w-px shrink-0 bg-border" />
        <div className="flex h-full flex-1 justify-start">
          <div className="h-full rounded-r-full bg-bull/85" style={{ width: `${upW}%` }} title={`上涨公司增值 ${fmtBigValue(data.upIncrease)}`} />
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between text-[10px] text-muted">
        <span>贬值 -{fmtBigValue(data.downDecrease)}</span>
        <span className="text-secondary">净额 {positive ? '+' : negative ? '-' : ''}{fmtBigValue(Math.abs(net))}</span>
        <span>增值 +{fmtBigValue(data.upIncrease)}</span>
      </div>
    </WidgetShell>
  )
}

/** 涨跌加权分布环形图：市值总额或最新披露股东户数 */
function BreadthPieWidget({
  title,
  kind,
  data,
  extra,
}: {
  title: string
  kind: 'cap' | 'holder'
  data?: MarketDashboardData['capBreadth']
  extra?: string
}) {
  const palette = useChartTheme()
  const sides = data
    ? [
        { key: 'up', name: '上涨', color: palette.up, ...data.up },
        { key: 'flat', name: '持平', color: '#9CA3AF', ...data.flat },
        { key: 'down', name: '下跌', color: palette.down, ...data.down },
      ]
    : []
  const option = useMemo<EChartsOption>(() => {
    const list = sides.filter((s) => s.value > 0)
    return {
      animation: false,
      backgroundColor: 'transparent',
      color: list.map((s) => s.color),
      tooltip: {
        trigger: 'item',
        formatter: (params: unknown) => {
          const p = params as { name: string; value: number; percent: number; dataIndex: number }
          const s = list[p.dataIndex]
          return `${p.name}<br/>${fmtBigValue(p.value)}（${p.percent}%）<br/>${s?.stocks ?? 0} 只`
        },
      },
      legend: {
        bottom: 0,
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8,
        itemGap: 12,
        textStyle: { color: palette.text, fontSize: 10 },
      },
      title: {
        text: fmtBigValue(data?.total ?? 0),
        subtext: kind === 'cap' ? '总市值' : '总股东户数',
        left: 'center',
        top: '33%',
        textAlign: 'center',
        textStyle: { color: palette.text, fontSize: 14, fontWeight: 'normal' },
        subtextStyle: { color: palette.text, fontSize: 10 },
      },
      series: [
        {
          type: 'pie',
          radius: ['52%', '74%'],
          center: ['50%', '44%'],
          data: list.map((s) => ({ name: s.name, value: s.value })),
          itemStyle: { borderColor: 'rgba(0,0,0,0.25)', borderWidth: 1 },
          label: { show: false },
          labelLine: { show: false },
          emphasis: {
            label: { show: true, color: palette.text, fontSize: 11, formatter: '{b}\n{d}%' },
            labelLine: { show: true, length: 6, length2: 6, lineStyle: { color: palette.axis } },
          },
        },
      ],
    }
  }, [sides, data?.total, kind, palette])

  if (!data || data.total <= 0) {
    return (
      <WidgetShell title={title} extra={extra}>
        <div className="flex h-[228px] items-center justify-center text-[12px] text-muted">
          {kind === 'holder' ? '暂无股东户数数据' : '暂无市值数据'}
        </div>
      </WidgetShell>
    )
  }
  return (
    <WidgetShell title={title} extra={extra}>
      <EChart option={option} height={170} />
      <div className="mt-1 grid grid-cols-3 gap-1.5 text-[11px]">
        {sides.map((s) => (
          <div
            key={s.key}
            className="rounded-input px-2 py-1.5"
            style={{ backgroundColor: `${s.color}14` }}
            title={`${s.name}：${s.stocks} 只，占比 ${s.ratio.toFixed(2)}%`}
          >
            <div className="flex items-center justify-between gap-1">
              <span style={{ color: s.color }}>{s.name}</span>
              <span className="num font-semibold" style={{ color: s.color }}>
                {s.ratio.toFixed(2)}%
              </span>
            </div>
            <div className="num mt-0.5 truncate text-[10px] text-muted">
              {fmtBigValue(s.value)} · {s.stocks} 只
            </div>
          </div>
        ))}
      </div>
    </WidgetShell>
  )
}

function DistributionWidget({ data }: { data: MarketDashboardData }) {
  const rows = data.distribution ?? []
  const max = Math.max(1, ...rows.map((d) => d.count))
  const b = data.breadth
  const total = Math.max(b?.total ?? 0, 1)
  const upW = ((b?.up ?? 0) / total) * 100
  const downW = ((b?.down ?? 0) / total) * 100
  const flatW = Math.max(0, 100 - upW - downW)
  return (
    <WidgetShell title="涨跌分布 / 广度" extra={`${b?.total ?? 0} 只`}>
      <div className="flex h-28 items-end gap-1">
        {rows.map((r, i) => (
          <div key={r.label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <div className="num text-[9px] text-muted">{r.count || ''}</div>
            <div
              className={cn('w-2.5 rounded-full', i >= 4 ? 'bg-gradient-to-t from-bull/40 to-bull/90' : 'bg-gradient-to-t from-bear/40 to-bear/90')}
              style={{ height: `${Math.max(4, (r.count / max) * 82)}%` }}
              title={`${r.label}: ${r.count} 只`}
            />
            <div className="truncate text-[9px] text-muted">{r.label}</div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-elevated">
        <div className="bg-bear/85" style={{ width: `${downW}%` }} />
        <div className="bg-muted/45" style={{ width: `${flatW}%` }} />
        <div className="bg-bull/85" style={{ width: `${upW}%` }} />
      </div>
      <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-[11px]">
        <div className="rounded bg-bear/10 px-2 py-1 text-bear">
          跌 <span className="num">{b?.down ?? 0}</span>
        </div>
        <div className="rounded bg-elevated/70 px-2 py-1 text-muted">
          平 <span className="num">{b?.flat ?? 0}</span>
        </div>
        <div className="rounded bg-bull/10 px-2 py-1 text-bull">
          涨 <span className="num">{b?.up ?? 0}</span>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <MiniMetric label="平均涨跌" value={fmtPct(b?.avgPct)} tone={pctTone(b?.avgPct)} />
        <MiniMetric label="中位涨跌" value={fmtPct(b?.medianPct)} tone={pctTone(b?.medianPct)} />
      </div>
    </WidgetShell>
  )
}

function RadarWidget({ data, onConfig }: { data: MarketDashboardData; onConfig: () => void }) {
  const radar = data.radar ?? data.emotion?.radar ?? []
  const score = data.emotion?.score ?? 50
  const label = data.emotion?.label ?? ''
  const color = scoreColor(score)
  if (!radar.length) {
    return (
      <WidgetShell title="情绪雷达" extra="情绪评分 —">
        <div className="flex h-48 items-center justify-center text-[12px] text-muted">暂无雷达数据</div>
      </WidgetShell>
    )
  }
  const size = 240
  const cx = size / 2
  const cy = size / 2
  const maxR = 78
  const points = radar.map((r, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / radar.length
    const radius = (maxR * Math.max(0, Math.min(100, r.value))) / 100
    return {
      ...r,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      lx: cx + Math.cos(angle) * (maxR + 27),
      ly: cy + Math.sin(angle) * (maxR + 27),
      gx: cx + Math.cos(angle) * maxR,
      gy: cy + Math.sin(angle) * maxR,
    }
  })
  const polygon = points.map((p) => `${p.x},${p.y}`).join(' ')
  const grid = [1, 0.66, 0.33].map((level) => ({
    level,
    points: radar
      .map((_, i) => {
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / radar.length
        return `${cx + Math.cos(angle) * maxR * level},${cy + Math.sin(angle) * maxR * level}`
      })
      .join(' '),
  }))
  return (
    <WidgetShell
      title="情绪雷达"
      tone={`${color}66`}
      extra={
        <span className="flex items-center gap-1.5">
          <span>
            情绪评分 {score} · {label}
          </span>
          <button
            onClick={onConfig}
            title="配置情绪评分的计算方式"
            className="rounded p-0.5 text-muted transition-colors hover:bg-elevated hover:text-foreground"
          >
            <Settings2 size={12} />
          </button>
        </span>
      }
    >
      <div className="flex justify-center">
        <svg viewBox={`0 0 ${size} ${size}`} className="h-56 w-full">
          {grid.map((g, idx) => (
            <polygon
              key={g.level}
              points={g.points}
              fill={idx % 2 === 0 ? 'hsl(var(--elevated) / 0.55)' : 'hsl(var(--elevated) / 0.3)'}
              stroke={g.level === 1 ? 'hsl(var(--border) / 0.9)' : 'hsl(var(--border) / 0.5)'}
              strokeWidth={g.level === 1 ? 1.2 : 0.8}
            />
          ))}
          {points.map((p) => (
            <line key={p.key} x1={cx} y1={cy} x2={p.gx} y2={p.gy} stroke="hsl(var(--border) / 0.4)" />
          ))}
          <polygon points={polygon} fill={`${color}33`} stroke={color} strokeWidth="2" />
          {points.map((p) => (
            <circle key={p.key} cx={p.x} cy={p.y} r="2.8" fill={color} stroke="hsl(var(--surface) / 0.9)" strokeWidth="1" />
          ))}
          <circle cx={cx} cy={cy} r="29" fill="hsl(var(--surface) / 0.85)" />
          <text x={cx} y={cy + 7} textAnchor="middle" className="fill-foreground font-mono text-[24px] font-bold">
            {score}
          </text>
          {points.map((p) => (
            <text
              key={`${p.key}-label`}
              x={p.lx}
              y={p.ly + 4}
              textAnchor="middle"
              className="fill-secondary text-[10px] font-medium"
            >
              {p.label}
            </text>
          ))}
        </svg>
      </div>
    </WidgetShell>
  )
}

function TrendWidget({
  data,
  onDetail,
}: {
  data: MarketDashboardData
  onDetail: (metric: string, title: string) => void
}) {
  const t = data.trend
  const a = data.activity
  const ratio =
    t && t.newHigh + t.newLow > 0 ? Math.round((t.newHigh / (t.newHigh + t.newLow)) * 100) : 50
  return (
    <WidgetShell title="趋势强度 / 实用监控" extra={t?.ready ? `样本 ${t.counted}` : '历史积累中'}>
      {!t?.ready ? (
        <div className="flex h-40 flex-col items-center justify-center gap-1 text-[12px] text-muted">
          <div>日 K 历史补全中：{t?.full ?? 0} 只已有 60 日历史</div>
          <div className="text-[11px]">每 10 分钟自动补 300 只，也可在任务管理手动执行「全市场日K回填」</div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1.5">
          <MiniMetric label="站上MA5" value={`${t.aboveMa5Pct}%`} tone="text-accent" onClick={() => onDetail('aboveMa5', '站上 MA5')} />
          <MiniMetric label="站上MA20" value={`${t.aboveMa20Pct}%`} tone="text-accent" onClick={() => onDetail('aboveMa20', '站上 MA20')} />
          <MiniMetric label="站上MA60" value={`${t.aboveMa60Pct}%`} tone="text-accent" onClick={() => onDetail('aboveMa60', '站上 MA60')} />
          <MiniMetric label="60日新高" value={t.newHigh} tone="text-bull" onClick={() => onDetail('newHigh', '60 日新高')} />
          <MiniMetric label="60日新低" value={t.newLow} tone="text-bear" onClick={() => onDetail('newLow', '60 日新低')} />
          <MiniMetric label="高低比" value={`${ratio}%`} tone={t.newHigh >= t.newLow ? 'text-bull' : 'text-bear'} />
        </div>
      )}
      <div className="mt-2 border-t border-border/60 pt-2">
        <div className="mb-1.5 text-[11px] text-muted">实用监控</div>
        <div className="grid grid-cols-3 gap-1.5">
          <MiniMetric label="炸板" value={data.limit?.broken ?? 0} tone="text-warning" onClick={() => onDetail('broken', '炸板')} />
          <MiniMetric label="跌停" value={data.limit?.down ?? 0} tone="text-bear" onClick={() => onDetail('limitDown', '跌停')} />
          <MiniMetric label="高换手" value={a?.highTurnover ?? 0} tone="text-accent" onClick={() => onDetail('highTurnover', '高换手（≥5%）')} />
          <MiniMetric label="放量占比" value={`${a?.highVolPct ?? 0}%`} tone="text-accent" onClick={() => onDetail('highVol', '放量股（量比 ≥1.5）')} />
          <MiniMetric label="平均量比" value={a?.avgVolRatio ?? '—'} tone="text-accent" onClick={() => onDetail('avgVolRatio', '量比排行')} />
          <MiniMetric label="平均换手" value={a?.avgTurnover == null ? '—' : `${a.avgTurnover}%`} tone="text-accent" onClick={() => onDetail('avgTurnover', '换手率排行')} />
        </div>
      </div>
    </WidgetShell>
  )
}

function LadderWidget({ data }: { data: MarketDashboardData }) {
  const limit = data.limit
  const tiers = limit?.tiers ?? []
  return (
    <WidgetShell
      title="涨停梯队"
      link="/analysis/limit-ladder"
      linkTitle="打开连板梯队页面"
      extra={`涨停 ${limit?.up ?? 0} · 炸板 ${limit?.broken ?? 0} · 跌停 ${limit?.down ?? 0}`}
    >
      <div className="mb-2 flex items-center justify-between rounded bg-elevated/55 px-2 py-1.5 text-[11px]">
        <span className="text-muted">封板率</span>
        <span className="num text-accent">{limit?.sealRate ?? 0}%</span>
      </div>
      {tiers.length === 0 ? (
        <div className="rounded border border-dashed border-border py-5 text-center text-[12px] text-muted">暂无涨停数据</div>
      ) : (
        <div className="space-y-1.5">
          {tiers.map((t) => (
            <div key={t.boards} className="rounded bg-elevated/35 px-2 py-1.5">
              <div className="grid grid-cols-[42px_1fr_auto] items-center gap-2">
                <span
                  className={cn(
                    'num text-sm font-bold',
                    t.boards >= 5 ? 'text-bull' : t.boards >= 3 ? 'text-accent' : 'text-secondary',
                  )}
                >
                  {t.boards}板
                </span>
                <div className="h-1.5 overflow-hidden rounded-full bg-base">
                  <div className="h-full rounded-full bg-bull/70" style={{ width: `${Math.min(100, t.count * 12)}%` }} />
                </div>
                <span className="num text-xs text-foreground">{t.count}</span>
              </div>
              {(t.stocks?.length ?? 0) > 0 && t.stocks!.length <= 3 && (
                <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 pl-[50px]">
                  {t.stocks!.map((s) => (
                    <span key={s.code} className="text-[10px] text-secondary">
                      {s.name || s.code}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </WidgetShell>
  )
}

function RankWidget({
  title,
  rank,
  extra,
  link,
  linkTitle,
  onStock,
  onGroup,
}: {
  title: string
  rank?: MarketDashboardData['conceptRank']
  extra?: string | null
  link?: string
  linkTitle?: string
  onStock: (code?: string | null, name?: string | null) => void
  onGroup: (item: MarketRankItem) => void
}) {
  const leading = rank?.leading ?? []
  const lagging = rank?.lagging ?? []
  const hasData = leading.length > 0 || lagging.length > 0
  return (
    <WidgetShell
      title={title}
      link={link}
      linkTitle={linkTitle}
      extra={hasData ? extra ?? '领涨 / 领跌 · 点击板块看成分股' : undefined}
    >
      {!hasData ? (
        <div className="flex h-40 flex-col items-center justify-center gap-1 text-[12px] text-muted">
          <div>暂无数据</div>
          <div className="text-[11px]">概念热度读 concept_daily；行业热度需先同步行业成分</div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <RankColumn title="领涨" rows={leading} tone="bull" onStock={onStock} onGroup={onGroup} />
          <RankColumn title="领跌" rows={lagging} tone="bear" onStock={onStock} onGroup={onGroup} />
        </div>
      )}
    </WidgetShell>
  )
}

function RankColumn({
  title,
  rows,
  tone,
  onStock,
  onGroup,
}: {
  title: string
  rows: MarketRankItem[]
  tone: 'bull' | 'bear'
  onStock: (code?: string | null, name?: string | null) => void
  onGroup: (item: MarketRankItem) => void
}) {
  return (
    <div className="min-w-0 space-y-1">
      <div className={cn('text-[10px] font-medium', tone === 'bull' ? 'text-bull' : 'text-bear')}>{title}</div>
      {rows.map((r, idx) => (
        <div
          key={`${r.code}-${idx}`}
          onClick={() => onGroup(r)}
          className="grid cursor-pointer grid-cols-[14px_1fr_auto] items-center gap-1 rounded-md border border-transparent bg-elevated/40 px-1.5 py-1 transition-colors hover:border-accent/40 hover:bg-elevated/70"
          title={`查看「${r.name}」成分股`}
        >
          <span className="num text-center text-[9px] text-muted">{idx + 1}</span>
          <div className="min-w-0">
            <div className="truncate text-[11px] text-foreground" title={r.name}>
              {r.name}
            </div>
            <div className="mt-0.5 flex items-center gap-1 overflow-hidden">
              {r.count != null && (
                <>
                  <span className="num shrink-0 text-[9px] text-muted">{r.count}只</span>
                  <span className="text-muted">·</span>
                </>
              )}
              {r.leader?.name ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    onStock(r.leader?.code, r.leader?.name)
                  }}
                  className="truncate text-[10px] text-secondary transition-colors hover:text-accent"
                >
                  {r.leader.name}
                </button>
              ) : (
                <span className="truncate text-[10px] text-muted">—</span>
              )}
              {r.leader?.pct != null && (
                <span className={cn('num shrink-0 text-[9px]', pctTone(r.leader.pct))}>{fmtPct(r.leader.pct)}</span>
              )}
            </div>
          </div>
          <div className={cn('num text-[10px] font-semibold', pctTone(r.avgPct))}>{fmtPct(r.avgPct)}</div>
        </div>
      ))}
      {rows.length === 0 && (
        <div className="rounded border border-dashed border-border py-4 text-center text-[11px] text-muted">暂无数据</div>
      )}
    </div>
  )
}

function StockList({
  title,
  rows,
  mode,
  onStock,
  onMore,
}: {
  title: string
  rows?: MarketStockRow[]
  mode: 'pct' | 'amount' | 'turnover'
  onStock: (code?: string | null, name?: string | null) => void
  onMore?: (rows: MarketStockRow[]) => void
}) {
  const list = rows ?? []
  return (
    <WidgetShell
      title={title}
      extra={
        <span className="flex items-center gap-2">
          <span>TOP {Math.min(list.length, 8)}</span>
          {onMore && list.length > 8 && (
            <button
              onClick={() => onMore(list)}
              className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10.5px] text-muted transition-colors hover:bg-elevated hover:text-accent"
            >
              查看更多 <ArrowUpRight size={10} />
            </button>
          )}
        </span>
      }
    >
      <div className="space-y-1">
        {list.slice(0, 8).map((r, idx) => {
          const tag = boardTag(r.code)
          return (
            <div
              key={`${r.code}-${idx}`}
              onClick={() => onStock(r.code, r.name)}
              className="grid cursor-pointer grid-cols-[16px_1fr_auto] items-center gap-1.5 rounded-md border border-transparent bg-elevated/40 px-1.5 py-1 transition-colors hover:border-border/60 hover:bg-elevated"
            >
              <span className="num text-center text-[10px] text-muted">{idx + 1}</span>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="truncate text-[11px] text-foreground">{r.name || r.code}</span>
                  {tag && (
                    <span className={cn('inline-flex h-3 shrink-0 items-center rounded border px-1 text-[8px] font-bold leading-none', tag.cls)}>
                      {tag.label}
                    </span>
                  )}
                </div>
                <span className="num text-[9px] text-muted">{r.code}</span>
              </div>
              <div className="text-right">
                {mode === 'amount' ? (
                  <>
                    <div className="num text-[11px] text-foreground">{fmtAmount(r.amount)}</div>
                    <div className={cn('num text-[9px]', pctTone(r.pct))}>{fmtPct(r.pct)}</div>
                  </>
                ) : mode === 'turnover' ? (
                  <>
                    <div className="num text-[11px] text-accent">
                      {r.turnoverRate == null ? '—' : `${r.turnoverRate.toFixed(1)}%`}
                    </div>
                    <div className={cn('num text-[9px]', pctTone(r.pct))}>{fmtPct(r.pct)}</div>
                  </>
                ) : (
                  <>
                    <div className={cn('num text-[11px] font-semibold', pctTone(r.pct))}>{fmtPct(r.pct)}</div>
                    <div className="num text-[9px] text-muted">{r.close == null ? '—' : r.close.toFixed(2)}</div>
                  </>
                )}
              </div>
            </div>
          )
        })}
        {list.length === 0 && <div className="py-5 text-center text-[11px] text-muted">暂无数据</div>}
      </div>
    </WidgetShell>
  )
}

function MonitorWidget({
  data,
  onStock,
}: {
  data: MarketDashboardData
  onStock: (code?: string | null, name?: string | null) => void
}) {
  const list = data.monitor ?? []
  const tone: Record<string, string> = {
    涨停: 'bg-bull/15 text-bull',
    大跌: 'bg-bear/15 text-bear',
    跌停: 'bg-bear/20 text-bear',
    大涨: 'bg-bull/10 text-bull',
  }
  return (
    <WidgetShell title="自选 / 持仓异动" extra={`${list.length} 只`}>
      {list.length === 0 ? (
        <div className="flex h-24 flex-col items-center justify-center gap-1 text-[12px] text-muted">
          <div>自选股和持仓里暂无标的</div>
          <div className="text-[11px]">在个股行情弹窗点「加自选」后会出现在这里</div>
        </div>
      ) : (
        <div className="space-y-1">
          {list.map((r) => {
            const tag = boardTag(r.code)
            return (
              <div
                key={r.code}
                onClick={() => onStock(r.code, r.name)}
                className="grid cursor-pointer grid-cols-[1fr_auto] items-center gap-2 rounded-md border border-border/30 bg-elevated/30 px-2 py-1.5 transition-colors hover:border-border hover:bg-elevated/60"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-[11.5px] text-foreground">{r.name}</span>
                    {tag && (
                      <span className={cn('inline-flex h-3 shrink-0 items-center rounded border px-1 text-[8px] font-bold leading-none', tag.cls)}>
                        {tag.label}
                      </span>
                    )}
                    {r.tag && (
                      <span className={cn('rounded px-1 py-px text-[9px] font-medium', tone[r.tag] ?? 'bg-elevated text-muted')}>
                        {r.tag}
                      </span>
                    )}
                  </div>
                  <div className="num mt-0.5 text-[9px] text-muted">
                    {r.code} · {r.price == null ? '—' : r.price.toFixed(2)}
                  </div>
                </div>
                <div className="text-right">
                  <div className={cn('num text-[12px] font-semibold', pctTone(r.pct))}>{fmtPct(r.pct)}</div>
                  <div className="num text-[9px] text-muted">{fmtAmount(r.amount)}</div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </WidgetShell>
  )
}


const DIM_ORDER = ['index', 'profit', 'money', 'speculation', 'resilience', 'mainline']

function EmotionConfigDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const configQuery = useQuery({
    queryKey: ['market-emotion-config'],
    queryFn: api.marketDashboardEmotionConfig,
    staleTime: 60_000,
  })
  const [draft, setDraft] = useState<MarketEmotionConfig | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (configQuery.data && !draft) {
      setDraft(JSON.parse(JSON.stringify(configQuery.data)))
    }
  }, [configQuery.data, draft])

  const updateTerm = (dim: string, key: string, field: 'weight' | 'low' | 'high', value: number) => {
    setDraft((d) => {
      if (!d) return d
      const next = JSON.parse(JSON.stringify(d)) as MarketEmotionConfig
      const t = next.dimensions[dim]?.terms.find((x) => x.key === key)
      if (t) t[field] = value
      return next
    })
  }

  const updateDimWeight = (dim: string, value: number) => {
    setDraft((d) => {
      if (!d) return d
      const next = JSON.parse(JSON.stringify(d)) as MarketEmotionConfig
      if (next.dimensions[dim]) next.dimensions[dim].weight = value
      return next
    })
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    try {
      await api.saveMarketDashboardEmotionConfig(draft)
      qc.invalidateQueries({ queryKey: ['market-dashboard'] })
      qc.invalidateQueries({ queryKey: ['market-emotion-config'] })
      toast('情绪评分口径已保存（当天快照已重算）', 'success')
      onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const keys = draft ? DIM_ORDER.filter((k) => draft.dimensions[k]) : []
  const others = draft ? Object.keys(draft.dimensions).filter((k) => !keys.includes(k)) : []

  return (
    <Modal
      onClose={onClose}
      ariaLabel="情绪评分口径"
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[720px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Sparkles size={14} className="text-accent" />
        <span className="text-sm font-medium">情绪评分口径</span>
        <span className="text-[11px] text-muted">维度权重 + 子项区间，保存后立即重算当天快照</span>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="ml-auto rounded p-1 text-muted hover:bg-elevated hover:text-foreground"
        >
          <X size={16} />
        </button>
      </div>
      <div className="max-h-[64vh] overflow-y-auto p-3">
        {configQuery.isLoading || !draft ? (
          <PageLoading />
        ) : (
          <>
            {[...keys, ...others].map((k) => {
              const dim = draft.dimensions[k]
              return (
                <div key={k} className="mb-2 rounded-input border border-border/60 p-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-medium">{dim.label}</span>
                    <span className="text-[10px] text-muted">维度权重</span>
                    <input
                      type="number"
                      step="0.1"
                      value={dim.weight}
                      onChange={(e) => updateDimWeight(k, Number(e.target.value))}
                      className="num h-6 w-16 rounded border border-border bg-surface px-1.5 text-right text-[11px] outline-none focus:border-accent"
                    />
                    <span className="ml-auto text-[10px] text-muted">{k}</span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-[1fr_62px_62px_56px] gap-1.5 text-[10px] text-muted">
                    <span>子项</span>
                    <span className="text-right">权重</span>
                    <span className="text-right">下限</span>
                    <span className="text-right">上限</span>
                  </div>
                  {dim.terms.map((t) => (
                    <div key={t.key} className="mt-1 grid grid-cols-[1fr_62px_62px_56px] items-center gap-1.5">
                      <span className="truncate text-[11.5px] text-secondary" title={t.key}>
                        {t.label}
                      </span>
                      <input
                        type="number"
                        step="0.05"
                        value={t.weight}
                        onChange={(e) => updateTerm(k, t.key, 'weight', Number(e.target.value))}
                        className="num h-6 w-full rounded border border-border bg-surface px-1 text-right text-[11px] outline-none focus:border-accent"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={t.low}
                        onChange={(e) => updateTerm(k, t.key, 'low', Number(e.target.value))}
                        className="num h-6 w-full rounded border border-border bg-surface px-1 text-right text-[11px] outline-none focus:border-accent"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={t.high}
                        onChange={(e) => updateTerm(k, t.key, 'high', Number(e.target.value))}
                        className="num h-6 w-full rounded border border-border bg-surface px-1 text-right text-[11px] outline-none focus:border-accent"
                      />
                    </div>
                  ))}
                </div>
              )
            })}
            <div className="rounded-input border border-border/60 p-2.5">
              <div className="mb-1.5 text-[12.5px] font-medium">档位阈值</div>
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    ['strong', '强势'],
                    ['warm', '偏暖'],
                    ['neutral', '震荡'],
                    ['cold', '偏冷'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5 text-[11px] text-muted">
                    {label}
                    <input
                      type="number"
                      step="1"
                      value={draft.thresholds[key]}
                      onChange={(e) =>
                        setDraft((d) =>
                          d ? { ...d, thresholds: { ...d.thresholds, [key]: Number(e.target.value) } } : d,
                        )
                      }
                      className="num h-6 w-full rounded border border-border bg-surface px-1 text-right text-[11px] outline-none focus:border-accent"
                    />
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
      <div className="flex items-center justify-between border-t border-border px-4 py-3">
        <button onClick={onClose} className="text-[12px] text-muted hover:text-foreground">
          取消
        </button>
        <button
          onClick={save}
          disabled={saving || !draft}
          className="rounded-btn bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent/90 disabled:opacity-50"
        >
          {saving ? '保存中…' : '保存并重算'}
        </button>
      </div>
    </Modal>
  )
}

/** 趋势 / 实用监控指标明细：点卡片指标 → 弹出成分/排行列表，点行看 K 线 */
function TrendDetailDialog({
  metric,
  title,
  day,
  onStock,
  onClose,
}: {
  metric: string
  title: string
  day?: string
  onStock: (code?: string | null, name?: string | null) => void
  onClose: () => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['market-trend-detail', metric, day],
    queryFn: () => api.marketDashboardTrendDetail(metric, day),
    staleTime: 60_000,
  })
  const rows: MarketTrendDetailRow[] = data?.rows ?? []
  const indicatorLabel = data?.indicatorLabel ?? ''
  const isTurnover = metric === 'highTurnover' || metric === 'avgTurnover'
  const isVol = metric === 'highVol' || metric === 'avgVolRatio'

  return (
    <Modal
      onClose={onClose}
      ariaLabel={title}
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[860px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-[11px] text-muted">
          {data ? `${data.total} 只${data.total > rows.length ? ` · 显示前 ${rows.length}` : ''}` : ''}
          {day ? ` · ${day}` : ''}
        </span>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="ml-auto rounded p-1 text-muted hover:bg-elevated hover:text-foreground"
        >
          <X size={16} />
        </button>
      </div>
      <div className="max-h-[68vh] overflow-y-auto p-3">
        {isLoading ? (
          <PageLoading />
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-[12px] text-muted">暂无数据（该指标当天没有符合条件的股票）</div>
        ) : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-surface text-[11px] text-muted">
              <tr className="border-b border-border/60">
                <th className="py-1.5 text-left font-normal">名称</th>
                <th className="py-1.5 text-right font-normal">现价</th>
                <th className="py-1.5 text-right font-normal">涨跌幅</th>
                <th className="py-1.5 text-right font-normal">成交额</th>
                <th className="py-1.5 text-right font-normal">换手</th>
                <th className="py-1.5 text-right font-normal">量比</th>
                {indicatorLabel && <th className="py-1.5 text-right font-normal">{indicatorLabel}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const tag = boardTag(r.code)
                return (
                  <tr
                    key={`${r.code}-${r.pct}-${r.value}`}
                    onClick={() => {
                      onClose()
                      onStock(r.code, r.name)
                    }}
                    className="cursor-pointer border-b border-border/30 last:border-b-0 hover:bg-elevated/40"
                  >
                    <td className="py-1.5">
                      <div className="flex items-center gap-1.5">
                        <span>{r.name || r.code}</span>
                        {tag && (
                          <span
                            className={cn(
                              'inline-flex h-3 shrink-0 items-center rounded border px-1 text-[8px] font-bold leading-none',
                              tag.cls,
                            )}
                          >
                            {tag.label}
                          </span>
                        )}
                        <span className="num text-[10px] text-muted">{r.code}</span>
                      </div>
                    </td>
                    <td className="num py-1.5 text-right">{r.price == null ? '—' : r.price.toFixed(2)}</td>
                    <td className={cn('num py-1.5 text-right', pctTone(r.pct))}>{fmtPct(r.pct)}</td>
                    <td className="num py-1.5 text-right text-secondary">{fmtAmount(r.amount)}</td>
                    <td
                      className={cn(
                        'num py-1.5 text-right',
                        isTurnover ? 'text-accent' : 'text-secondary',
                        r.turnoverRate == null && 'text-muted',
                      )}
                    >
                      {r.turnoverRate == null ? '—' : `${r.turnoverRate.toFixed(2)}%`}
                    </td>
                    <td className={cn('num py-1.5 text-right', isVol ? 'text-accent' : 'text-secondary')}>
                      {r.volRatio == null ? '—' : r.volRatio.toFixed(2)}
                    </td>
                    {indicatorLabel && (
                      <td className="num py-1.5 text-right text-secondary">
                        {r.value == null
                          ? '—'
                          : metric === 'broken'
                            ? `${r.value} 次`
                            : metric.startsWith('aboveMa')
                              ? `${r.value > 0 ? '+' : ''}${r.value.toFixed(2)}%`
                              : r.value.toFixed(2)}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="border-t border-border px-4 py-2 text-[11px] text-muted">
        点击任意一行打开该股票 K 线；MA 明细按成交额排序，换手/量比按对应指标排序
      </div>
    </Modal>
  )
}

/** 榜单查看更多：弹窗展示最多 50 条，点行看 K 线 */
function StockListDetailDialog({
  title,
  mode,
  rows,
  onStock,
  onClose,
}: {
  title: string
  mode: 'pct' | 'amount' | 'turnover'
  rows: MarketStockRow[]
  onStock: (code?: string | null, name?: string | null) => void
  onClose: () => void
}) {
  const list = rows.slice(0, 100)
  const highlight = mode === 'amount' ? 'amount' : mode === 'turnover' ? 'turnoverRate' : 'pct'
  return (
    <Modal
      onClose={onClose}
      ariaLabel={title}
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[760px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-[11px] text-muted">{list.length} 条</span>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="ml-auto rounded p-1 text-muted hover:bg-elevated hover:text-foreground"
        >
          <X size={16} />
        </button>
      </div>
      <div className="max-h-[68vh] overflow-y-auto p-3">
        <table className="w-full text-[12px]">
          <thead className="sticky top-0 bg-surface text-[11px] text-muted">
            <tr className="border-b border-border/60">
              <th className="w-8 py-1.5 text-left font-normal">#</th>
              <th className="py-1.5 text-left font-normal">名称</th>
              <th className="py-1.5 text-right font-normal">现价</th>
              <th className="py-1.5 text-right font-normal">涨跌幅</th>
              <th className="py-1.5 text-right font-normal">成交额</th>
              <th className="py-1.5 text-right font-normal">换手</th>
              <th className="py-1.5 text-right font-normal">量比</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r, idx) => {
              const tag = boardTag(r.code)
              return (
                <tr
                  key={`${r.code}-${idx}`}
                  onClick={() => {
                    onClose()
                    onStock(r.code, r.name)
                  }}
                  className="cursor-pointer border-b border-border/30 last:border-b-0 hover:bg-elevated/40"
                >
                  <td className="num py-1.5 text-muted">{idx + 1}</td>
                  <td className="py-1.5">
                    <div className="flex items-center gap-1.5">
                      <span>{r.name || r.code}</span>
                      {tag && (
                        <span
                          className={cn(
                            'inline-flex h-3 shrink-0 items-center rounded border px-1 text-[8px] font-bold leading-none',
                            tag.cls,
                          )}
                        >
                          {tag.label}
                        </span>
                      )}
                      <span className="num text-[10px] text-muted">{r.code}</span>
                    </div>
                  </td>
                  <td className="num py-1.5 text-right">{r.close == null ? '—' : r.close.toFixed(2)}</td>
                  <td className={cn('num py-1.5 text-right', highlight === 'pct' ? 'font-semibold' : '', pctTone(r.pct))}>
                    {fmtPct(r.pct)}
                  </td>
                  <td
                    className={cn(
                      'num py-1.5 text-right',
                      highlight === 'amount' ? 'font-semibold text-foreground' : 'text-secondary',
                    )}
                  >
                    {fmtAmount(r.amount)}
                  </td>
                  <td
                    className={cn(
                      'num py-1.5 text-right',
                      highlight === 'turnoverRate' ? 'font-semibold text-accent' : 'text-secondary',
                      r.turnoverRate == null && 'text-muted',
                    )}
                  >
                    {r.turnoverRate == null ? '—' : `${r.turnoverRate.toFixed(2)}%`}
                  </td>
                  <td className="num py-1.5 text-right text-secondary">
                    {r.volRatio == null ? '—' : r.volRatio.toFixed(2)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="border-t border-border px-4 py-2 text-[11px] text-muted">
        点击任意一行打开该股票 K 线；榜单按当前快照的对应指标排序（最多 100 条）
      </div>
    </Modal>
  )
}

/** 概念热度下钻：弹窗展示概念成分股，点行看 K 线（K 线弹窗 z-index 更高，会置顶） */
function ConceptStocksDialog({
  code,
  name,
  onStock,
  onClose,
}: {
  code: string
  name: string
  onStock: (code?: string | null, name?: string | null) => void
  onClose: () => void
}) {
  const q = useQuery({
    queryKey: ['market-concept-stocks', code],
    queryFn: () => api.conceptStocks(code, 'pct', 1, 100),
    staleTime: 60_000,
  })
  const stocks = q.data?.stocks ?? []
  return (
    <Modal
      onClose={onClose}
      ariaLabel={`${name} 成分股`}
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[820px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Flame size={14} className="text-accent" />
        <span className="text-sm font-medium">{name} · 成分股</span>
        <span className="text-[11px] text-muted">
          {q.data ? `${q.data.total} 只${q.data.total > stocks.length ? ` · 显示前 ${stocks.length}` : ''}` : ''}
        </span>
        <Link
          to={`/analysis/concept?code=${encodeURIComponent(code)}`}
          title="在概念分析页面打开"
          className="ml-auto inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-elevated hover:text-accent"
        >
          概念分析 <ArrowUpRight size={11} />
        </Link>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="rounded p-1 text-muted hover:bg-elevated hover:text-foreground"
        >
          <X size={16} />
        </button>
      </div>
      <div className="max-h-[66vh] overflow-y-auto p-3">
        {q.isLoading ? (
          <PageLoading />
        ) : stocks.length === 0 ? (
          <div className="py-10 text-center text-[12px] text-muted">
            暂无成分数据（该概念成员还没回填，可在任务管理执行「概念成分股回填」）
          </div>
        ) : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-surface text-[11px] text-muted">
              <tr className="border-b border-border/60">
                <th className="py-1.5 text-left font-normal">名称</th>
                <th className="py-1.5 text-right font-normal">现价</th>
                <th className="py-1.5 text-right font-normal">涨跌幅</th>
                <th className="py-1.5 text-right font-normal">成交额</th>
                <th className="py-1.5 text-right font-normal">换手</th>
                <th className="py-1.5 text-right font-normal">量比</th>
                <th className="py-1.5 text-right font-normal">流通市值</th>
              </tr>
            </thead>
            <tbody>
              {stocks.map((s) => {
                const tag = boardTag(s.code)
                return (
                  <tr
                    key={s.code}
                    onClick={() => onStock(s.code, s.name)}
                    className="cursor-pointer border-b border-border/30 last:border-b-0 hover:bg-elevated/40"
                  >
                    <td className="py-1.5">
                      <div className="flex items-center gap-1.5">
                        <span>{s.name || s.code}</span>
                        {tag && (
                          <span
                            className={cn(
                              'inline-flex h-3 shrink-0 items-center rounded border px-1 text-[8px] font-bold leading-none',
                              tag.cls,
                            )}
                          >
                            {tag.label}
                          </span>
                        )}
                        <span className="num text-[10px] text-muted">{s.code}</span>
                      </div>
                    </td>
                    <td className="num py-1.5 text-right">{s.price == null ? '—' : s.price.toFixed(2)}</td>
                    <td className={cn('num py-1.5 text-right', pctTone(s.pct))}>{fmtPct(s.pct)}</td>
                    <td className="num py-1.5 text-right text-secondary">{fmtAmount(s.amount)}</td>
                    <td className="num py-1.5 text-right text-secondary">
                      {s.turnoverRate == null ? '—' : `${s.turnoverRate.toFixed(2)}%`}
                    </td>
                    <td className="num py-1.5 text-right text-secondary">
                      {s.volRatio == null ? '—' : s.volRatio.toFixed(2)}
                    </td>
                    <td className="num py-1.5 text-right text-secondary">{fmtAmount(s.floatCap)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="border-t border-border px-4 py-2 text-[11px] text-muted">
        点击任意一行打开该股票 K 线（股票弹窗会置顶）；按涨跌幅排序
      </div>
    </Modal>
  )
}
