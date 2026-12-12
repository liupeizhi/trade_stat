import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Clock, History as HistoryIcon, Loader2, Play, RefreshCw, Sparkles, X } from 'lucide-react'
import {
  api,
  type AiTaskLogInfo,
  type ScheduledTaskInfo,
  type TaskRunLogInfo,
} from '@/lib/api'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { MarkdownRenderer } from '@/lib/markdown/MarkdownRenderer'

/** 只处理项目里用到的 5 段 cron：分 时 日 月 周 */
function cronText(cron: string): string {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return cron
  const [min, hour, , , dow] = parts
  const time = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`
  if (dow === 'MON-FRI') return `每个交易日 ${time}`
  if (dow === '*') return `每天 ${time}`
  return `每周 ${dow} ${time}`
}

function fmtDuration(raw?: number | string | null): string {
  const ms = typeof raw === 'string' ? Number(raw) : raw
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)} s`
  return `${Math.floor(sec / 60)} 分 ${Math.round(sec % 60)} 秒`
}

function fmtTokens(raw?: number | string | null): string {
  const n = typeof raw === 'string' ? Number(raw) : raw
  if (n == null || !Number.isFinite(n) || n <= 0) return '—'
  return n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString('zh-CN')
}

function statusMeta(status?: string | null) {
  switch (status) {
    case 'SUCCESS':
      return { label: '成功', cls: 'text-bull' }
    case 'FAILED':
      return { label: '失败', cls: 'text-bear' }
    case 'RUNNING':
      return { label: '运行中', cls: 'text-accent' }
    default:
      return { label: '—', cls: 'text-muted' }
  }
}

interface PagerProps {
  page: number
  pageSize: number
  total: number
  onPage: (p: number) => void
  onPageSize: (s: number) => void
}

function Pager({ page, pageSize, total, onPage, onPageSize }: PagerProps) {
  const maxPage = Math.max(1, Math.ceil(total / pageSize))
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[11px] text-muted">
      <span className="num">共 {total} 条</span>
      <select
        value={pageSize}
        onChange={(e) => onPageSize(Number(e.target.value))}
        className="h-6 rounded-btn border border-border bg-surface px-1 text-[11px] text-secondary outline-none"
      >
        {[10, 20, 50, 100].map((n) => (
          <option key={n} value={n}>
            {n} 条/页
          </option>
        ))}
      </select>
      <span className="num ml-auto">
        {page} / {maxPage}
      </span>
      <button
        onClick={() => onPage(Math.max(1, page - 1))}
        disabled={page <= 1}
        className="inline-flex h-6 items-center rounded-btn border border-border px-1.5 transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-40"
      >
        <ChevronLeft size={12} />
      </button>
      <button
        onClick={() => onPage(Math.min(maxPage, page + 1))}
        disabled={page >= maxPage}
        className="inline-flex h-6 items-center rounded-btn border border-border px-1.5 transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-40"
      >
        <ChevronRight size={12} />
      </button>
    </div>
  )
}

