import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Sparkles, Loader2, Trash2, History as HistoryIcon, LineChart } from 'lucide-react'
import { api, type AnalysisReport } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { StockSearch } from '@/components/StockSearch'
import { PageLoading } from '@/components/PageLoading'
import { AnalysisKChart } from '@/components/AnalysisKChart'
import { MarkdownRenderer } from '@/lib/markdown/MarkdownRenderer'
import { analyzeStockStream, findTodayReport } from '@/lib/stockAnalysisStream'

const GROUPS: Array<{ key: string; label: string }> = [
  { key: 'sr', label: '支撑压力' },
  { key: 'pivot', label: '枢轴点' },
  { key: 'fib', label: '斐波那契' },
  { key: 'round', label: '整数关口' },
]

type Phase = 'loading' | 'streaming' | 'done' | 'error'

interface Task {
  status: Phase
  content: string
  error: string
  summary: string
  close: number | null
}

/** AI 个股分析页：搜索 → 关键价位日K → AI 四维报告（流式） + 历史报告 */
export default function AiAnalysis() {
  const codeMap = useCodeMap()
  const qc = useQueryClient()

  const [symbol, setSymbol] = useState('')
  const [focus, setFocus] = useState('')
  const [groups, setGroups] = useState<string[]>(['sr', 'pivot'])
  const [task, setTask] = useState<Task | null>(null)
  const [confirm, setConfirm] = useState<AnalysisReport | null>(null)
  const [viewing, setViewing] = useState<AnalysisReport | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  const today = dayjs().format('YYYY-MM-DD')
  const start = dayjs().subtract(1, 'year').format('YYYY-MM-DD')

  const klineQuery = useQuery({
    queryKey: QK.kline(symbol, start, today),
    queryFn: () => api.kline(symbol, start, today),
    enabled: !!symbol,
    staleTime: 60_000,
  })

  const levelsQuery = useQuery({
    queryKey: ['stock-levels', symbol],
    queryFn: () => api.stockLevels(symbol, 120),
    enabled: !!symbol,
    staleTime: 60_000,
  })

  const reportsQuery = useQuery({
    queryKey: ['analysis-reports'],
    queryFn: () => api.analysisReports(100),
    staleTime: 30_000,
  })
  const reports = reportsQuery.data ?? []

  // 报告流式生成时自动滚到底
  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [task?.content])

  const name = symbol ? lookupName(codeMap, symbol) : ''

  const startAnalyze = async (force = false) => {
    if (!symbol) return
    if (!force) {
      const todayReport = findTodayReport(reports, symbol)
      if (todayReport) {
        setConfirm(todayReport)
        return
      }
    }
    setConfirm(null)
    setTask({ status: 'loading', content: '', error: '', summary: '', close: null })
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    try {
      await analyzeStockStream({
        code: symbol,
        focus,
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev.type === 'meta') {
            setTask((t) => (t ? { ...t, status: 'streaming', summary: ev.summary, close: ev.close } : t))
          } else if (ev.type === 'delta') {
            setTask((t) => (t ? { ...t, status: 'streaming', content: t.content + ev.content } : t))
          } else if (ev.type === 'error') {
            setTask((t) => (t ? { ...t, status: 'error', error: ev.message } : t))
          } else if (ev.type === 'done') {
            setTask((t) => (t ? { ...t, status: 'done' } : t))
          }
        },
        onDone: async ({ content, summary, close, levels }) => {
          try {
            await api.saveAnalysisReport({
              code: symbol,
              name,
              focus,
              content,
              summary,
              closePrice: close,
              levelsJson: JSON.stringify(levels),
            })
            qc.invalidateQueries({ queryKey: ['analysis-reports'] })
          } catch {
            toast('报告已生成，但保存失败', 'error')
          }
        },
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!controller.signal.aborted) {
        setTask((t) => (t ? { ...t, status: 'error', error: msg } : t))
      }
    }
  }

  const busy = task?.status === 'loading' || task?.status === 'streaming'
  const levels = levelsQuery.data?.levels ?? {}
  const close = levelsQuery.data?.close ?? null

  const reportOpen = !!task || !!viewing
  const reportContent = task ? task.content : (viewing?.content ?? '')
  const reportTitleName = task ? name || symbol : (viewing?.name || lookupName(codeMap, viewing?.code ?? '') || viewing?.code || '')

  const deleteReport = async (r: AnalysisReport) => {
    try {
      await api.deleteAnalysisReport(r.id)
      qc.invalidateQueries({ queryKey: ['analysis-reports'] })
      if (viewing?.id === r.id) setViewing(null)
      toast('已删除', 'success')
    } catch {
      toast('删除失败', 'error')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-lg font-semibold">AI 分析</h1>
          <div className="mt-0.5 text-[12px] text-muted">日 K · 关键价位 · AI 四维分析（技术 / 基本面 / 财务 / 消息面）</div>
        </div>

        <div className="w-[260px]">
          <StockSearch
            value={symbol}
            onChange={(c) => setSymbol(c)}
            types="GP-A,GP-A-KCB,GP-B,ETF"
            placeholder="输入代码、名称或拼音首字母"
          />
        </div>
        <input
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
          placeholder="关注点（可选，如：量能变化）"
          className="h-8 w-[220px] rounded-input border border-border bg-elevated px-2.5 text-[13px] text-foreground outline-none transition-colors placeholder:text-muted focus:border-accent"
        />
        <button
          onClick={() => startAnalyze(false)}
          disabled={!symbol || busy}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-accent/40 bg-accent/15 px-3 text-[12.5px] font-medium text-accent transition-colors hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          AI 个股分析
        </button>
      </div>

      {!symbol ? (
        <Card className="flex h-72 flex-col items-center justify-center gap-2 text-sm text-muted">
          <LineChart size={28} className="text-muted/60" />
          <div>选择一只股票开始分析</div>
          <div className="text-[12px]">查看日 K 与关键价位，并让 AI 做技术面 / 基本面 / 财务面 / 消息面综合分析</div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          {/* 图表 */}
          <Card className="p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <LineChart size={15} className="text-accent" />
                <span className="text-sm font-medium">{name || symbol}</span>
                <span className="num text-[11.5px] text-muted">{symbol}</span>
                <span className="num text-[15px] font-semibold text-foreground">{close?.toFixed(2) ?? '—'}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {GROUPS.map((g) => (
                  <button
                    key={g.key}
                    onClick={() =>
                      setGroups((s) => (s.includes(g.key) ? s.filter((x) => x !== g.key) : [...s, g.key]))
                    }
                    className={cn(
                      'rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                      groups.includes(g.key)
                        ? 'border-accent/40 bg-accent/10 text-accent'
                        : 'border-border text-muted hover:text-secondary',
                    )}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
            {klineQuery.isLoading || levelsQuery.isLoading ? (
              <PageLoading />
            ) : (klineQuery.data?.length ?? 0) === 0 ? (
              <div className="flex h-72 items-center justify-center text-sm text-muted">暂无日K数据</div>
            ) : (
              <AnalysisKChart data={klineQuery.data ?? []} levels={levels} groups={groups} height={500} />
            )}
          </Card>

          {/* 历史报告 */}
          <Card className="p-0">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
              <HistoryIcon size={14} className="text-accent" />
              <span className="text-[12.5px] font-medium">历史报告</span>
              {reports.length > 0 && <span className="ml-auto text-[11px] text-muted">{reports.length}</span>}
            </div>
            {reportsQuery.isLoading ? (
              <div className="flex h-32 items-center justify-center text-[12px] text-muted">加载中…</div>
            ) : reports.length === 0 ? (
              <div className="px-3 py-10 text-center text-[12px] text-muted">还没有分析报告</div>
            ) : (
              <div className="max-h-[560px] overflow-y-auto p-2">
                {reports.map((r) => (
                  <div
                    key={r.id}
                    className="group mb-1.5 rounded-input border border-border/50 bg-elevated/20 p-2.5 transition-colors hover:bg-elevated/50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button onClick={() => setViewing(r)} className="min-w-0 flex-1 text-left">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium">
                            {r.name || lookupName(codeMap, r.code) || r.code}
                          </span>
                          <span className="num shrink-0 text-[10.5px] text-muted">{r.code}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-muted">
                          <span>{r.createdTime ?? ''}</span>
                          {r.closePrice != null && <span className="num">价 {Number(r.closePrice).toFixed(2)}</span>}
                        </div>
                        {r.summary && <div className="mt-1 truncate text-[11px] text-muted">{r.summary}</div>}
                      </button>
                      <button
                        onClick={() => deleteReport(r)}
                        className="shrink-0 rounded p-1 text-muted/60 opacity-0 transition-colors hover:text-danger group-hover:opacity-100"
                        title="删除"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 已有今日报告 → 二次确认 */}
      {confirm && (
        <Modal
          onClose={() => setConfirm(null)}
          ariaLabel="已有分析报告"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[420px] max-w-[92vw] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="border-b border-border px-4 py-3 text-sm font-medium">该股票今天已有分析报告</div>
          <div className="p-4 text-[12.5px] leading-relaxed text-secondary">
            <div>
              最近一次生成于 <span className="text-foreground">{confirm.createdTime ?? ''}</span>
            </div>
            {confirm.focus && <div className="mt-1 text-muted">关注点：{confirm.focus}</div>}
            <div className="mt-2 text-muted">可以查看历史，也可以重新生成一份新报告。</div>
          </div>
          <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
            <button
              onClick={() => {
                setViewing(confirm)
                setConfirm(null)
              }}
              className="rounded-btn border border-border px-3 py-1.5 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
            >
              查看历史
            </button>
            <button
              onClick={() => startAnalyze(true)}
              className="rounded-btn border border-accent/40 bg-accent/15 px-3 py-1.5 text-[12.5px] font-medium text-accent transition-colors hover:bg-accent/25"
            >
              重新分析
            </button>
          </div>
        </Modal>
      )}

      {/* 报告弹窗（流式 / 历史查看） */}
      {reportOpen && (
        <Modal
          onClose={() => {
            abortRef.current?.abort()
            setTask(null)
            setViewing(null)
          }}
          ariaLabel="AI 分析报告"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[92vw] max-w-[900px] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div className="flex min-w-0 items-baseline gap-2 text-sm font-medium">
              <span className="truncate">{reportTitleName}</span>
              <span className="num text-[11.5px] font-normal text-muted">
                {task ? symbol : viewing?.code}
              </span>
              <span className="text-[11.5px] font-normal text-muted">AI 个股分析</span>
              {task?.status === 'streaming' && (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-accent">
                  <Loader2 size={11} className="animate-spin" /> 生成中…
                </span>
              )}
              {task?.status === 'done' && <span className="text-[11.5px] text-bull">已完成</span>}
              {task?.status === 'error' && <span className="text-[11.5px] text-bear">失败</span>}
            </div>
            <button
              onClick={() => {
                abortRef.current?.abort()
                setTask(null)
                setViewing(null)
              }}
              aria-label="关闭"
              className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            >
              ✕
            </button>
          </div>

          {(task?.summary || viewing?.summary) && (
            <div className="border-b border-border/60 px-4 py-2 text-[11.5px] text-muted">
              {task?.summary || viewing?.summary}
              {task?.close != null && <span className="num ml-2">现价 {task.close.toFixed(2)}</span>}
              {viewing?.closePrice != null && (
                <span className="num ml-2">现价 {Number(viewing.closePrice).toFixed(2)}</span>
              )}
            </div>
          )}

          <div ref={bodyRef} className="max-h-[68vh] overflow-y-auto px-5 py-4">
            {task?.status === 'loading' && !task.content ? (
              <div className="flex h-40 items-center justify-center text-sm text-muted">
                <Loader2 size={16} className="mr-2 animate-spin" /> 正在准备数据…
              </div>
            ) : task?.status === 'error' && !task.content ? (
              <div className="rounded-input border border-bear/30 bg-bear/10 px-3 py-2 text-[12.5px] text-bear">
                {task.error}
              </div>
            ) : reportContent ? (
              <MarkdownRenderer content={reportContent} />
            ) : (
              <div className="flex h-40 items-center justify-center text-sm text-muted">暂无内容</div>
            )}
            {task?.status === 'error' && task.content && (
              <div className="mt-3 rounded-input border border-bear/30 bg-bear/10 px-3 py-2 text-[12px] text-bear">
                {task.error}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-border px-4 py-3">
            <div className="text-[11px] text-muted">
              {task ? (task.status === 'done' ? '报告已保存到历史' : '') : viewing ? viewing.createdTime ?? '' : ''}
            </div>
            <div className="flex items-center gap-2">
              {(task?.status === 'done' || task?.status === 'error') && (
                <button
                  onClick={() => startAnalyze(true)}
                  className="rounded-btn border border-border px-3 py-1.5 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
                >
                  重新分析
                </button>
              )}
              <button
                onClick={() => {
                  abortRef.current?.abort()
                  setTask(null)
                  setViewing(null)
                }}
                className="rounded-btn bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-accent/90"
              >
                关闭
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
