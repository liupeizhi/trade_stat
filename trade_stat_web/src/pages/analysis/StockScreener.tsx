import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Filter, GripVertical, Loader2, Sparkles } from 'lucide-react'
import { api, type ScreenerPreset, type ScreenerResult, type ScreenerRow } from '@/lib/api'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { StockChartModal } from '@/components/StockChartModal'

const TAG_CLS: Record<string, string> = {
  均线多头: 'bg-bull/12 text-bull',
  '60日新高': 'bg-bull/12 text-bull',
  '60日新低': 'bg-bear/12 text-bear',
  破位: 'bg-bear/12 text-bear',
  ST: 'bg-warning/15 text-warning',
  微盘: 'bg-warning/15 text-warning',
  放量: 'bg-accent/12 text-accent',
  'MA20走平': 'bg-accent/12 text-accent',
  'MA20拐头': 'bg-accent/12 text-accent',
  '5日量增': 'bg-bull/10 text-bull',
  突破回调: 'bg-warning/15 text-warning',
  擒龙战法: 'bg-bull/15 text-bull',
  核心策略: 'bg-bull/15 text-bull',
  擒龙形态: 'bg-accent/15 text-accent',
}

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function fmtAmount(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  if (v >= 10000) return `${(v / 10000).toFixed(2)} 万亿`
  if (v >= 1) return `${v.toFixed(2)} 亿`
  return `${(v * 10000).toFixed(0)} 万`
}

function fmtMv(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  if (v >= 10000) return `${(v / 10000).toFixed(2)} 万亿`
  return `${v.toFixed(1)} 亿`
}

function pctTone(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v === 0) return 'text-muted'
  return v > 0 ? 'text-bull' : 'text-bear'
}

function boardTag(code?: string | null): { label: string; cls: string } | null {
  if (!code) return null
  if (code.startsWith('688') || code.startsWith('689')) return { label: '科', cls: 'border-amber-400/40 text-amber-500' }
  if (code.startsWith('300') || code.startsWith('301')) return { label: '创', cls: 'border-sky-400/40 text-sky-500' }
  if (code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) return { label: '北', cls: 'border-purple-400/40 text-purple-500' }
  if (code.startsWith('6')) return { label: '沪', cls: 'border-red-400/40 text-red-400' }
  return { label: '深', cls: 'border-emerald-400/40 text-emerald-500' }
}

