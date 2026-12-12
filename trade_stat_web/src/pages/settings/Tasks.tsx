import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, Loader2, Play, RefreshCw, Sparkles, X } from 'lucide-react'
import { api, type AiHistoryTask, type ScheduledTaskInfo } from '@/lib/api'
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

function statusMeta(status?: string | null) {
  switch (status) {
    case 'SUCCESS':
      return { label: '成功', cls: 'text-bull' }
    case 'FAILED':
      return { label: '失败', cls: 'text-bear' }
    case 'RUNNING':
      return { label: '运行中', cls: 'text-accent' }
    default:
      return { label: '未运行', cls: 'text-muted' }
  }
}

/** 系统设置 → 任务管理：定时任务 + AI 分析任务 */
export default function Tasks() {
  const codeMap = useCodeMap()
  const qc = useQueryClient()
  const [viewing, setViewing] = useState<{ title: string; content: string } | null>(null)
  const [viewingLoading, setViewingLoading] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['system-tasks'],
    queryFn: () => api.systemTasks(50),
    refetchInterval: 5_000,
    staleTime: 2_000,
  })

  const scheduled: ScheduledTaskInfo[] = data?.scheduled ?? []
  const activeAi = data?.activeAi ?? []
  const history: AiHistoryTask[] = data?.aiHistory ?? []

  const openContent = async (t: AiHistoryTask) => {
    setViewingLoading(true)
    try {
      const res = await api.aiTaskContent(t.type, t.id)
      const name = t.name || lookupName(codeMap, t.code) || t.code
      setViewing({ title: `${name} ${t.code} · ${t.typeLabel}`, content: res.content })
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
      setTimeout(() => qc.invalidateQueries({ queryKey: ['system-tasks'] }), 1_500)
    } catch (e) {
      toast(e instanceof Error ? e.message : '触发失败', 'error')
    }
  }

  const activeCount = activeAi.length

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-lg font-semibold">任务管理</h1>
          <div className="mt-0.5 text-[12px] text-muted">
            统一查看定时任务（可手动执行）与 AI 分析任务（进行中 / 历史），每 5 秒自动刷新
          </div>
        </div>
        <button
          onClick={() => qc.invalidateQueries({ queryKey: ['system-tasks'] })}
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
        {isLoading ? (
          <div className="flex h-32 items-center justify-center text-[12px] text-muted">加载中…</div>
        ) : scheduled.length === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-muted">没有注册的定时任务</div>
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
                </div>
              )
            })}
          </div>
        )}
        <div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted">
          手动执行与定时触发共用同一把锁，不会并发跑两次；所有执行都会写入 task_run_log。
        </div>
      </Card>

      {/* AI 分析任务 */}
      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Sparkles size={14} className="text-accent" />
          <span className="text-[12.5px] font-medium">AI 分析任务</span>
          {activeCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-btn border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[10.5px] text-accent">
              <Loader2 size={10} className="animate-spin" /> 进行中 {activeCount}
            </span>
          )}
          <span className="num ml-auto text-[11px] text-muted">历史 {history.length} 条</span>
        </div>

        {activeCount > 0 && (
          <div className="border-b border-border/60 bg-base/20 px-3 py-2">
            <div className="mb-1 text-[10.5px] text-muted">进行中</div>
            {activeAi.map((a) => (
              <div key={a.id} className="flex items-center gap-3 py-0.5 text-[11.5px]">
                <span className="rounded-btn border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent">
                  {a.type === 'stock' ? '个股分析' : '清仓复盘'}
                </span>
                <span className="text-foreground">
                  {lookupName(codeMap, a.code) || a.name || a.code}
                </span>
                <span className="num text-[10.5px] text-muted">{a.code}</span>
                <span className="num ml-auto text-muted">{(a.elapsedMs / 1000).toFixed(1)} s</span>
              </div>
            ))}
          </div>
        )}

        {isLoading ? (
          <div className="flex h-32 items-center justify-center text-[12px] text-muted">加载中…</div>
        ) : history.length === 0 ? (
          <div className="px-3 py-10 text-center text-[12px] text-muted">还没有 AI 分析记录</div>
        ) : (
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full text-[11.5px]">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="text-[10.5px] text-muted">
                  <th className="px-3 py-1.5 text-left font-normal">类型</th>
                  <th className="px-2 py-1.5 text-left font-normal">股票</th>
                  <th className="px-2 py-1.5 text-left font-normal">时间</th>
                  <th className="px-2 py-1.5 text-right font-normal">字数</th>
                  <th className="px-2 py-1.5 text-left font-normal">摘要</th>
                  <th className="px-3 py-1.5 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={`${h.type}-${h.id}`} className="border-t border-border/40">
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
                    <td className="num px-2 py-1.5 text-secondary">{h.time}</td>
                    <td className="num px-2 py-1.5 text-right text-secondary">{h.chars ?? '—'}</td>
                    <td className="max-w-[280px] truncate px-2 py-1.5 text-[10.5px] text-muted">{h.preview}</td>
                    <td className="px-3 py-1.5 text-right">
                      <button
                        onClick={() => openContent(h)}
                        disabled={viewingLoading}
                        className="text-[11.5px] text-accent hover:underline disabled:opacity-40"
                      >
                        查看
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted">
          AI 任务是请求级流式任务，进行中为内存状态；完成后报告会落库（个股分析 → stock_analysis_report，清仓复盘 → position_review_report）。
        </div>
      </Card>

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
