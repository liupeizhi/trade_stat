import { useMemo } from 'react'
import { cn } from '@/lib/cn'
import { Modal } from '@/components/Modal'
import { scoreTone, type ScoreResult } from '@/lib/tradeScore'

export interface ScoreModalProps {
  data: ScoreResult
  /** 股票名称（可选，用于标题） */
  name?: string
  onClose: () => void
}

const TONE_TEXT = {
  bull: 'text-bull',
  warning: 'text-warning',
  bear: 'text-bear',
} as const

const TONE_BG = {
  bull: 'bg-bull',
  warning: 'bg-warning',
  bear: 'bg-bear',
} as const

/**
 * 交易评分详情弹窗 —— 对应旧版「交易评分详情」Modal。
 *
 * 四块内容：评分概览 / 评分维度 / 评分说明 / 原始数据
 */
export function ScoreModal({ data, name, onClose }: ScoreModalProps) {
  const tone = scoreTone(data.totalScore)

  const dimensions = useMemo(() => Object.entries(data.dimensionScores), [data.dimensionScores])

  return (
    <Modal
      onClose={onClose}
      ariaLabel="交易评分详情"
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[800px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="text-sm font-medium">
          交易评分详情
          {name && <span className="ml-2 text-[12px] font-normal text-muted">{name}</span>}
        </div>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          ✕
        </button>
      </div>

      <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4">
        {/* 评分概览 */}
        <section className="rounded-card border border-border bg-elevated/40 p-4">
          <div className="mb-2 text-[12px] text-muted">评分概览</div>
          <div className="flex items-baseline gap-1.5">
            <span className={cn('num text-[32px] font-semibold leading-none', TONE_TEXT[tone])}>
              {data.totalScore}
            </span>
            <span className="text-[12px] text-muted">分</span>
            <span className="ml-3 text-[13px] text-secondary">
              满分 100 · {data.code}
            </span>
          </div>
        </section>

        {/* 评分维度 */}
        <section className="rounded-card border border-border p-4">
          <div className="mb-3 text-[12px] text-muted">评分维度</div>
          <div className="space-y-3">
            {dimensions.map(([key, value]) => (
              <div key={key} className="flex items-center gap-3">
                <span className="w-[96px] shrink-0 text-[12.5px] text-secondary">{key}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-elevated">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-300"
                    style={{ width: `${Math.min(100, (value / 100) * 100)}%` }}
                  />
                </div>
                <span className="num w-[48px] shrink-0 text-right text-[13px]">{value} 分</span>
              </div>
            ))}
          </div>
        </section>

        {/* 评分说明 */}
        <section className="rounded-card border border-border p-4">
          <div className="mb-2 text-[12px] text-muted">评分说明</div>
          <p className="text-[13px] leading-relaxed text-secondary">{data.scoreDescription}</p>
        </section>

        {/* 原始数据 */}
        <section className="rounded-card border border-border p-4">
          <div className="mb-2 text-[12px] text-muted">原始数据</div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-[13px]">
            <div className="flex justify-between">
              <dt className="text-muted">股票代码</dt>
              <dd className="num">{data.code}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">交易时间</dt>
              <dd className="num">{data.tradeTime}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">操作类型</dt>
              <dd className={data.opt === 1 ? 'text-bull' : 'text-bear'}>
                {data.opt === 1 ? '买入' : '卖出'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">收益率</dt>
              <dd
                className={cn(
                  'num',
                  (data.profitRate ?? 0) > 0 ? 'text-bull' : (data.profitRate ?? 0) < 0 ? 'text-bear' : 'text-muted',
                )}
              >
                {data.profitRate != null ? (data.profitRate * 100).toFixed(2) : '0.00'}%
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">持仓天数</dt>
              <dd className="num">{data.holdDays ?? 0}天</dd>
            </div>
          </dl>
        </section>
      </div>

      <div className="flex justify-end border-t border-border px-4 py-2.5">
        <button
          onClick={onClose}
          className="rounded-btn bg-accent px-4 py-1.5 text-[13px] font-medium text-white transition-colors hover:bg-accent/90"
        >
          确定
        </button>
      </div>
    </Modal>
  )
}

/** 评分档位进度条颜色（供外部复用） */
export const SCORE_TONE_BG = TONE_BG