/** 选股器：预置成熟条件 + 自然语言条件 → 大模型解析/复核 → 全 A 股筛选结果 */
export default function StockScreener() {
  const presetsQuery = useQuery({
    queryKey: ['screener-presets'],
    queryFn: api.screenerPresets,
    staleTime: 10 * 60_000,
  })
  const [query, setQuery] = useState('')
  const [activePreset, setActivePreset] = useState<string | null>(null)
  const [aiReview, setAiReview] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ScreenerResult | null>(null)
  const [chart, setChart] = useState<{ code: string; name?: string } | null>(null)

  const [presets, setPresets] = useState<ScreenerPreset[]>([])
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)

  useEffect(() => {
    if (presetsQuery.data) setPresets(presetsQuery.data)
  }, [presetsQuery.data])

  const reorderPresets = async (from: number, to: number) => {
    if (from === to) return
    const prev = presets
    const next = [...presets]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setPresets(next)
    try {
      await api.saveScreenerPresetOrder(next.map((p) => p.id))
      toast('预置条件顺序已保存', 'success')
    } catch (e) {
      setPresets(prev)
      toast(e instanceof Error ? e.message : '保存顺序失败', 'error')
    }
  }

  const execute = async (payload: {
    presetId?: string
    query?: string
    aiReview: boolean
  }) => {
    setLoading(true)
    setError('')
    try {
      const res = await api.screenerRun(payload)
      setResult(res)
    } catch (e) {
      const msg = e instanceof Error ? e.message : '选股失败'
      setError(msg)
      toast(msg, 'error')
    } finally {
      setLoading(false)
    }
  }

  const runPreset = (p: ScreenerPreset) => {
    if (loading) return
    setActivePreset(p.id)
    setQuery(p.description)
    void execute({ presetId: p.id, aiReview })
  }

  const runQuery = () => {
    if (loading) return
    const q = query.trim()
    if (!q) {
      toast('请输入选股条件，或点击一个预置条件', 'error')
      return
    }
    setActivePreset(null)
    void execute({ query: q, aiReview })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Filter size={18} className="text-accent" /> 选股器
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            全 A 股条件筛选 · 预置成熟条件 · 自然语言由大模型解析并复核候选股
            {result?.day ? ` · 数据日 ${result.day}` : ''}
          </div>
        </div>
      </div>

      {/* 输入条件 */}
      <Card className="p-3">
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles size={14} className="text-accent" />
            <span className="text-[12.5px] font-medium">选股条件</span>
            <span className="text-[11px] text-muted">
              用自然语言描述，例如「放量上涨、站上60日均线、市值50到300亿、换手率3%到15%、不是ST」
            </span>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <textarea
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              rows={2}
              placeholder="输入选股条件，例如：今天放量突破、均线多头、总市值30~200亿、换手率5%以上、排除破位和ST"
              className="min-h-[54px] min-w-[260px] flex-1 resize-y rounded-input border border-border bg-surface px-3 py-2 text-[12.5px] text-foreground outline-none placeholder:text-muted focus:border-accent"
            />
            <div className="flex flex-col gap-2">
              <button
                onClick={runQuery}
                disabled={loading}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-btn bg-accent px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-accent/90 disabled:opacity-50"
              >
                {loading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {loading ? '选股中…' : 'AI 选股'}
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
                <input
                  type="checkbox"
                  checked={aiReview}
                  onChange={(e) => setAiReview(e.target.checked)}
                  className="accent-[hsl(var(--accent))]"
                />
                AI 复核候选股（较慢）
              </label>
            </div>
          </div>
        </div>
      </Card>

      {/* 预置条件 */}
      <div>
        <div className="mb-2 flex items-center gap-2">
          <span className="text-[12.5px] font-medium">预置条件</span>
          <span className="text-[11px] text-muted">点击卡片直接筛选 · 拖拽左侧手柄调整顺序（自动保存）</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {presetsQuery.isLoading ? (
            <div className="col-span-full py-6 text-center text-[12px] text-muted">加载预置条件…</div>
          ) : presetsQuery.isError ? (
            <div className="col-span-full py-6 text-center text-[12px] text-bear">预置条件加载失败</div>
          ) : (
            presets.map((p, idx) => (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => { if (!loading) runPreset(p) }}
                onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !loading) { e.preventDefault(); runPreset(p) } }}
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
                  setDragIdx(null)
                  setDragOverIdx(null)
                  if (from !== null) void reorderPresets(from, idx)
                }}
                className={cn(
                  'flex cursor-pointer items-start gap-2 rounded-card border bg-surface px-2.5 py-2.5 text-left transition-colors',
                  loading && 'pointer-events-none opacity-60',
                  dragIdx === idx
                    ? 'border-accent/60 bg-accent/5 opacity-70'
                    : dragOverIdx === idx && dragIdx !== null
                      ? 'border-accent/60 bg-accent/5'
                      : activePreset === p.id
                        ? 'border-accent/60 bg-accent/5'
                        : 'border-border hover:border-accent/40 hover:bg-elevated/40',
                )}
              >
                <button
                  type="button"
                  draggable
                  onClick={(e) => e.stopPropagation()}
                  onDragStart={(e) => {
                    setDragIdx(idx)
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', String(idx))
                  }}
                  onDragEnd={() => {
                    setDragIdx(null)
                    setDragOverIdx(null)
                  }}
                  className="mt-0.5 inline-flex h-5 w-5 shrink-0 cursor-grab items-center justify-center rounded text-muted transition-colors hover:bg-elevated hover:text-foreground active:cursor-grabbing"
                  title="拖拽调整顺序"
                  aria-label="拖拽调整顺序"
                >
                  <GripVertical size={13} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cn('text-[12.5px] font-medium', activePreset === p.id ? 'text-accent' : 'text-foreground')}>
                      {p.name}
                    </span>
                    <span className="ml-auto text-[10px] text-muted">{p.ruleSummary?.length ?? 0} 条规则</span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted">{p.description}</div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 结果 */}
      {loading ? (
        <Card className="flex h-40 flex-col items-center justify-center gap-2 text-[12.5px] text-muted">
          <Loader2 size={18} className="animate-spin text-accent" />
          <div>正在解析条件并筛选全 A 股{aiReview ? '，随后由大模型复核候选股…' : '…'}</div>
          <div className="text-[11px]">AI 解析/复核约需 10~20 秒</div>
        </Card>
      ) : error ? (
        <Card className="flex h-32 items-center justify-center px-4 text-center text-[12.5px] text-bear">{error}</Card>
      ) : result ? (
        <div className="flex flex-col gap-3">
          <Card className="p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] font-medium">筛选结果</span>
              <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                全市场 {result.universe} 只 → 命中 {result.matched} 只
              </span>
              <span className="text-[11px] text-muted">
                显示前 {result.rows.length} 条 · 按{sortLabel(result.sortBy)}排序
              </span>
              {result.matched > result.rows.length && (
                <span className="text-[11px] text-muted">命中较多时只展示排序靠前的部分</span>
              )}
              {result.presetName && <span className="text-[11px] text-muted">条件：{result.presetName}</span>}
              {result.aiPickedCount != null && result.aiPickedCount > 0 && (
                <span className="rounded-full bg-bull/10 px-2 py-0.5 text-[11px] text-bull">
                  AI 复核入选 {result.aiPickedCount} 只
                </span>
              )}
            </div>
            {result.explain && (
              <div className="mt-2 text-[12px] text-secondary">
                <span className="text-muted">条件理解：</span>
                {result.explain}
              </div>
            )}
            {result.ruleSummary?.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {result.ruleSummary.map((s, i) => (
                  <span key={`${s}-${i}`} className="rounded bg-elevated px-1.5 py-0.5 text-[10.5px] text-secondary">
                    {s}
                  </span>
                ))}
              </div>
            )}
            {result.aiSummary && (
              <div className="mt-2 rounded-input border border-accent/25 bg-accent/5 px-3 py-2 text-[12px] leading-relaxed text-secondary">
                <span className="mr-1 text-accent">AI 复核：</span>
                {result.aiSummary}
              </div>
            )}
            {result.aiReviewError && (
              <div className="mt-2 rounded-input border border-warning/30 bg-warning/10 px-3 py-1.5 text-[11.5px] text-warning">
                {result.aiReviewError}
              </div>
            )}
          </Card>

          <Card className="p-0">
            {result.rows.length === 0 ? (
              <div className="flex h-36 flex-col items-center justify-center gap-1 text-[12px] text-muted">
                <div>没有符合条件的股票</div>
                <div className="text-[11px]">可以放宽条件，或换一个预置条件试试</div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1120px] text-[12px]">
                  <thead className="text-[11px] text-muted">
                    <tr className="border-b border-border/60">
                      <th className="w-9 px-2 py-2 text-left font-normal">#</th>
                      <th className="px-2 py-2 text-left font-normal">名称 / 标签</th>
                      <th className="px-2 py-2 text-right font-normal">现价</th>
                      <th className="px-2 py-2 text-right font-normal">涨跌幅</th>
                      <th className="px-2 py-2 text-right font-normal">换手</th>
                      <th className="px-2 py-2 text-right font-normal">量比</th>
                      <th className="px-2 py-2 text-right font-normal">5日量变</th>
                      <th className="px-2 py-2 text-right font-normal">涨跌量比</th>
                      <th className="px-2 py-2 text-right font-normal">成交额</th>
                      <th className="px-2 py-2 text-right font-normal">总市值</th>
                      <th className="px-2 py-2 text-right font-normal">距MA20</th>
                      <th className="px-2 py-2 text-right font-normal">近20日</th>
                      <th className="px-2 py-2 text-left font-normal">行业</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r, idx) => (
                      <ScreenerTableRow key={r.code} row={r} index={idx} onOpen={setChart} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="border-t border-border px-3 py-2 text-[11px] text-muted">
              点击任意一行打开 K 线；预置条件为确定性规则筛选，AI 复核会从候选中剔除风险标的并给出理由
            </div>
          </Card>
        </div>
      ) : null}

      {chart && <StockChartModal code={chart.code} name={chart.name} onClose={() => setChart(null)} />}
    </div>
  )
}