/** 系统设置 → 任务管理：定时任务 + 执行记录 + AI 分析任务 */
export default function Tasks() {
  const codeMap = useCodeMap()
  const qc = useQueryClient()

  // 定时任务执行记录
  const [runTaskKey, setRunTaskKey] = useState<string>('')
  const [runPage, setRunPage] = useState(1)
  const [runPageSize, setRunPageSize] = useState(20)

  // AI 任务记录
  const [aiType, setAiType] = useState<string>('')
  const [aiStatus, setAiStatus] = useState<string>('')
  const [aiPage, setAiPage] = useState(1)
  const [aiPageSize, setAiPageSize] = useState(20)

  // 单个任务的执行记录弹窗
  const [historyTask, setHistoryTask] = useState<ScheduledTaskInfo | null>(null)
  const [historyPage, setHistoryPage] = useState(1)
  const [historyPageSize, setHistoryPageSize] = useState(10)

  const [viewing, setViewing] = useState<{ title: string; content: string } | null>(null)
  const [viewingLoading, setViewingLoading] = useState(false)

  const { data: overview, isLoading: overviewLoading } = useQuery({
    queryKey: ['system-tasks'],
    queryFn: api.systemTasks,
    refetchInterval: 5_000,
    staleTime: 2_000,
  })

  const { data: runs, isLoading: runsLoading } = useQuery({
    queryKey: ['task-runs', runTaskKey, runPage, runPageSize],
    queryFn: () => api.taskRuns(runTaskKey || null, runPage, runPageSize),
    refetchInterval: 8_000,
  })

  const { data: historyRuns, isLoading: historyLoading } = useQuery({
    queryKey: ['task-runs-modal', historyTask?.key, historyPage, historyPageSize],
    queryFn: () => api.taskRuns(historyTask!.key, historyPage, historyPageSize),
    enabled: !!historyTask,
    refetchInterval: historyTask ? 8_000 : false,
  })

  const { data: aiLogs, isLoading: aiLoading } = useQuery({
    queryKey: ['ai-task-logs', aiType, aiStatus, aiPage, aiPageSize],
    queryFn: () =>
      api.aiTasks({ type: aiType || null, status: aiStatus || null, page: aiPage, pageSize: aiPageSize }),
    refetchInterval: 8_000,
  })

  const scheduled: ScheduledTaskInfo[] = overview?.scheduled ?? []
  const activeAi = overview?.activeAi ?? []

  const taskName = (key: string) => scheduled.find((t) => t.key === key)?.name ?? key

  const openContent = async (row: AiTaskLogInfo) => {
    if (!row.reportId) return
    setViewingLoading(true)
    try {
      const res = await api.aiTaskContent(row.type, row.reportId)
      const name = row.name || lookupName(codeMap, row.code) || row.code
      setViewing({ title: `${name} ${row.code} · ${row.typeLabel}`, content: res.content })
    } catch (e) {
      toast(e instanceof Error ? e.message : '读取报告失败', 'error')
    } finally {
      setViewingLoading(false)
    }
  }

  const runTask = async (t: ScheduledTaskInfo) => {
    try {
      await api.runSystemTask(t.key)
      toast(`已触发「${t.name}」，稍后刷新查看结果`, 'success')
      setTimeout(() => {
        qc.invalidateQueries({ queryKey: ['system-tasks'] })
        qc.invalidateQueries({ queryKey: ['task-runs'] })
      }, 1_500)
    } catch (e) {
      toast(e instanceof Error ? e.message : '触发失败', 'error')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-lg font-semibold">任务管理</h1>
          <div className="mt-0.5 text-[12px] text-muted">
            定时任务与 AI 分析任务统一管理；所有执行都会记录（含失败与耗时），每 5 秒刷新
          </div>
        </div>
        <button
          onClick={() => qc.invalidateQueries()}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
        >
          <RefreshCw size={13} /> 刷新
        </button>
      </div>

      {/* 定时任务 */}
      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Clock size={14} className="text-accent" />
          <span className="text-[12.5px] font-medium">定时任务</span>
          <span className="num ml-auto text-[11px] text-muted">{scheduled.length} 个</span>
        </div>
        {overviewLoading ? (
          <div className="flex h-28 items-center justify-center text-[12px] text-muted">加载中…</div>
        ) : (
          <div className="divide-y divide-border/50">
            {scheduled.map((t) => {
              const st = statusMeta(t.lastStatus)
              return (
                <div key={t.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                  <div className="min-w-[220px] flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-medium">{t.name}</span>
                      <span className="num rounded-btn border border-border px-1.5 py-0.5 text-[10.5px] text-muted">
                        {cronText(t.cron)}
                      </span>
                      {t.running && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] text-accent">
                          <Loader2 size={10} className="animate-spin" /> 运行中
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">{t.description}</div>
                  </div>
                  <div className="w-[210px] shrink-0 text-[11px] text-muted">
                    <div>
                      最近执行 <span className="num text-secondary">{t.lastStart ?? '—'}</span>
                    </div>
                    <div className="mt-0.5">
                      耗时 <span className="num text-secondary">{fmtDuration(t.lastDurationMs)}</span>
                      {t.lastStatus && (
                        <span className={cn('ml-2', st.cls)} title={t.lastMessage ?? undefined}>
                          {st.label}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => runTask(t)}
                    disabled={t.running}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-btn border border-accent/40 bg-accent/10 px-2.5 text-[11.5px] text-accent transition-colors hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {t.running ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
                    立即执行
                  </button>
                  <button
                    onClick={() => {
                      setHistoryTask(t)
                      setHistoryPage(1)
                    }}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-btn border border-border px-2.5 text-[11.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
                  >
                    <HistoryIcon size={11} />
                    执行记录
                  </button>
                </div>
              )
            })}
          </div>
        )}
        <div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted">
          手动执行与定时触发共用同一把锁；每次执行都会写入 task_run_log（见下方执行记录）。
        </div>
      </Card>

      {/* 执行记录 */}
      <Card className="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <span className="text-[12.5px] font-medium">执行记录</span>
          <select
            value={runTaskKey}
            onChange={(e) => {
              setRunTaskKey(e.target.value)
              setRunPage(1)
            }}
            className="h-7 rounded-btn border border-border bg-surface px-1.5 text-[11.5px] text-secondary outline-none"
          >
            <option value="">全部任务</option>
            {scheduled.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
              </option>
            ))}
          </select>
          <span className="num ml-auto text-[11px] text-muted">{runs?.total ?? 0} 次</span>
        </div>
        {runsLoading && !runs ? (
          <div className="flex h-24 items-center justify-center text-[12px] text-muted">加载中…</div>
        ) : (runs?.list.length ?? 0) === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-muted">还没有执行记录</div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[11.5px]">
              <thead className="bg-surface">
                <tr className="text-[10.5px] text-muted">
                  <th className="px-3 py-1.5 text-left font-normal">开始时间</th>
                  <th className="px-2 py-1.5 text-left font-normal">任务</th>
                  <th className="px-2 py-1.5 text-right font-normal">耗时</th>
                  <th className="px-2 py-1.5 text-left font-normal">状态</th>
                  <th className="px-3 py-1.5 text-left font-normal">信息</th>
                </tr>
              </thead>
              <tbody>
                {(runs?.list ?? []).map((r: TaskRunLogInfo) => {
                  const st = statusMeta(r.status)
                  return (
                    <tr key={r.id} className="border-t border-border/40">
                      <td className="num px-3 py-1.5 text-secondary">{r.startedAt}</td>
                      <td className="px-2 py-1.5 text-foreground">{taskName(r.taskKey)}</td>
                      <td className="num px-2 py-1.5 text-right text-secondary">{fmtDuration(r.durationMs)}</td>
                      <td className={cn('px-2 py-1.5', st.cls)}>{st.label}</td>
                      <td className="max-w-[420px] truncate px-3 py-1.5 text-[10.5px] text-muted" title={r.message ?? ''}>
                        {r.message ?? ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          page={runs?.page ?? runPage}
          pageSize={runs?.pageSize ?? runPageSize}
          total={runs?.total ?? 0}
          onPage={setRunPage}
          onPageSize={(s) => {
            setRunPageSize(s)
            setRunPage(1)
          }}
        />
      </Card>

      {/* AI 分析任务 */}
      <Card className="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <Sparkles size={14} className="text-accent" />
          <span className="text-[12.5px] font-medium">AI 分析任务</span>
          {activeAi.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-btn border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[10.5px] text-accent">
              <Loader2 size={10} className="animate-spin" /> 进行中 {activeAi.length}
            </span>
          )}
          <select
            value={aiType}
            onChange={(e) => {
              setAiType(e.target.value)
              setAiPage(1)
            }}
            className="ml-2 h-7 rounded-btn border border-border bg-surface px-1.5 text-[11.5px] text-secondary outline-none"
          >
            <option value="">全部类型</option>
            <option value="stock">个股 AI 分析</option>
            <option value="review">清仓 AI 复盘</option>
          </select>
          <select
            value={aiStatus}
            onChange={(e) => {
              setAiStatus(e.target.value)
              setAiPage(1)
            }}
            className="h-7 rounded-btn border border-border bg-surface px-1.5 text-[11.5px] text-secondary outline-none"
          >
            <option value="">全部状态</option>
            <option value="SUCCESS">成功</option>
            <option value="FAILED">失败</option>
            <option value="RUNNING">运行中</option>
          </select>
          <span className="num ml-auto text-[11px] text-muted">{aiLogs?.total ?? 0} 条</span>
        </div>

        {activeAi.length > 0 && (
          <div className="border-b border-border/60 bg-base/20 px-3 py-2">
            <div className="mb-1 text-[10.5px] text-muted">进行中</div>
            {activeAi.map((a) => (
              <div key={a.id} className="flex items-center gap-3 py-0.5 text-[11.5px]">
                <span className="rounded-btn border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent">
                  {a.type === 'stock' ? '个股分析' : '清仓复盘'}
                </span>
                <span className="text-foreground">{lookupName(codeMap, a.code) || a.name || a.code}</span>
                <span className="num text-[10.5px] text-muted">{a.code}</span>
                <span className="num ml-auto text-muted">{(a.elapsedMs / 1000).toFixed(1)} s</span>
              </div>
            ))}
          </div>
        )}

        {aiLoading && !aiLogs ? (
          <div className="flex h-28 items-center justify-center text-[12px] text-muted">加载中…</div>
        ) : (aiLogs?.list.length ?? 0) === 0 ? (
          <div className="px-3 py-10 text-center text-[12px] text-muted">没有匹配的 AI 任务记录</div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[11.5px]">
              <thead className="bg-surface">
                <tr className="text-[10.5px] text-muted">
                  <th className="px-3 py-1.5 text-left font-normal">类型</th>
                  <th className="px-2 py-1.5 text-left font-normal">股票</th>
                  <th className="px-2 py-1.5 text-left font-normal">状态</th>
                  <th className="px-2 py-1.5 text-left font-normal">开始时间</th>
                  <th className="px-2 py-1.5 text-right font-normal">耗时</th>
                  <th className="px-2 py-1.5 text-right font-normal">字数</th>
                  <th className="px-2 py-1.5 text-right font-normal" title="模型返回的 usage.total_tokens">Tokens</th>
                  <th className="px-3 py-1.5 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {(aiLogs?.list ?? []).map((h: AiTaskLogInfo) => {
                  const st = statusMeta(h.status)
                  return (
                    <tr key={h.id} className="border-t border-border/40">
                      <td className="px-3 py-1.5">
                        <span
                          className={cn(
                            'rounded-btn border px-1.5 py-0.5 text-[10px]',
                            h.type === 'stock'
                              ? 'border-accent/30 bg-accent/10 text-accent'
                              : 'border-warning/30 bg-warning/10 text-warning',
                          )}
                        >
                          {h.typeLabel}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="text-foreground">{h.name || lookupName(codeMap, h.code) || h.code}</span>
                        <span className="num ml-1 text-[10.5px] text-muted">{h.code}</span>
                      </td>
                      <td className={cn('px-2 py-1.5', st.cls)} title={h.message ?? undefined}>
                        {st.label}
                      </td>
                      <td className="num px-2 py-1.5 text-secondary">{h.startedAt}</td>
                      <td className="num px-2 py-1.5 text-right text-secondary">{fmtDuration(h.durationMs)}</td>
                      <td className="num px-2 py-1.5 text-right text-secondary">{h.chars ?? '—'}</td>
                      <td
                        className="num px-2 py-1.5 text-right text-secondary"
                        title={`输入 ${h.promptTokens ?? '—'} / 输出 ${h.completionTokens ?? '—'} / 合计 ${h.totalTokens ?? '—'}`}
                      >
                        {fmtTokens(h.totalTokens)}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <button
                          onClick={() => openContent(h)}
                          disabled={!h.reportId || viewingLoading}
                          className="text-[11.5px] text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          查看
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          page={aiLogs?.page ?? aiPage}
          pageSize={aiLogs?.pageSize ?? aiPageSize}
          total={aiLogs?.total ?? 0}
          onPage={setAiPage}
          onPageSize={(s) => {
            setAiPageSize(s)
            setAiPage(1)
          }}
        />
        <div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted">
          每次 AI 请求都会记一条（RUNNING → SUCCESS/FAILED，含耗时与错误信息）；只有成功且有报告 id 的记录可以查看正文。
        </div>
      </Card>

      {/* 单个任务的执行记录弹窗 */}
      {historyTask && (
        <Modal
          onClose={() => setHistoryTask(null)}
          ariaLabel="任务执行记录"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[92vw] max-w-[760px] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <HistoryIcon size={14} className="text-accent" />
            <span className="text-sm font-medium">{historyTask.name}</span>
            <span className="num text-[11px] text-muted">执行记录</span>
            <span className="num ml-auto text-[11px] text-muted">{historyRuns?.total ?? 0} 次</span>
            <button
              onClick={() => setHistoryTask(null)}
              aria-label="关闭"
              className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>
          <div className="max-h-[62vh] overflow-auto">
            {historyLoading && !historyRuns ? (
              <div className="flex h-28 items-center justify-center text-[12px] text-muted">加载中…</div>
            ) : (historyRuns?.list.length ?? 0) === 0 ? (
              <div className="px-3 py-10 text-center text-[12px] text-muted">该任务还没有执行记录</div>
            ) : (
              <table className="w-full text-[11.5px]">
                <thead className="sticky top-0 z-10 bg-surface">
                  <tr className="text-[10.5px] text-muted">
                    <th className="px-4 py-1.5 text-left font-normal">开始时间</th>
                    <th className="px-2 py-1.5 text-left font-normal">结束时间</th>
                    <th className="px-2 py-1.5 text-right font-normal">耗时</th>
                    <th className="px-2 py-1.5 text-left font-normal">状态</th>
                    <th className="px-4 py-1.5 text-left font-normal">信息</th>
                  </tr>
                </thead>
                <tbody>
                  {(historyRuns?.list ?? []).map((r: TaskRunLogInfo) => {
                    const st = statusMeta(r.status)
                    return (
                      <tr key={r.id} className="border-t border-border/40">
                        <td className="num px-4 py-1.5 text-secondary">{r.startedAt}</td>
                        <td className="num px-2 py-1.5 text-secondary">{r.finishedAt ?? '—'}</td>
                        <td className="num px-2 py-1.5 text-right text-secondary">{fmtDuration(r.durationMs)}</td>
                        <td className={cn('px-2 py-1.5', st.cls)}>{st.label}</td>
                        <td className="max-w-[220px] truncate px-4 py-1.5 text-[10.5px] text-muted" title={r.message ?? ''}>
                          {r.message ?? ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
          <div className="border-t border-border/60">
            <Pager
              page={historyRuns?.page ?? historyPage}
              pageSize={historyRuns?.pageSize ?? historyPageSize}
              total={historyRuns?.total ?? 0}
              onPage={setHistoryPage}
              onPageSize={(s) => {
                setHistoryPageSize(s)
                setHistoryPage(1)
              }}
            />
          </div>
        </Modal>
      )}

      {/* 报告正文弹窗 */}
      {viewing && (
        <Modal
          onClose={() => setViewing(null)}
          ariaLabel="AI 任务报告"
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          panelClassName="w-[92vw] max-w-[880px] rounded-dialog border border-border bg-surface p-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <span className="min-w-0 truncate text-sm font-medium">{viewing.title}</span>
            <button
              onClick={() => setViewing(null)}
              aria-label="关闭"
              className="ml-auto rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>
          <div className="max-h-[72vh] overflow-y-auto px-5 py-4">
            <MarkdownRenderer content={viewing.content} />
          </div>
        </Modal>
      )}
    </div>
  )
}
