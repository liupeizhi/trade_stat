import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Loader2 } from 'lucide-react'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { toast } from '@/components/Toast'
import { cn } from '@/lib/cn'
import { Modal } from '@/components/Modal'
import { scoreTone } from '@/lib/tradeScore'
import { fmtMoney, fmtMoneyComma } from '@/lib/format'
import type { HistoryScore } from '@/lib/api'

export interface ScoreModalProps {
  data: HistoryScore
  /** 股票名称（可选，用于标题） */
  name?: string
  onClose: () => void
  /** 重算后回传最新评分（父级用它更新列表行） */
  onUpdated?: (next: HistoryScore) => void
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

/** 各维度满分（与后端一致） */
const DIM_MAX: Record<string, number> = {
  超额收益: 25,
  收益率: 20,
  风险控制: 20,
  执行质量: 15,
  绝对盈亏: 10,
  成本磨损: 10,
}

const pct = (v: number | null | undefined, digits = 2) =>
  v == null ? '—' : `${(v * 100).toFixed(digits)}%`

/**
 * 交易评分详情弹窗（新版口径）。
 *
 * 六维：超额收益 / 收益率 / 风险控制 / 执行质量 / 绝对盈亏 / 成本磨损；
 * 持仓时间不参与评分。
 */
export function ScoreModal({ data, name, onClose, onUpdated }: ScoreModalProps) {
  const qc = useQueryClient()
  const [recalc, setRecalc] = useState(false)
  const [current, setCurrent] = useState<HistoryScore>(data)
  const tone = scoreTone(current.totalScore)
  const dimensions = useMemo(() => Object.entries(current.dimensionScores), [current.dimensionScores])

  return (
    <Modal
      onClose={onClose}
      ariaLabel="交易评分详情"
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[820px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="text-sm font-medium">
          交易评分详情
          {name && <span className="ml-2 text-[12px] font-normal text-muted">{name}</span>}
          <span className="num ml-2 text-[11.5px] font-normal text-muted">
            {current.term} 起 · 持有 {current.holdDays} 天 · {current.tradeCount} 笔交易
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              setRecalc(true)
              try {
                const next = await api.recalculateScore(current.code, current.term)
                setCurrent(next)
                onUpdated?.(next)
                qc.invalidateQueries({ queryKey: ['history-positions'] })
                qc.invalidateQueries({ queryKey: QK.scoreStats })
                toast('已重算并保存', 'success')
              } catch (e) {
                toast((e as Error).message || '重算失败', 'error')
              } finally {
                setRecalc(false)
              }
            }}
            disabled={recalc}
            className="flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11.5px] text-secondary transition-colors hover:bg-elevated disabled:opacity-50"
          >
            {recalc ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
            重算
          </button>
          <button
            onClick={onClose}
            aria-label="关闭"
            className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="max-h-[74vh] space-y-3 overflow-y-auto p-4">
        {/* 评分概览 */}
        <section className="rounded-card border border-border bg-elevated/40 p-4">
          <div className="mb-2 text-[12px] text-muted">评分概览</div>
          <div className="flex items-baseline gap-1.5">
            <span className={cn('num text-[32px] font-semibold leading-none', TONE_TEXT[tone])}>
              {current.totalScore.toFixed(1)}
            </span>
            <span className="text-[12px] text-muted">/ 100</span>
            <span className={cn('ml-2 rounded px-1.5 py-0.5 text-[11px]', TONE_TEXT[tone])}>
              {current.totalScore >= 85
                ? '优秀'
                : current.totalScore >= 70
                  ? '良好'
                  : current.totalScore >= 55
                    ? '一般'
                    : current.totalScore >= 40
                      ? '较差'
                      : '很差'}
            </span>
          </div>
          <div className={cn('mt-2 h-1.5 overflow-hidden rounded-full bg-base')}>
            <div
              className={cn('h-full rounded-full transition-[width] duration-300', TONE_BG[tone])}
              style={{ width: `${Math.min(100, Math.max(0, current.totalScore))}%` }}
            />
          </div>
        </section>

        {/* 维度得分 */}
        <section className="rounded-card border border-border bg-elevated/40 p-4">
          <div className="mb-3 text-[12px] text-muted">评分维度</div>
          <div className="space-y-2.5">
            {dimensions.map(([label, score]) => {
              const max = DIM_MAX[label] ?? 20
              const ratio = max > 0 ? score / max : 0
              return (
                <div key={label} className="flex items-center gap-3">
                  <div className="w-[74px] shrink-0 text-[12px] text-secondary">{label}</div>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-base">
                    <div
                      className={cn(
                        'h-full rounded-full',
                        ratio >= 0.75 ? 'bg-bull' : ratio >= 0.4 ? 'bg-warning' : 'bg-bear',
                      )}
                      style={{ width: `${Math.min(100, ratio * 100)}%` }}
                    />
                  </div>
                  <div className="num w-[76px] shrink-0 whitespace-nowrap text-right text-[12px]">
                    {score.toFixed(1)} / {max}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* 指标明细 */}
        <section className="rounded-card border border-border bg-elevated/40 p-4">
          <div className="mb-3 text-[12px] text-muted">指标明细</div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px] lg:grid-cols-3">
            <Metric
              label="收益率（÷峰值市值）"
              value={pct(current.returnRate)}
              tone={current.returnRate}
            />
            <Metric label="沪深300 同期" value={pct(current.benchmarkRate)} />
            <Metric label="超额收益" value={pct(current.excessReturn)} tone={current.excessReturn} />
            <Metric label="平均持仓市值" value={fmtMoneyComma(current.avgMarketValue)} />
            <Metric label="峰值持仓市值" value={fmtMoneyComma(current.peakMarketValue)} />
            <Metric
              label="最大浮亏（持有期）"
              value={pct(current.maxDrawdown)}
              tone={current.maxDrawdown}
            />
            <Metric label="盈亏金额" value={fmtMoneyComma(current.profit)} tone={current.profit} />
            <Metric label="费用合计" value={fmtMoney(current.feeTotal)} />
            <Metric label="费用 / 平均市值" value={pct(current.feeRatio)} />
            <Metric label="交易次数" value={`${current.tradeCount} 笔`} />
            <Metric label="月均交易" value={`${current.tradesPerMonth.toFixed(1)} 笔`} />
            <Metric
              label="买入分位"
              value={`${(current.buyPercentile * 100).toFixed(0)}%（0=最低）`}
            />
            <Metric
              label="卖出分位"
              value={`${(current.sellPercentile * 100).toFixed(0)}%（100=最高）`}
            />
            <Metric label="盈亏历史分位" value={`${(current.profitPercentile * 100).toFixed(0)}%`} />
          </div>
        </section>

        {/* 说明 */}
        <section className="rounded-card border border-border bg-elevated/40 p-4">
          <div className="mb-2 text-[12px] text-muted">评分说明</div>
          <div className="text-[12.5px] leading-relaxed text-secondary">{current.scoreDescription}</div>
        </section>
      </div>
    </Modal>
  )
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string
  value: React.ReactNode
  tone?: number | null
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-muted">{label}</span>
      <span
        className={cn(
          'num font-medium',
          tone == null ? 'text-foreground' : tone > 0 ? 'text-bull' : tone < 0 ? 'text-bear' : 'text-foreground',
        )}
      >
        {value}
      </span>
    </div>
  )
}