function ScreenerTableRow({
  row,
  index,
  onOpen,
}: {
  row: ScreenerRow
  index: number
  onOpen: (v: { code: string; name?: string }) => void
}) {
  const tag = boardTag(row.code)
  return (
    <tr
      onClick={() => onOpen({ code: row.code, name: row.name })}
      className={cn(
        'cursor-pointer border-b border-border/30 align-top last:border-b-0 hover:bg-elevated/40',
        row.aiPicked && 'bg-bull/[0.03]',
      )}
    >
      <td className="num px-2 py-2 text-muted">{index + 1}</td>
      <td className="px-2 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">{row.name}</span>
          {tag && (
            <span className={cn('inline-flex h-3 items-center rounded border px-1 text-[8px] font-bold leading-none', tag.cls)}>
              {tag.label}
            </span>
          )}
          <span className="num text-[10px] text-muted">{row.code}</span>
          {row.aiPicked && (
            <span className="rounded bg-bull/15 px-1 py-px text-[9px] font-medium text-bull">AI 入选</span>
          )}
          {(row.tags ?? []).map((t) => (
            <span key={t} className={cn('rounded px-1 py-px text-[9px]', TAG_CLS[t] ?? 'bg-elevated text-muted')}>
              {t}
            </span>
          ))}
        </div>
        {row.aiReason && (
          <div className="mt-1 max-w-[360px] text-[10.5px] leading-snug text-secondary">
            <span className="text-accent">AI：</span>
            {row.aiReason}
          </div>
        )}
      </td>
      <td className="num px-2 py-2 text-right">{row.price == null ? '—' : row.price.toFixed(2)}</td>
      <td className={cn('num px-2 py-2 text-right', pctTone(row.pct))}>{fmtPct(row.pct)}</td>
      <td className="num px-2 py-2 text-right text-secondary">
        {row.turnoverRate == null ? '—' : `${row.turnoverRate.toFixed(2)}%`}
      </td>
      <td className="num px-2 py-2 text-right text-secondary">
        {row.volRatio == null ? '—' : row.volRatio.toFixed(2)}
      </td>
      <td className={cn('num px-2 py-2 text-right', pctTone(row.vol5Change))}>
        {row.vol5Change == null ? '—' : fmtPct(row.vol5Change)}
      </td>
      <td className="num px-2 py-2 text-right text-secondary">
        {row.upDownVolRatio == null ? '—' : row.upDownVolRatio >= 99 ? '∞' : row.upDownVolRatio.toFixed(2)}
      </td>
      <td className="num px-2 py-2 text-right text-secondary">{fmtAmount(row.amount)}</td>
      <td className="num px-2 py-2 text-right text-secondary">{fmtMv(row.totalMv)}</td>
      <td className={cn('num px-2 py-2 text-right', pctTone(row.ma20Dev))}>
        {row.ma20Dev == null ? '—' : fmtPct(row.ma20Dev)}
      </td>
      <td className={cn('num px-2 py-2 text-right', pctTone(row.gain20))}>
        {row.gain20 == null ? '—' : fmtPct(row.gain20)}
      </td>
      <td className="max-w-[110px] truncate px-2 py-2 text-[11px] text-muted" title={row.industry ?? ''}>
        {row.industry ?? '—'}
      </td>
    </tr>
  )
}

function sortLabel(key: string): string {
  switch (key) {
    case 'pct':
      return '涨跌幅'
    case 'turnoverRate':
      return '换手率'
    case 'volRatio':
      return '量比'
    case 'totalMv':
      return '总市值'
    case 'gain20':
      return '近20日涨幅'
    case 'gain5':
      return '近5日涨幅'
    case 'ma20Dev':
      return '距MA20'
    default:
      return '成交额'
  }
}
