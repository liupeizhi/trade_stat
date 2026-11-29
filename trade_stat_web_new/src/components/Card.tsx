import { cn } from '@/lib/cn'

export interface CardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: React.ReactNode
  extra?: React.ReactNode
}

/** 通用卡片容器 */
export function Card({ title, extra, children, className, ...rest }: CardProps) {
  return (
    <div
      className={cn('rounded-card border border-border bg-surface', className)}
      {...rest}
    >
      {(title || extra) && (
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="text-sm font-medium">{title}</div>
          {extra && <div className="flex items-center gap-2">{extra}</div>}
        </div>
      )}
      {children}
    </div>
  )
}
