import { cn } from '@/lib/cn'
import { InfoTip } from '@/components/InfoTip'

export interface ChartCardProps {
  title: React.ReactNode
  /** 右上角信息提示（悬停说明） */
  tip?: React.ReactNode
  /** 主数值（大字号） */
  total: React.ReactNode
  /** 主数值配色 */
  totalClassName?: string
  /** 底部辅助信息行 */
  children?: React.ReactNode
  className?: string
}

/**
 * 统计卡片 —— 对应旧版的 ChartCard。
 *
 * 布局：标题 + 右上角提示图标 / 30px 主数值 / 底部辅助信息行。
 */
export function ChartCard({ title, tip, total, totalClassName, children, className }: ChartCardProps) {
  return (
    <div className={cn('rounded-card border border-border bg-surface p-5', className)}>
      {/* 标题行 */}
      <div className="mb-1 flex items-start justify-between gap-2">
        <span className="text-[13px] text-secondary">{title}</span>
        {tip && <InfoTip content={tip} />}
      </div>

      {/* 主数值 */}
      <div
        className={cn(
          'num mt-1 overflow-hidden text-ellipsis whitespace-nowrap text-[28px] font-semibold leading-[38px] text-foreground',
          totalClassName,
        )}
        title={typeof total === 'string' ? total : undefined}
      >
        {total}
      </div>

      {/* 辅助信息 */}
      {children && (
        <div className="mt-2 flex min-h-[22px] flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
          {children}
        </div>
      )}
    </div>
  )
}

/** 卡片底部的一个「标签: 数值」片段 */
export function CardField({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-muted">{label}</span>
      <span className="num text-secondary">{value}</span>
    </span>
  )
}
