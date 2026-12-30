import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownUp, Loader2, Repeat, Sparkles, X } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Modal } from '@/components/Modal'
import { MarkdownRenderer } from '@/lib/markdown/MarkdownRenderer'
import { streamRpsAnalyze } from '@/lib/conceptRpsStream'

const ROW_HEIGHT = 30
const OVERSCAN = 8
const MIN_DAYS = 7
const MAX_DAYS = 30

function fmtPct(v: number): string {
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function shortDate(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  return m ? `${Number(m[2])}/${m[3]}` : s
}

function pctBg(pct: number): string {
  if (pct >= 5) return 'bg-bull/25'
  if (pct >= 3) return 'bg-bull/18'
  if (pct >= 1) return 'bg-bull/10'
  if (pct > -1) return ''
  if (pct > -3) return 'bg-bear/10'
  if (pct > -5) return 'bg-bear/18'
  return 'bg-bear/25'
}

function rankColor(rank: number, total: number): string {
  if (rank <= 10) return 'text-bull'
  if (total > 20 && rank > total - 10) return 'text-bear'
  return 'text-accent'
}

export function RpsRotationModal({
  onClose,
  kind = 'concept',
}: {
  onClose: () => void
  kind?: 'concept' | 'industry'
}) {
  const entity = kind === 'industry' ? '行业' : '概念'
  const [days, setDays] = useState(12)
  const [reversed, setReversed] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [focus, setFocus] = useState('')
  const [analysis, setAnalysis] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisMeta, setAnalysisMeta] = useState<string>('')
  const [analysisError, setAnalysisError] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const analysisRef = useRef<HTMLDivElement>(null)

  const { data, isLoading, isError } = useQuery({
    queryKey: [`${kind}-rps`, days],
    queryFn: async () => {
      if (kind === 'industry') {
        const r = await api.industryRps(days)
        return { dates: r.dates, columns: r.columns, count: r.industryCount }
      }
      const r = await api.conceptRps(days)
      return { dates: r.dates, columns: r.columns, count: r.conceptCount }
    },
    staleTime: 2 * 60_000,
  })

  const dates = data?.dates ?? []
  const columns = data?.columns ?? {}
  const itemCount = data?.count ?? 0

  const rowCount = useMemo(
    () => dates.reduce((m, d) => Math.max(m, columns[d]?.length ?? 0), 0),
    [dates, columns],
  )

  const scrollRef = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState({ start: 0, end: 30 })

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const start = Math.max(0, Math.floor(el.scrollTop / ROW_HEIGHT) - OVERSCAN)
    const end = Math.min(rowCount, Math.ceil((el.scrollTop + el.clientHeight) / ROW_HEIGHT) + OVERSCAN)
    setRange((r) => (r.start === start && r.end === end ? r : { start, end }))
  }, [rowCount])

  useEffect(() => {
    handleScroll()
  }, [handleScroll, rowCount, days])

  const rawIdx = useCallback(
    (displayIdx: number) => (reversed ? rowCount - 1 - displayIdx : displayIdx),
    [reversed, rowCount],
  )

  const selectedRow = useMemo(() => {
    if (!selected) return null
    return dates.map((d) => {
      const col = columns[d] ?? []
      const i = col.findIndex(([name]) => name === selected)
      return i >= 0 ? { rank: i + 1, pct: col[i][1] } : null
    })
  }, [selected, dates, columns])

  useEffect(() => {
    if (analysisRef.current) analysisRef.current.scrollTop = analysisRef.current.scrollHeight
  }, [analysis])

  const runAnalysis = async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setAnalyzing(true)
    setAnalysis('')
    setAnalysisError('')
    setAnalysisMeta('')
    try {
      await streamRpsAnalyze({
        days,
        focus,
        kind,
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev.type === 'meta') setAnalysisMeta(ev.summary ?? '')
          else if (ev.type === 'delta') setAnalysis((a) => a + ev.content)
          else if (ev.type === 'error') setAnalysisError(ev.message)
        },
      })
    } catch (e) {
      if (!controller.signal.aborted) {
        setAnalysisError(e instanceof Error ? e.message : '分析失败')
      }
    } finally {
      setAnalyzing(false)
    }
  }

  return (
    <Modal
      onClose={() => {
        abortRef.current?.abort()
        onClose()
      }}
      ariaLabel={`${entity}涨幅轮动`}
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="flex h-[88vh] w-[94vw] max-w-[1200px] flex-col rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2.5">
        <Repeat size={15} className="text-accent" />
        <span className="text-sm font-medium">{entity}涨幅轮动</span>
        <span className="text-[11px] text-muted">
          {itemCount > 0 ? `${dates.length} 天 · ${itemCount} 个${entity}` : '暂无数据'}
        </span>
        <button
          onClick={() => {
            abortRef.current?.abort()
            onClose()
          }}
          aria-label="关闭"
          className="ml-auto rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          <X size={16} />
        </button>
      </div>

      {/* AI 轮动分析 */}
      <div className="flex max-h-[36%] shrink-0 flex-col border-b border-border">
        <div className="flex shrink-0 items-center gap-2 bg-elevated/30 px-4 py-1.5">
          <Sparkles size={13} className={cn('text-accent/70', analyzing && 'animate-pulse')} />
          <span className="shrink-0 text-[11px] text-muted">AI 轮动分析</span>
          {analysisMeta && <span className="truncate text-[11px] text-accent/80">{analysisMeta}</span>}
          <div className="ml-auto flex items-center gap-1.5">
            <input
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              placeholder="关注点（可选）"
              disabled={analyzing}
              className="h-6 w-32 rounded-btn border border-border bg-elevated/50 px-2 text-[11px] text-foreground outline-none placeholder:text-muted focus:border-accent/40 disabled:opacity-50"
            />
            <button
              onClick={runAnalysis}
              disabled={analyzing || !rowCount}
              className="inline-flex h-6 items-center gap-1 rounded-btn border border-accent/30 bg-accent/10 px-2 text-[11px] text-accent transition-colors hover:bg-accent/20 disabled:opacity-50"
            >
              {analyzing ? (
                <>
                  <Loader2 size={11} className="animate-spin" /> 分析中
                </>
              ) : analysis ? (
                '重新分析'
              ) : (
                '生成分析'
              )}
            </button>
          </div>
        </div>
        <div ref={analysisRef} className="min-h-0 flex-1 overflow-y-auto">
          {analysisError ? (
            <div className="px-4 py-3 text-[11.5px] text-danger">{analysisError}</div>
          ) : analysis || analyzing ? (
            <div className="px-4 py-2.5 text-[12px]">
              <MarkdownRenderer content={analysis} />
              {analyzing && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent align-middle" />}
            </div>
          ) : (
            <div className="px-4 py-3 text-center text-[11px] text-muted">
              点击「生成分析」，AI 会从主线研判 / 新晋强势 / 退潮预警 / 轮动节奏等角度解读最近 {days} 天的{entity}轮动
            </div>
          )}
        </div>
      </div>

      {/* 工具栏 */}
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted">天数</span>
          <input
            type="range"
            min={MIN_DAYS}
            max={MAX_DAYS}
            step={1}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="w-28 accent-[hsl(var(--accent))]"
          />
          <span className="num w-5 text-[11px] text-secondary">{days}</span>
        </div>
        <button
          onClick={() => setReversed((v) => !v)}
          className={cn(
            'inline-flex items-center gap-1 rounded-btn border px-2 py-1 text-[11px] transition-colors',
            reversed ? 'border-accent/30 bg-accent/10 text-accent' : 'border-border text-muted hover:text-secondary',
          )}
          title="翻转排序（高↔低）"
        >
          <ArrowDownUp size={11} /> {reversed ? '低→高' : '高→低'}
        </button>
        {selected && (
          <button onClick={() => setSelected(null)} className="text-[11px] text-accent hover:underline">
            取消追踪「{selected}」
          </button>
        )}
        <span className="ml-auto text-[10.5px] text-muted">每列按当日涨幅排序 · 点击单元格追踪{entity}排名变化</span>
      </div>

      {/* 矩阵 */}
      <div className="min-h-0 flex-1">
        {isLoading ? (
          <div className="flex h-full items-center justify-center text-[12px] text-muted">
            <Loader2 size={15} className="mr-2 animate-spin" /> 加载轮动矩阵…
          </div>
        ) : isError || rowCount === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-[12px] text-muted">
            <div>暂无{entity}历史数据</div>
            <div className="text-[11px]">请先在{entity}分析页补档，或等待每日快照积累</div>
          </div>
        ) : (
          <div ref={scrollRef} onScroll={handleScroll} className="h-full overflow-auto">
            <table className="min-w-full border-collapse">
              <thead className="sticky top-0 z-20 bg-surface">
                <tr>
                  <th className="sticky left-0 z-30 w-10 border-b border-r border-border/40 bg-surface px-1 py-1.5 text-[10px] font-normal text-muted">
                    #
                  </th>
                  {dates.map((d) => (
                    <th
                      key={d}
                      className="whitespace-nowrap border-b border-border/40 px-2 py-1.5 text-center text-[10px] font-normal text-muted"
                      title={d}
                    >
                      {shortDate(d)}
                    </th>
                  ))}
                </tr>
                {selected && selectedRow && (
                  <tr className="border-b border-accent/20 bg-accent/5">
                    <td className="sticky left-0 z-30 border-r border-border/40 bg-surface px-1 py-1 text-center">
                      <span className="block max-w-[44px] truncate text-[10px] text-accent" title={selected}>
                        {selected}
                      </span>
                    </td>
                    {selectedRow.map((cell, i) => (
                      <td key={i} className="whitespace-nowrap px-2 py-1 text-center">
                        {cell ? (
                          <div className="flex flex-col items-center gap-0.5 leading-tight">
                            <span className={cn('num text-[11px] font-medium', rankColor(cell.rank, itemCount))}>
                              #{cell.rank}
                            </span>
                            <span className={cn('num text-[10px]', cell.pct > 0 ? 'text-bull' : cell.pct < 0 ? 'text-bear' : 'text-muted')}>
                              {fmtPct(cell.pct)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[10px] text-muted/40">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                )}
              </thead>
              <tbody>
                {range.start > 0 && (
                  <tr style={{ height: range.start * ROW_HEIGHT }}>
                    <td colSpan={dates.length + 1} />
                  </tr>
                )}
                {Array.from({ length: Math.max(0, range.end - range.start) }, (_, k) => {
                  const displayIdx = range.start + k
                  const ri = rawIdx(displayIdx)
                  return (
                    <tr key={displayIdx} style={{ height: ROW_HEIGHT }} className="border-b border-border/30">
                      <td className="sticky left-0 z-10 border-r border-border/40 bg-surface px-1 text-center text-[10px] text-muted">
                        {displayIdx + 1}
                      </td>
                      {dates.map((d) => {
                        const cell = columns[d]?.[ri]
                        if (!cell) {
                          return (
                            <td key={d} className="px-2 py-1 text-center text-muted/40">
                              <span className="text-[10px]">—</span>
                            </td>
                          )
                        }
                        const [name, pct] = cell
                        const isSel = selected === name
                        return (
                          <td
                            key={d}
                            onClick={() => setSelected((cur) => (cur === name ? null : name))}
                            className={cn(
                              'cursor-pointer whitespace-nowrap px-2 py-1 text-center transition-colors',
                              pctBg(pct),
                              isSel && 'bg-accent/20 ring-1 ring-inset ring-accent',
                            )}
                            title={`${name} ${fmtPct(pct)}`}
                          >
                            <div className="flex flex-col items-center gap-0.5 leading-tight">
                              <span
                                className={cn('max-w-[96px] truncate text-[11px]', isSel ? 'font-medium text-accent' : 'text-secondary')}
                              >
                                {name}
                              </span>
                              <span className={cn('num text-[10px]', pct > 0 ? 'text-bull' : pct < 0 ? 'text-bear' : 'text-muted')}>
                                {fmtPct(pct)}
                              </span>
                            </div>
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
                {range.end < rowCount && (
                  <tr style={{ height: (rowCount - range.end) * ROW_HEIGHT }}>
                    <td colSpan={dates.length + 1} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}
