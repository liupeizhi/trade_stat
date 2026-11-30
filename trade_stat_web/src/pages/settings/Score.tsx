import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Play, RefreshCw, Loader2, Calculator, Layers, Database, Clock } from 'lucide-react'
import { api, type ComputeProgress } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { Card, Button } from '@/components/ui'
import { toast } from '@/components/Toast'
import { cn } from '@/lib/cn'

type Mode = 'missing' | 'all' | 'recent'

const MODES: Array<{ key: Mode; label: string; desc: string; icon: React.ReactNode }> = [
  {
    key: 'missing',
    label: '只算缺失',
    desc: '给还没评分、或评分口径已过期的记录补分（推荐日常使用）',
    icon: <Database size={14} />,
  },
  {
    key: 'recent',
    label: '近 N 天',
    desc: '只重算最近一段时间内的清仓记录',
    icon: <Clock size={14} />,
  },
  {
    key: 'all',
    label: '全部重算',
    desc: '把 400 多笔清仓记录全部按当前口径重算一遍',
    icon: <Layers size={14} />,
  },
]

/**
 * 系统设置 → 交易评分。
 *
 * 评分口径见后端 HistoryScoreService：超额收益25 / 收益率20 / 风险控制20 /
 * 执行质量15 / 绝对盈亏10 / 成本磨损10。
 *
 * 除了这里手动触发，每天 15:10 收盘后定时任务会自动给当日清仓记录评分。
 */
export default function ScoreSettings() {
  const qc = useQueryClient()
  const [mode, setMode] = useState<Mode>('missing')
  const [days, setDays] = useState(90)

  const { data: progress } = useQuery({
    queryKey: QK.scoreProgress,
    queryFn: api.scoreProgress,
    refetchInterval: (q) => (q.state.data?.status === 'RUNNING' ? 1000 : false),
    staleTime: 0,
  })

  const running = progress?.status === 'RUNNING'

  const prevStatus = useRef<ComputeProgress['status'] | undefined>(undefined)
  useEffect(() => {
    if (prevStatus.current === 'RUNNING' && progress?.status === 'SUCCESS') {
      qc.invalidateQueries({ queryKey: ['history-positions'] })
      qc.invalidateQueries({ queryKey: ['position-history'] })
      // 分析 → 交易评分页读的是同一批 score 的聚合统计
      qc.invalidateQueries({ queryKey: QK.scoreStats })
      toast('评分完成', 'success')
    }
    if (prevStatus.current === 'RUNNING' && progress?.status === 'FAILED') {
      toast('评分失败：' + (progress.error ?? '未知错误'), 'error')
    }
    prevStatus.current = progress?.status
  }, [progress?.status, progress?.error, qc])

  const submit = useMutation({
    mutationFn: () => api.scoreAsync(mode, mode === 'recent' ? days : undefined),
    onSuccess: (p) => {
      toast(p.status === 'RUNNING' ? '评分任务已提交' : '任务状态：' + p.status, 'success')
      qc.invalidateQueries({ queryKey: QK.scoreProgress })
    },
    onError: (e: Error) => toast(e.message || '提交失败', 'error'),
  })

  const pct = progress?.percent ?? 0
  const logs = useMemo(() => (progress?.logs ?? []).slice(-40).reverse(), [progress?.logs])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Calculator size={18} className="text-accent" />
        <h1 className="text-lg font-semibold">交易评分</h1>
        <span className="text-[12px] text-muted">
          每天 15:10 收盘后自动给当日清仓记录评分，也可以在这里手动补算
        </span>
      </div>

      {/* 范围选择 */}
      <Card title="评分范围" className="p-4">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {MODES.map((m) => (
              <button
                key={m.key}
                onClick={() => setMode(m.key)}
                disabled={running}
                className={cn(
                  'flex items-center gap-2 rounded-btn border px-3 py-2 text-[13px] transition-colors disabled:opacity-50',
                  mode === m.key
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-border text-secondary hover:bg-elevated',
                )}
              >
                {m.icon}
                {m.label}
              </button>
            ))}
          </div>

          {mode === 'recent' && (
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-secondary">最近</span>
              <input
                type="number"
                min={1}
                max={3650}
                value={days}
                disabled={running}
                onChange={(e) => setDays(Number(e.target.value) || 90)}
                className="num h-8 w-24 rounded-input border border-border bg-elevated px-2 text-[13px] outline-none focus:border-accent disabled:opacity-50"
              />
              <span className="text-[12px] text-secondary">天</span>
            </div>
          )}

          <div className="rounded-input border border-border bg-elevated/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
            {MODES.find((m) => m.key === mode)?.desc}
            <br />
            口径：超额收益 25 / 收益率 20 / 风险控制 20 / 执行质量 15 / 绝对盈亏 10 / 成本磨损 10，
            持仓时间不参与评分。收益率与最大浮亏均以「峰值持仓市值」为分母。
          </div>

          <div className="flex items-center gap-3">
            <Button variant="primary" onClick={() => submit.mutate()} disabled={running || submit.isPending}>
              {submit.isPending ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              {running ? '评分进行中…' : '开始评分'}
            </Button>
            <Button onClick={() => qc.invalidateQueries({ queryKey: QK.scoreProgress })} disabled={submit.isPending}>
              <RefreshCw size={12} />
              刷新状态
            </Button>
          </div>
        </div>
      </Card>

      {/* 进度 */}
      <Card
        title="评分进度"
        extra={
          <span
            className={cn(
              'rounded px-2 py-0.5 text-[11.5px]',
              progress?.status === 'FAILED' && 'bg-danger/12 text-danger',
              (progress?.status === 'RUNNING' || progress?.status === 'SUCCESS') && 'bg-accent/12 text-accent',
              (!progress || progress.status === 'IDLE') && 'bg-elevated text-muted',
            )}
          >
            {progress?.status === 'RUNNING'
              ? '评分中'
              : progress?.status === 'SUCCESS'
                ? '已完成'
                : progress?.status === 'FAILED'
                  ? '失败'
                  : '空闲'}
          </span>
        }
        className="p-4"
      >
        <div className="flex flex-col gap-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[12px]">
              <span className="text-secondary">
                {progress?.phase ?? '—'}
                {progress?.currentCode && <span className="num ml-2 text-muted">{progress.currentCode}</span>}
              </span>
              <span className="num text-secondary">
                {progress?.doneCodes ?? 0} / {progress?.totalCodes ?? 0} 笔 · {pct}%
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

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Metric label="耗时" value={progress?.costMs ? `${(progress.costMs / 1000).toFixed(1)}s` : '—'} />
            <Metric label="结果" value={progress?.message ?? '—'} />
            <Metric label="任务号" value={progress?.taskId ?? '—'} />
            <Metric label="评分口径" value="v3" />
          </div>

          {progress?.status === 'FAILED' && progress.error && (
            <div className="rounded-input border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
              {progress.error}
            </div>
          )}
        </div>
      </Card>

      {/* 日志 */}
      <Card title="运行日志" className="p-4">
        {logs.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-muted">暂无日志</div>
        ) : (
          <div className="max-h-60 overflow-y-auto rounded-input border border-border bg-base/40 p-3">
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

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-input border border-border bg-elevated/40 px-3 py-2">
      <div className="mb-0.5 text-[11px] text-muted">{label}</div>
      <div className="num truncate text-[13px] font-medium">{value}</div>
    </div>
  )
}
