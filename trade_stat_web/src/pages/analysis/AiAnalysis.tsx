import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Sparkles, Loader2, Trash2, History as HistoryIcon, LineChart, Download, Star, Maximize2, Minimize2, List } from 'lucide-react'
import { api, type AnalysisIndustryChain, type AnalysisReport, type AnalysisRisk, type AnalysisSentiment, type PriceLevel } from '@/lib/api'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { StockSearch } from '@/components/StockSearch'
import { PageLoading } from '@/components/PageLoading'
import {
  AnalysisKChart,
  LEVEL_GROUPS,
  groupCount,
  groupedLevelItems,
} from '@/components/AnalysisKChart'
import { MarkdownRenderer, extractMarkdownHeadings } from '@/lib/markdown/MarkdownRenderer'
import { ShareholderPanel } from '@/components/ShareholderPanel'
import { SentimentPanel } from '@/components/SentimentPanel'
import { ReportVisuals } from '@/components/ReportVisuals'
import { ReportChat } from '@/components/ReportChat'
import { downloadReportDocx, downloadReportHtml, type ReportExportPayload } from '@/lib/reportExport'
import { analyzeStockStream, findTodayReport, type AnalysisSources } from '@/lib/stockAnalysisStream'

type Phase = 'loading' | 'streaming' | 'done' | 'error'

interface Task {
  status: Phase
  content: string
  error: string
  summary: string
  close: number | null
  risk?: AnalysisRisk
  sentiment?: AnalysisSentiment
  industryChain?: AnalysisIndustryChain
  levels?: Record<string, PriceLevel[]> | null
  sources?: AnalysisSources
}

interface HistoryPanelProps {
  reports: AnalysisReport[]
  loading: boolean
  variant: 'sidebar' | 'full'
  codeMap: ReturnType<typeof useCodeMap>
  onView: (r: AnalysisReport) => void
  onDelete: (r: AnalysisReport) => void
}

