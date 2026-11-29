import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import {
  Play,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Loader2,
  Calculator,
  Calendar,
  Layers,
  AlertTriangle,
} from 'lucide-react'
import { api, type ComputeProgress } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { Card, Button } from '@/components/ui'
import { toast } from '@/components/Toast'
import { cn } from '@/lib/cn'

type Mode = 'all' | 'from'

/** 阶段中文标签 */
function statusLabel(status: ComputeProgress['status']) {
  switch (status) {
    case 'RUNNING':
      return '计算中'
    case 'SUCCESS':
      return '已完成'
    case 'FAILED':
      return '失败'
    default:
      return '空闲'
  }
}

export default function Compute() {
  const qc = useQueryClient()
  const [mode, setMode] = useState<Mode>('all')
  const [startDay, setStartDay] = useState(dayjs().subtract(3, 'month').format('YYYY-MM-DD'))

  // 进度轮询：运行中每 1 秒拉一次，结束后停止
  const { data: progress } = useQuery({
    queryKey: QK.computeProgress,
    queryFn: api.computeProgress,
    refetchInterval: (q) => {
      const s = q.state.data?.status
      return s === 'RUNNING' ? 1000 : false
    },
    staleTime: 0,
  })

  const running = progress?.status === 'RUNNING'

  // 任务结束后刷新相关数据
  const prevStatus = useRef<ComputeProgress['status'] | undefined>(undefined)
  useEffect(() => {
    if (prevStatus.current === 'RUNNING' && progress?.status === 'SUCCESS') {
      qc.invalidateQueries({ queryKey: QK.currentPositions })
      qc.invalidateQueries({ queryKey: QK.dashboard })
      qc.invalidateQueries({ queryKey: ['position-history'] })
      toast('计算完成', 'success')
    }
    if (prevStatus.current === 'RUNNING' && progress?.status === 'FAILED') {
      toast('计算失败：' + (progress.error ?? '未知错误'), 'error')
    }
    prevStatus.current = progress?.status
  }, [progress?.status, progress?.error, qc])

  const submit = useMutation({
    mutationFn: () => api.computeAsync(mode, mode === 'from' ? startDay : undefined),
    onSuccess: (p) => {
      toast('任务已提交：' + statusLabel(p.status), 'success')
      qc.invalidateQueries({ queryKey: QK.computeProgress })
    },
    onError: (e: Error) => toast(e.message || '提交失败', 'error'),
  })

  const canSubmit = !running && !submit.isPending && (mode === 'all' || !!startDay)

  const pct = progress?.percent ?? 0
  const logs = useMemo(() => (progress?.logs ?? []).slice(-40).reverse(), [progress?.logs])

  // 设计规范：bull/bear 仅用于价格/K线，不用于 UI 状态
  const tone =
    progress?.status === 'FAILED'
      ? 'danger'
      : progress?.status === 'RUNNING' || progress?.status === 'SUCCESS'
        ? 'accent'
        : 'muted'

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Calculator size={18} className="text-accent" />
        <h1 className="text-lg font-semibold">交易计算</h1>
      </div>

      {/* ===== 计算配置 ===== */}
      <Card title="计算范围" className="p-4">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setMode('all')}
              disabled={running}
              className={cn(
                'flex items-center gap-2 rounded-btn border px-3 py-2 text-[13px] transition-colors disabled:opacity-50',
                mode === 'all'
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border text-secondary hover:bg-elevated',
              )}
            >
              <Layers size={14} />
              全量计算
            </button>
            <button
              onClick={() => setMode('from')}
              disabled={running}
              className={cn(
                'flex items-center gap-2 rounded-btn border px-3 py-2 text-[13px] transition-colors disabled:opacity-50',
                mode === 'from'
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border text-secondary hover:bg-elevated',
              )}
            >
              <Calendar size={14} />
              从指定日期计算
            </button>
          </div>

          {mode === 'from' && (
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-secondary">起始日期（含当天）</span>
              <input
                type="date"
                value={startDay}
                disabled={running}
                max={dayjs().format('YYYY-MM-DD')}
                onChange={(e) => setStartDay(e.target.value)}
                className="num h-8 rounded-input border border-border bg-elevated px-2 text-[13px] outline-none focus:border-accent disabled:opacity-50 [&::-webkit-calendar-picker-indicator]:opacity-60 [&::-webkit-calendar-picker-indicator]:invert"
              />
            </div>
          )}

          <div className="rounded-input border border-border bg-elevated/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
            {mode === 'all' ? (
              <>
                <b className="text-secondary">全量计算</b>：清空三张持仓表后，按<b className="text-secondary">全部历史交易</b>
                重新推算（等价 <span className="num">/position/computeAll</span>）。耗时较长，建议在收盘后执行。
              </>
            ) : (
              <>
                <b className="text-secondary">增量计算</b>：只重算 <span className="num">{startDay}</span> 及之后的持仓，
                之前的数据保持不变（等价 <span className="num">/position/compute?start={startDay}</span>）。
              </>
            )}
          </div>

          <div className="flex items-center gap-3">
            <Button variant="primary" onClick={() => submit.mutate()} disabled={!canSubmit}>
              {submit.isPending ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Play size={13} />
              )}
              {running ? '计算进行中…' : '开始计算'}
            </Button>
            <Button
              onClick={() => qc.invalidateQueries({ queryKey: QK.computeProgress })}
              disabled={submit.isPending}
            >
              <RefreshCw size={12} />
              刷新状态
            </Button>
            {running && (
              <span className="flex items-center gap-1.5 text-[12px] text-accent">
                <Loader2 size={12} className="animate-spin" />
                正在计算，请勿关闭页面
              </span>
            )}
          </div>
        </div>
      </Card>

      {/* ===== 进度 ===== */}
      <Card
        title="计算进度"
        extra={
          <span
            className={cn(
              'rounded px-2 py-0.5 text-[11.5px]',
              tone === 'danger' && 'bg-danger/12 text-danger',
              tone === 'accent' && 'bg-accent/12 text-accent',
              tone === 'muted' && 'bg-elevated text-muted',
            )}
          >
            {statusLabel(progress?.status ?? 'IDLE')}
          </span>
        }
        className="p-4"
      >
        <div className="flex flex-col gap-4">
          {/* 进度条 */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[12px]">
              <span className="text-secondary">
                {progress?.phase ?? '—'}
                {progress?.currentCode && (
                  <span className="num ml-2 text-muted">当前 {progress.currentCode}</span>
                )}
              </span>
              <span className="num text-secondary">
                {progress?.doneCodes ?? 0} / {progress?.totalCodes ?? 0} 只 · {pct}%
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-elevated">
              <div
                className={cn(
                  'h-full rounded-full transition-[width] duration-300',
                  progress?.status === 'FAILED' ? 'bg-danger' : 'bg-accent',
                )}
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
              />
            </div>
          </div>

          {/* 关键指标 */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Metric label="模式" value={progress?.mode === 'FROM' ? '增量' : progress?.mode === 'ALL' ? '全量' : '—'} />
            <Metric label="起始日期" value={progress?.startDay ?? '—'} mono />
            <Metric label="耗时" value={progress?.costMs ? `${(progress.costMs / 1000).toFixed(1)}s` : '—'} mono />
            <Metric label="任务号" value={progress?.taskId ?? '—'} mono />
          </div>

          {/* 写入结果 */}
          {(progress?.status === 'SUCCESS' || progress?.status === 'FAILED') && (
            <div className="grid grid-cols-3 gap-3">
              <Metric label="日持仓行数" value={progress.positionDayRows || 0} mono />
              <Metric label="历史持仓行数" value={progress.historyRows || 0} mono />
              <Metric label="交易记录更新" value={progress.tradeUpdates || 0} mono />
            </div>
          )}

          {/* 错误 */}
          {progress?.status === 'FAILED' && progress.error && (
            <div className="flex items-start gap-2 rounded-input border border-danger/30 bg-danger/10 px-3 py-2">
              <XCircle size={14} className="mt-0.5 shrink-0 text-danger" />
              <div className="text-[12px] leading-relaxed text-danger">{progress.error}</div>
            </div>
          )}

          {progress?.status === 'IDLE' && (
            <div className="flex items-center gap-2 rounded-input border border-border bg-elevated/40 px-3 py-2 text-[12px] text-muted">
              <AlertTriangle size={13} />
              {progress.message ?? '尚未执行计算'}
            </div>
          )}

          {progress?.status === 'SUCCESS' && (
            <div className="flex items-center gap-2 rounded-input border border-accent/25 bg-accent/8 px-3 py-2 text-[12px] text-accent">
              <CheckCircle2 size={13} />
              {progress.message ?? '计算完成'}
            </div>
          )}
        </div>
      </Card>

      {/* ===== 运行日志 ===== */}
      <Card title="运行日志" className="p-4">
        {logs.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-muted">暂无日志</div>
        ) : (
          <div className="max-h-64 overflow-y-auto rounded-input border border-border bg-base/40 p-3">
            <ul className="space-y-0.5">
              {logs.map((l, i) => (
                <li key={i} className="num whitespace-pre-wrap break-all text-[11.5px] leading-relaxed text-secondary">
                  {l}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  )
}

function Metric({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="rounded-input border border-border bg-elevated/40 px-3 py-2">
      <div className="mb-0.5 text-[11px] text-muted">{label}</div>
      <div className={cn('text-[13px] font-medium', mono && 'num')}>{value}</div>
    </div>
  )
}
