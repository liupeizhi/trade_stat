import { useState } from 'react'
import { Info } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface InfoTipProps {
  /** 提示内容 */
  content: React.ReactNode
  className?: string
  size?: number
}

/**
 * 信息提示图标 —— 悬停显示说明气泡。
 *
 * 用于统计卡片右上角的字段解释（等价于旧版的 <Tooltip><InfoCircleOutlined/></Tooltip>）。
 */
export function InfoTip({ content, className, size = 13 }: InfoTipProps) {
  const [open, setOpen] = useState(false)

  return (
    <span
      className={cn('relative inline-flex items-center', className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label="查看说明"
        className="inline-flex items-center text-muted transition-colors hover:text-foreground"
      >
        <Info size={size} />
      </button>
      {open && (
        <span
          role="tooltip"
          className="pointer-events-none absolute right-0 top-full z-50 mt-1.5 w-max max-w-[260px] rounded-btn border border-border bg-elevated px-2.5 py-1.5 text-[12px] leading-snug text-foreground shadow-lg"
        >
          {content}
        </span>
      )}
    </span>
  )
}