/** 历史报告面板：侧栏（选中股票时）/ 全宽网格（未选股票时默认展示全部） */
function HistoryPanel({ reports, loading, variant, codeMap, onView, onDelete }: HistoryPanelProps) {
  const full = variant === 'full'
  return (
    <Card className="p-0">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <HistoryIcon size={14} className="text-accent" />
        <span className="text-[12.5px] font-medium">历史报告</span>
        {reports.length > 0 && (
          <span className="num ml-auto text-[11px] text-muted">{reports.length} 份</span>
        )}
      </div>
      {loading ? (
        <div className="flex h-32 items-center justify-center text-[12px] text-muted">加载中…</div>
      ) : reports.length === 0 ? (
        <div className="px-3 py-10 text-center text-[12px] text-muted">还没有分析报告</div>
      ) : (
        <div
          className={cn(
            'p-2',
            full
              ? 'grid max-h-[560px] grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3'
              : 'max-h-[560px] overflow-y-auto',
          )}
        >
          {reports.map((r) => (
            <div
              key={r.id}
              className={cn(
                'group rounded-input border border-border/50 bg-elevated/20 p-2.5 transition-colors hover:bg-elevated/50',
                !full && 'mb-1.5',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <button onClick={() => onView(r)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium">
                      {r.name || lookupName(codeMap, r.code) || r.code}
                    </span>
                    <span className="num shrink-0 text-[10.5px] text-muted">{r.code}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted">
                    <span className="num">{r.createdTime ?? ''}</span>
                    {r.closePrice != null && <span className="num">价 {Number(r.closePrice).toFixed(2)}</span>}
                    {r.focus && <span className="truncate">关注：{r.focus}</span>}
                  </div>
                  {r.summary && (
                    <div className="mt-1 overflow-hidden text-[11px] leading-snug text-muted [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">
                      {r.summary}
                    </div>
                  )}
                </button>
                <button
                  onClick={() => onDelete(r)}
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
  )
}

/** AI 个股分析页：搜索 → 关键价位日K → AI 四维报告（流式） + 历史报告 */
export default function AiAnalysis() {
  const codeMap = useCodeMap()
  const qc = useQueryClient()
  const [searchParams] = useSearchParams()
  /** 从「自选/连板/概念」等页面新标签打开时带的股票代码 */
  const codeParam = (searchParams.get('code') ?? '').trim()

  const [symbol, setSymbol] = useState('')
  const [focus, setFocus] = useState('')
  const [groups, setGroups] = useState<string[]>(['sr', 'pivot'])
  const [maPeriods, setMaPeriods] = useState<number[]>([5, 10, 20, 30, 60])
  const [showMacd, setShowMacd] = useState(false)
  const [showKdj, setShowKdj] = useState(false)
  const [task, setTask] = useState<Task | null>(null)
  const [confirm, setConfirm] = useState<AnalysisReport | null>(null)
  const [viewing, setViewing] = useState<AnalysisReport | null>(null)
  const [downloading, setDownloading] = useState<null | 'html' | 'doc'>(null)
  const [watchBusy, setWatchBusy] = useState(false)
  const [chatSession, setChatSession] = useState(0)
  const [reportMaximized, setReportMaximized] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [activeHeading, setActiveHeading] = useState('')

  const levelsQuery = useQuery({
    queryKey: ['stock-levels', symbol],
    // 取两年数据，默认视窗只看最近一年（图表内可拖回看）
    queryFn: () => api.stockLevels(symbol, 500),
    enabled: !!symbol,
    staleTime: 60_000,
  })

  const actionsQuery = useQuery({
    queryKey: ['corporate-actions', symbol],
    queryFn: () => api.corporateActions(symbol, 60),
    enabled: !!symbol,
    staleTime: 60 * 60_000,
  })

  const watchEventsQuery = useQuery({
    queryKey: ['watch-events', symbol],
    queryFn: () => api.watchlistEvents(symbol),
    enabled: !!symbol,
    staleTime: 30_000,
  })
  const todayStr = dayjs().format('YYYY-MM-DD')
  const recentAction = (actionsQuery.data ?? []).find((a) => a.exDate <= todayStr)

  const reportsQuery = useQuery({
    queryKey: ['analysis-reports'],
    queryFn: () => api.analysisReports(500),
    staleTime: 30_000,
  })
  const reports = reportsQuery.data ?? []

  // 带 ?code= 打开时自动选中该股票（新标签页不影响原页面）
  useEffect(() => {
    if (codeParam && symbol !== codeParam) {
      setSymbol(codeParam)
    }
  }, [codeParam, symbol])

  // 报告流式生成时自动滚到底
  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [task?.content])

  const name = symbol ? lookupName(codeMap, symbol) : ''

  const watchQuery = useQuery({
    queryKey: ['watch-status', symbol],
    queryFn: () => api.watchStatus(symbol),
    enabled: !!symbol,
    staleTime: 30_000,
  })
  const watched = !!watchQuery.data
  const toggleWatch = async () => {
    if (!symbol) return
    setWatchBusy(true)
    try {
      if (watched) {
        await api.removeWatch(symbol)
        toast('已移出自选', 'success')
      } else {
        await api.addWatch(symbol, name || undefined)
        toast('已加入自选', 'success')
      }
      qc.invalidateQueries({ queryKey: ['watch-status', symbol] })
      qc.invalidateQueries({ queryKey: ['watch-events', symbol] })
      qc.invalidateQueries({ queryKey: ['watchlist'] })
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作失败', 'error')
    } finally {
      setWatchBusy(false)
    }
  }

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
    setChatSession((n) => n + 1)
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
            setTask((t) =>
              t
                ? {
                    ...t,
                    status: 'streaming',
                    summary: ev.summary,
                    close: ev.close,
                    risk: ev.risk,
                    sentiment: ev.sentiment,
                    industryChain: ev.industryChain,
                    levels: (ev.levels as Record<string, PriceLevel[]> | null | undefined) ?? null,
                    sources: ev.sources,
                  }
                : t,
            )
          } else if (ev.type === 'delta') {
            setTask((t) => (t ? { ...t, status: 'streaming', content: t.content + ev.content } : t))
          } else if (ev.type === 'error') {
            setTask((t) => (t ? { ...t, status: 'error', error: ev.message } : t))
          } else if (ev.type === 'done') {
            setTask((t) => (t ? { ...t, status: 'done' } : t))
          }
        },
        onDone: async () => {
          // 报告由后端在流结束时保存（任务记录需要关联 reportId）
          qc.invalidateQueries({ queryKey: ['analysis-reports'] })
          qc.invalidateQueries({ queryKey: ['ai-task-logs'] })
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
  const close = levelsQuery.data?.close ?? null

  const reportOpen = !!task || !!viewing
  // 关闭报告弹窗时还原最大化状态，下次打开恢复默认尺寸
  useEffect(() => {
    if (!reportOpen) setReportMaximized(false)
  }, [reportOpen])
  const reportContent = task ? task.content : (viewing?.content ?? '')
  const reportTitleName = task ? name || symbol : (viewing?.name || lookupName(codeMap, viewing?.code ?? '') || viewing?.code || '')
  const reportCode = task ? symbol : viewing?.code ?? ''
  const reportHeadings = useMemo(() => extractMarkdownHeadings(reportContent), [reportContent])

  useEffect(() => {
    if (reportHeadings.length === 0) {
      if (activeHeading) setActiveHeading('')
      return
    }
    if (!activeHeading || !reportHeadings.some((h) => h.id === activeHeading)) {
      setActiveHeading(reportHeadings[0].id)
    }
  }, [reportHeadings, activeHeading])

  const scrollToHeading = (id: string) => {
    const container = bodyRef.current
    if (!container) return
    const el = container.querySelector<HTMLElement>(`[data-md-heading="${id}"]`)
    if (!el) return
    const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 12
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    setActiveHeading(id)
  }

  const handleReportScroll = () => {
    const container = bodyRef.current
    if (!container || reportHeadings.length === 0) return
    const line = container.getBoundingClientRect().top + 28
    let current = reportHeadings[0].id
    for (const h of reportHeadings) {
      const el = container.querySelector<HTMLElement>(`[data-md-heading="${h.id}"]`)
      if (!el) continue
      if (el.getBoundingClientRect().top <= line) current = h.id
      else break
    }
    setActiveHeading((prev) => (prev === current ? prev : current))
  }
  const reportRisk = task?.risk ?? parseJson<AnalysisRisk>(viewing?.riskJson)
  const reportSentiment = task?.sentiment ?? parseJson<AnalysisSentiment>(viewing?.sentimentJson)
  const reportIndustryChain =
    task?.industryChain ?? parseJson<AnalysisIndustryChain>(viewing?.industryChainJson)
  const reportLevels = task?.levels ?? parseJson<Record<string, PriceLevel[]>>(viewing?.levelsJson)
  const reportExportPayload: ReportExportPayload = {
    title: reportTitleName || reportCode,
    code: reportCode,
    close: task?.close ?? (viewing?.closePrice != null ? Number(viewing.closePrice) : null),
    summary: task?.summary || viewing?.summary || null,
    createdTime: task ? dayjs().format('YYYY-MM-DD HH:mm:ss') : viewing?.createdTime ?? null,
    content: reportContent,
    levels: reportLevels,
    risk: reportRisk,
    sentiment: reportSentiment,
    industryChain: reportIndustryChain,
  }
  const canDownload = !!reportContent && task?.status !== 'loading' && task?.status !== 'streaming'
  const chatKey = task ? `task-${chatSession}` : `report-${viewing?.id ?? 'none'}`
  const chatReady = !!reportContent && task?.status !== 'loading' && task?.status !== 'streaming'

  const handleDownloadReport = async (fmt: 'html' | 'doc') => {
    if (!canDownload || !reportCode || downloading) return
    setDownloading(fmt)
    try {
      const [levelsData, fundamentals] = await Promise.all([
        qc
          .fetchQuery({
            queryKey: ['report-levels', reportCode],
            queryFn: () => api.stockLevels(reportCode, 130),
            staleTime: 5 * 60_000,
          })
          .catch(() => null),
        qc
          .fetchQuery({
            queryKey: ['stock-fundamentals', reportCode],
            queryFn: () => api.stockFundamentals(reportCode),
            staleTime: 10 * 60_000,
          })
          .catch(() => null),
      ])
      const payload: ReportExportPayload = { ...reportExportPayload, levelsData, fundamentals }
      if (fmt === 'html') {
        await downloadReportHtml(payload)
        toast('已下载 HTML 报告', 'success')
      } else {
        await downloadReportDocx(payload)
        toast('已下载 Word 报告（.docx）', 'success')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '下载失败', 'error')
    } finally {
      setDownloading(null)
    }
  }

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
          <div className="mt-0.5 text-[12px] text-muted">
            日K · 关键价位 · AI 多维分析
          </div>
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

      {recentAction && (
        <div className="rounded-input border border-warning/30 bg-warning/10 px-3 py-1.5 text-[11.5px] leading-relaxed text-warning">
          {recentAction.exDate} 除权除息
          {recentAction.planProfile ? `：${recentAction.planProfile}` : ''}
          。当前为不复权口径，除权日 K 线会有自然缺口；均线/涨跌幅按真实成交价计算。
        </div>
      )}

      {!symbol ? (
        <div className="flex flex-col gap-4">
          <Card className="flex h-32 flex-col items-center justify-center gap-2 text-sm text-muted">
            <LineChart size={24} className="text-muted/60" />
            <div>选择一只股票开始分析</div>
            <div className="text-[12px]">日 K + 关键价位 + AI 四维报告；下方为全部历史报告</div>
          </Card>
          <HistoryPanel
            variant="full"
            reports={reports}
            loading={reportsQuery.isLoading}
            codeMap={codeMap}
            onView={(r) => setViewing(r)}
            onDelete={deleteReport}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-4">
          {/* 图表 */}
          <Card className="p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <LineChart size={15} className="text-accent" />
                <span className="text-sm font-medium">{name || symbol}</span>
                <span className="num text-[11.5px] text-muted">{symbol}</span>
                <span className="num text-[15px] font-semibold text-foreground">{close?.toFixed(2) ?? '—'}</span>
                <button
                  onClick={toggleWatch}
                  disabled={watchBusy}
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-btn border px-2 text-[11.5px] transition-colors disabled:opacity-50',
                    watched
                      ? 'border-warning/40 bg-warning/10 text-warning'
                      : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
                  )}
                  title={watched ? '点击移出自选' : '加入自选'}
                >
                  <Star size={12} className={watched ? 'fill-warning' : ''} />
                  {watched ? '已自选' : '加自选'}
                </button>
              </div>
            </div>

            {/* 指标开关：圆点表示分组颜色，数字是该分组的条目数 */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5 px-1">
              <span className="mr-1 text-[11.5px] text-muted">关键价位</span>
              {LEVEL_GROUPS.map((g) => {
                const count = levelsQuery.data ? groupCount(levelsQuery.data, g) : 0
                const on = groups.includes(g.key)
                return (
                  <button
                    key={g.key}
                    onClick={() =>
                      setGroups((s) => (s.includes(g.key) ? s.filter((x) => x !== g.key) : [...s, g.key]))
                    }
                    disabled={count === 0}
                    title={`${g.label}（${count} 条）`}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-btn border px-2 py-1 text-[11.5px] transition-colors',
                      on
                        ? 'border-accent/40 bg-accent/10 text-foreground'
                        : 'border-border text-muted hover:text-secondary',
                      count === 0 && 'cursor-not-allowed opacity-40',
                    )}
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: on ? g.color : 'currentColor' }}
                    />
                    {g.label}
                    <span className="num text-[10.5px] text-muted">{count}</span>
                  </button>
                )
              })}
            </div>

            {/* 均线 / MACD / KDJ 开关 */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5 px-1">
              <span className="mr-1 text-[11.5px] text-muted">均线</span>
              {[5, 10, 20, 30, 60].map((p) => {
                const on = maPeriods.includes(p)
                return (
                  <button
                    key={p}
                    onClick={() =>
                      setMaPeriods((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p].sort((a, b) => a - b)))
                    }
                    className={cn(
                      'num rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                      on
                        ? 'border-accent/40 bg-accent/10 text-accent'
                        : 'border-border text-muted hover:text-secondary',
                    )}
                  >
                    MA{p}
                  </button>
                )
              })}
              <span className="mx-2 h-3 w-px bg-border" />
              <button
                onClick={() => setShowMacd((v) => !v)}
                className={cn(
                  'rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                  showMacd
                    ? 'border-accent/40 bg-accent/10 text-accent'
                    : 'border-border text-muted hover:text-secondary',
                )}
              >
                MACD
              </button>
              <button
                onClick={() => setShowKdj((v) => !v)}
                className={cn(
                  'rounded-btn border px-2 py-0.5 text-[11.5px] transition-colors',
                  showKdj
                    ? 'border-accent/40 bg-accent/10 text-accent'
                    : 'border-border text-muted hover:text-secondary',
                )}
              >
                KDJ
              </button>
            </div>

            {levelsQuery.isLoading ? (
              <PageLoading />
            ) : !levelsQuery.data?.bars?.length ? (
              <div className="flex h-72 items-center justify-center text-sm text-muted">暂无日K数据</div>
            ) : (
              <>
                <AnalysisKChart
                  levels={levelsQuery.data}
                  groups={groups}
                  maPeriods={maPeriods}
                  showMacd={showMacd}
                  showKdj={showKdj}
                  defaultWindow={250}
                  height={480 + (showMacd ? 100 : 0) + (showKdj ? 100 : 0)}
                  watchEvents={watchEventsQuery.data}
                />
                {/* 下方信息随开关同步：按指标分组展示 */}
                {(() => {
                  const grouped = groupedLevelItems(levelsQuery.data, groups)
                  if (!grouped.length) {
                    return (
                      <div className="mt-2 rounded-input border border-border/60 bg-base/30 px-3 py-2 text-[11.5px] text-muted">
                        未选择任何指标
                      </div>
                    )
                  }
                  const total = grouped.reduce((n, g) => n + g.items.length, 0)
                  return (
                    <div className="mt-2 rounded-input border border-border/60 bg-base/30 px-3 py-2">
                      <div className="mb-1 flex items-center gap-2">
                        <span className="text-[11px] text-muted">可见价位</span>
                        <span className="num text-[10.5px] text-muted">{total} 条</span>
                        <span className="ml-auto text-[10.5px] text-muted">随上方指标开关同步</span>
                      </div>
                      <div className="divide-y divide-border/40">
                        {grouped.map((g) => (
                          <div key={g.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                            <span className="inline-flex w-[92px] shrink-0 items-center gap-1.5 text-[11px] text-muted">
                              <span
                                className="inline-block h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: g.color }}
                              />
                              {g.label}
                            </span>
                            {g.items.map((it, idx) => (
                              <span
                                key={`${g.key}-${it.label}-${idx}`}
                                className="inline-flex items-baseline gap-1 text-[11.5px]"
                              >
                                <span className="text-muted">{it.label}</span>
                                <span className="num text-foreground">{it.price.toFixed(2)}</span>
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })()}
              </>
            )}
          </Card>
          <ShareholderPanel code={symbol} />
          <SentimentPanel code={symbol} />
          </div>

          <HistoryPanel
            variant="sidebar"
            reports={reports}
            loading={reportsQuery.isLoading}
            codeMap={codeMap}
            onView={(r) => setViewing(r)}
            onDelete={deleteReport}
          />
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
          panelClassName={
            reportMaximized
              ? 'h-screen w-screen max-w-none rounded-none border-0 bg-surface p-0'
              : 'w-[96vw] max-w-[1380px] rounded-dialog border border-border bg-surface p-0'
          }
        >
          <div
            className={
              reportMaximized
                ? 'flex h-screen max-h-none flex-col'
                : 'flex h-[86vh] max-h-[920px] flex-col'
            }
          >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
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
            <div className="flex shrink-0 items-center gap-1">
              <button
                onClick={() => setReportMaximized((v) => !v)}
                title={reportMaximized ? '还原窗口' : '最大化窗口'}
                aria-label={reportMaximized ? '还原窗口' : '最大化窗口'}
                className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
              >
                {reportMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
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
          </div>

          <div className="flex min-h-0 flex-1">
            {/* 左侧：报告目录导航 */}
            <aside className="hidden w-[184px] shrink-0 flex-col border-r border-border bg-base/15 md:flex xl:w-[204px]">
              <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 px-3 py-2 text-[11.5px] font-medium text-secondary">
                <List size={13} className="text-accent" /> 目录
              </div>
              <nav className="min-h-0 flex-1 overflow-y-auto p-2">
                {reportHeadings.length === 0 ? (
                  <div className="px-1 py-2 text-[11px] text-muted">暂无目录</div>
                ) : (
                  reportHeadings.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => scrollToHeading(h.id)}
                      className={cn(
                        'mb-0.5 block w-full rounded px-2 py-1 text-left text-[11.5px] leading-snug transition-colors',
                        h.id === activeHeading
                          ? 'bg-accent/15 font-medium text-accent'
                          : 'text-secondary hover:bg-elevated hover:text-foreground',
                      )}
                      style={{ paddingLeft: `${Math.max(0, h.level - 3) * 10 + 8}px` }}
                      title={h.text}
                    >
                      {h.text}
                    </button>
                  ))
                )}
              </nav>
            </aside>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {task?.sources && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 bg-base/20 px-4 py-1.5 text-[11px] text-muted">
              <span>AI 已读取：</span>
              <span className="num">日K 90</span>
              {task.sources.profile && <span className="text-secondary">基本面 / 估值</span>}
              {task.sources.financials > 0 && (
                <span className="text-secondary">财务 {task.sources.financials} 期</span>
              )}
              {task.sources.announcements > 0 && (
                <span className="text-secondary">公告 {task.sources.announcements} 条</span>
              )}
              {task.sources.news > 0 && <span className="text-secondary">新闻 {task.sources.news} 条</span>}
              {task.sources.shareholders > 0 && (
                <span className="text-secondary">股东 {task.sources.shareholders} 期</span>
              )}
              {!task.sources.profile && task.sources.financials === 0 && (
                <span className="text-warning">外部数据获取失败，报告会标注数据不足</span>
              )}
            </div>
          )}

          {(() => {
            const risk = task?.risk ?? parseJson<AnalysisRisk>(viewing?.riskJson)
            return risk && risk.windowDays ? <RiskStrip risk={risk} /> : null
          })()}

          {(() => {
            const sentiment = task?.sentiment ?? parseJson<AnalysisSentiment>(viewing?.sentimentJson)
            return sentiment && (sentiment.total ?? 0) > 0 ? <SentimentStrip sentiment={sentiment} /> : null
          })()}

          {(task?.summary || viewing?.summary) && (
            <div className="border-b border-border/60 px-4 py-2 text-[11.5px] text-muted">
              {task?.summary || viewing?.summary}
              {task?.close != null && <span className="num ml-2">现价 {task.close.toFixed(2)}</span>}
              {viewing?.closePrice != null && (
                <span className="num ml-2">现价 {Number(viewing.closePrice).toFixed(2)}</span>
              )}
            </div>
          )}

          <div ref={bodyRef} onScroll={handleReportScroll} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {reportCode && (
              <ReportVisuals
                code={reportCode}
                levels={reportLevels}
                risk={reportRisk}
                sentiment={reportSentiment}
                industryChain={reportIndustryChain}
              />
            )}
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
              {canDownload && (
                <>
                  <button
                    onClick={() => handleDownloadReport('html')}
                    disabled={downloading !== null}
                    title="下载为 HTML 文件（可用浏览器打开）"
                    className="inline-flex items-center gap-1 rounded-btn border border-border px-3 py-1.5 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
                  >
                    {downloading === 'html' ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} HTML
                  </button>
                  <button
                    onClick={() => handleDownloadReport('doc')}
                    disabled={downloading !== null}
                    title="下载为 Word 文档（.docx，可用 Word/WPS 打开）"
                    className="inline-flex items-center gap-1 rounded-btn border border-border px-3 py-1.5 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
                  >
                    {downloading === 'doc' ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} Word
                  </button>
                </>
              )}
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
            </div>

            {/* 右侧：基于报告内容的追问对话窗口 */}
            <aside className="hidden w-[340px] shrink-0 flex-col border-l border-border md:flex xl:w-[380px]">
              <ReportChat
                key={chatKey}
                code={reportCode}
                name={reportTitleName}
                reportContent={reportContent}
                ready={chatReady}
              />
            </aside>
          </div>
          </div>
        </Modal>
      )}
    </div>
  )
}


function parseJson<T>(raw?: string | null): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

/** 舆情摘要条：多空比例 + 平台条数 */
function SentimentStrip({ sentiment }: { sentiment: AnalysisSentiment }) {
  const platforms = (sentiment.platforms ?? []).filter((p) => p.available && p.count > 0)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 bg-base/20 px-4 py-1.5 text-[11px]">
      <span className="font-medium text-secondary">舆情数据</span>
      <span className="text-muted">
        看多 <span className="num font-medium text-bull">{sentiment.bullish}</span> / 中性{' '}
        <span className="num text-foreground">{sentiment.neutral}</span> / 看空{' '}
        <span className="num font-medium text-bear">{sentiment.bearish}</span>
        <span className="ml-1 text-[10px]">（{sentiment.bullPct}% / {sentiment.neutralPct}% / {sentiment.bearPct}%）</span>
      </span>
      <span
        className={cn(
          'rounded px-1 py-px text-[10px] font-medium',
          sentiment.label.includes('多')
            ? 'bg-bull/15 text-bull'
            : sentiment.label.includes('空')
              ? 'bg-bear/15 text-bear'
              : 'bg-elevated text-muted',
        )}
      >
        多空比 {sentiment.bullRatio}% · {sentiment.label}
      </span>
      {platforms.map((p) => (
        <span key={p.key} className="text-muted">
          {p.name} <span className="num text-secondary">{p.count}</span> 条
        </span>
      ))}
    </div>
  )
}

/** 排雷量化数据摘要条：半年波动 / 市值分层 / 破位 / 利空命中 */
function RiskStrip({ risk }: { risk: AnalysisRisk }) {
  const fmt = (v?: number | null) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}%`)
  const signals = risk.breakSignals ?? []
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 bg-base/20 px-4 py-1.5 text-[11px]">
      <span className="font-medium text-secondary">排雷数据</span>
      <span className="text-muted">
        半年 ±5% 波动{' '}
        <span className="num font-medium text-foreground">{risk.bigMoveDays ?? 0}</span> 次（涨{' '}
        <span className="num text-bull">{risk.bigUpDays ?? 0}</span> / 跌{' '}
        <span className="num text-bear">{risk.bigDownDays ?? 0}</span>）
      </span>
      <span className="text-muted">
        半年涨跌 <span className={cn('num font-medium', (risk.halfYearChangePct ?? 0) > 0 ? 'text-bull' : (risk.halfYearChangePct ?? 0) < 0 ? 'text-bear' : 'text-foreground')}>{fmt(risk.halfYearChangePct)}</span>
        · 最大回撤 <span className="num text-bear">{fmt(risk.maxDrawdownPct)}</span>
        · 平均振幅 <span className="num font-medium text-foreground">{risk.avgAmplitude == null ? '—' : `${Number(risk.avgAmplitude).toFixed(2)}%`}</span>
      </span>
      <span className="text-muted">
        高开 <span className="num font-medium text-foreground">{risk.highOpenDays ?? 0}</span> / 低开{' '}
        <span className="num font-medium text-foreground">{risk.lowOpenDays ?? 0}</span>
        {' '}· 高开高走 {risk.highOpenHighCloseDays ?? 0} / 高开低走 {risk.highOpenLowCloseDays ?? 0} / 低开高走{' '}
        {risk.lowOpenHighCloseDays ?? 0} / 低开低走 {risk.lowOpenLowCloseDays ?? 0}
      </span>
      <span className="text-muted">
        市值{' '}
        <span className={cn('num font-medium', risk.microCap ? 'text-warning' : 'text-foreground')}>
          {risk.totalMv == null ? '—' : `${Number(risk.totalMv).toFixed(1)} 亿`}
        </span>
        {risk.capClass && (
          <span className={cn('ml-1 rounded px-1 py-px text-[10px]', risk.microCap ? 'bg-warning/15 text-warning' : 'bg-elevated text-muted')}>
            {risk.capClass}
          </span>
        )}
      </span>
      <span
        className={cn(
          'rounded px-1 py-px text-[10px] font-medium',
          risk.broken ? 'bg-bear/15 text-bear' : 'bg-bull/10 text-bull',
        )}
        title={signals.length ? signals.join('；') : undefined}
      >
        {risk.broken ? `已破位${signals.length ? `（${signals.length} 项）` : ''}` : '未破位'}
      </span>
      <span
        className={cn(
          'rounded px-1 py-px text-[10px] font-medium',
          (risk.negativeCount ?? 0) > 0 ? 'bg-warning/15 text-warning' : 'bg-bull/10 text-bull',
        )}
        title={[...(risk.negativeAnnouncements ?? []), ...(risk.negativeNews ?? [])].join('\n') || undefined}
      >
        利空命中 {risk.negativeCount ?? 0} 条
      </span>
      {(risk.limitUpDays ?? 0) > 0 && (
        <span className="text-muted">
          半年涨停约 <span className="num text-bull">{risk.limitUpDays}</span> 天
        </span>
      )}
    </div>
  )
}
