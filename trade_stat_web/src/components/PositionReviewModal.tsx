import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, RefreshCw, Sparkles } from 'lucide-react'
import type { HistoryPosition } from '@/lib/api'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Modal } from '@/components/Modal'
import { MarkdownRenderer } from '@/lib/markdown/MarkdownRenderer'
import { streamPositionReview, type ReviewMeta } from '@/lib/positionReviewStream'

type Phase = 'loading' | 'streaming' | 'done' | 'error'

interface Task {
  status: Phase
  content: string
  error: string
  meta?: ReviewMeta
}

export interface PositionReviewModalProps {
  row: HistoryPosition
  name: string
  onClose: () => void
}

/**
 * 单笔清仓的 AI 复盘弹窗。
 *
 * 打开时先取已保存报告（同一笔清仓只存一份）；没有才自动生成，生成完自动落库。
 */
export function PositionReviewModal({ row, name, onClose }: PositionReviewModalProps) {
  const qc = useQueryClient()
  const [task, setTask] = useState<Task | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const startedRef = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const { data: saved, isLoading } = useQuery({
    queryKey: ['position-review', row.code, row.openTime],
    queryFn: () => api.positionReview(row.code, row.openTime),
    staleTime: Infinity,
  })

  const start = useCallback(async () => {
    if (!row.term) {
      setTask({ status: 'error', content: '', error: '这笔记录缺少持仓周期，无法复盘' })
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setTask({ status: 'loading', content: '', error: '' })
    try {
      await streamPositionReview({
        code: row.code,
        term: row.term,
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev.type === 'meta') {
            const { type: _t, ...meta } = ev
            setTask((t) => (t ? { ...t, status: 'streaming', meta: meta as ReviewMeta } : t))
          } else if (ev.type === 'delta') {
            setTask((t) => (t ? { ...t, status: 'streaming', content: t.content + ev.content } : t))
          } else if (ev.type === 'error') {
            setTask((t) => (t ? { ...t, status: 'error', error: ev.message } : t))
          } else if (ev.type === 'done') {
            setTask((t) => (t ? { ...t, status: 'done' } : t))
          }
        },
      })
      qc.invalidateQueries({ queryKey: ['position-review', row.code, row.openTime] })
    } catch (e) {
      if (!controller.signal.aborted) {
        setTask((t) => (t ? { ...t, status: 'error', error: e instanceof Error ? e.message : '生成失败' } : t))
      }
    }
  }, [row.code, row.term, row.openTime, qc])

  // 已保存就直接看；没有则自动生成一次
  useEffect(() => {
    if (startedRef.current) return
    if (isLoading) return
    startedRef.current = true
    if (!saved) start()
  }, [isLoading, saved, start])

  // 流式生成时自动滚到底
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [task?.content])

  const content = task ? task.content : (saved?.content ?? '')
  const busy = task?.status === 'loading' || task?.status === 'streaming'
  const meta = task?.meta
  // 收益率口径：最终收益 ÷ 最大持仓市值（与评分一致），不是 (收入−支出)/支出
  const shownRate = meta?.profitRate ?? saved?.profitRate ?? row.profitRate
  const peakMv = meta?.peakMarketValue ?? saved?.peakMarketValue ?? null

  return (
    <Modal
      onClose={() => {
        abortRef.current?.abort()
        onClose()
      }}
      ariaLabel="清仓交易 AI 复盘"
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[92vw] max-w-[880px] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <span className="text-sm font-medium">{name}</span>
        <span className="num text-[11.5px] text-muted">{row.code}</span>
        <span className="text-[11.5px] text-muted">AI 交易复盘</span>
        <span className="text-[11.5px] text-muted">
          {row.openTime} → {row.closeTime ?? '—'}
        </span>
        {task?.status === 'streaming' && (
          <span className="inline-flex items-center gap-1 text-[11.5px] text-accent">
            <Loader2 size={11} className="animate-spin" /> 生成中…
          </span>
        )}
        {task?.status === 'done' && <span className="text-[11.5px] text-bull">已完成并保存</span>}
        {task?.status === 'error' && <span className="text-[11.5px] text-bear">失败</span>}
        <button
          onClick={() => {
            abortRef.current?.abort()
            onClose()
          }}
          aria-label="关闭"
          className="ml-auto rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          ✕
        </button>
      </div>

      {/* 关键指标 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/60 bg-base/20 px-4 py-2 text-[11.5px]">
        <span className="text-muted">
          盈亏{' '}
          <span className={cn('num ml-1', row.profit >= 0 ? 'text-bull' : 'text-bear')}>
            {row.profit >= 0 ? '+' : ''}
            {row.profit.toFixed(2)}
          </span>
        </span>
        <span className="text-muted" title="收益率 = 最终收益 ÷ 最大持仓市值">
          收益率{' '}
          <span className={cn('num ml-1', shownRate >= 0 ? 'text-bull' : 'text-bear')}>
            {(shownRate * 100).toFixed(2)}%
          </span>
        </span>
        {peakMv != null && peakMv > 0 && (
          <span className="text-muted" title="持仓期内市值最一天的持仓规模">
            最大持仓市值 <span className="num ml-1 text-foreground">{(peakMv / 10000).toFixed(1)} 万</span>
          </span>
        )}
        <span className="text-muted">
          持仓 <span className="num ml-1 text-foreground">{row.holdDays}</span> 天
        </span>
        <span className="text-muted">
          成交 <span className="num ml-1 text-foreground">{meta?.tradeCount ?? row.count}</span> 笔
        </span>
        {(meta?.totalScore ?? row.score) != null && (
          <span className="text-muted">
            交易评分 <span className="num ml-1 text-foreground">{(meta?.totalScore ?? row.score)!.toFixed(1)}</span>
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-1 text-[10.5px] text-muted">
          <Sparkles size={11} className="text-accent" />
          基于成交明细 / 持仓期行情 / 六维评分
        </span>
      </div>

      <div ref={bodyRef} className="max-h-[66vh] overflow-y-auto px-5 py-4">
        {busy && !content ? (
          <div className="flex h-40 items-center justify-center text-sm text-muted">
            <Loader2 size={16} className="mr-2 animate-spin" /> 正在整理这笔交易的成交与行情…
          </div>
        ) : task?.status === 'error' && !content ? (
          <div className="rounded-input border border-bear/30 bg-bear/10 px-3 py-2 text-[12.5px] text-bear">
            {task.error}
          </div>
        ) : content ? (
          <MarkdownRenderer content={content} />
        ) : (
          <div className="flex h-40 items-center justify-center text-sm text-muted">暂无复盘内容</div>
        )}
        {task?.status === 'error' && content && (
          <div className="mt-3 rounded-input border border-bear/30 bg-bear/10 px-3 py-2 text-[12px] text-bear">
            {task.error}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border px-4 py-3">
        <div className="text-[11px] text-muted">
          {saved?.updatedTime ? `上次生成：${saved.updatedTime}` : '复盘会自动保存，下次打开直接查看'}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={start}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1.5 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-40"
          >
            <RefreshCw size={12} className={busy ? 'animate-spin' : ''} />
            重新生成
          </button>
          <button
            onClick={() => {
              abortRef.current?.abort()
              onClose()
            }}
            className="rounded-btn bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-accent/90"
          >
            关闭
          </button>
        </div>
      </div>
    </Modal>
  )
}
