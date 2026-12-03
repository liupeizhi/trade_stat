import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface DrawerProps {
  open: boolean
  title: React.ReactNode
  onClose: () => void
  children: React.ReactNode
  /** 抽屉宽度（px 或 CSS 值），默认 720 —— 与旧版 antd Drawer 一致 */
  width?: number | string
  /** 底部固定操作区 */
  footer?: React.ReactNode
  /** 点击遮罩是否关闭（旧版 maskClosable=false） */
  maskClosable?: boolean
  className?: string
}

/**
 * 右侧滑出抽屉 —— 对应旧版的 antd Drawer。
 *
 * 行为与旧版一致：
 * - ESC 关闭
 * - 遮罩默认不响应点击（maskClosable=false，避免误关填了一半的表单）
 * - 打开时锁定 body 滚动
 */
export function Drawer({
  open,
  title,
  onClose,
  children,
  width = 720,
  footer,
  maskClosable = false,
  className,
}: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  // onClose 存 ref：焦点/ESC 的 effect 只在「打开」时装一次。
  // 否则父级每次重渲染（onClose 是内联箭头函数时尤其明显）都会重跑 effect，
  // 30ms 后再次把焦点抢到抽屉面板上 —— 表现就是输入框每敲一下就失焦。
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // 只在打开时把焦点移入抽屉
    const t = window.setTimeout(() => panelRef.current?.focus(), 30)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      window.clearTimeout(t)
    }
    // 依赖只留 open：onClose 走 ref
  }, [open])

  if (!open) return null

  const widthStyle = typeof width === 'number' ? `${width}px` : width

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* 遮罩 */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
        onClick={maskClosable ? onClose : undefined}
        aria-hidden
      />

      {/* 面板 */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        tabIndex={-1}
        style={{ width: widthStyle }}
        className={cn(
          'relative flex h-full max-w-[95vw] flex-col border-l border-border bg-surface shadow-2xl outline-none',
          className,
        )}
      >
        {/* 头部 */}
        <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button
            onClick={onClose}
            aria-label="关闭"
            className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>

        {/* 内容（可滚动） */}
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {/* 底部操作区 */}
        {footer && (
          <div className="shrink-0 border-t border-border bg-surface px-5 py-3">{footer}</div>
        )}
      </div>
    </div>
  )
}
