import { cn } from '@/lib/cn'

/** 表单行：左标签 + 右控件（对应旧版 Form layout="horizontal" labelAlign="right"） */
export function Field({
  label,
  required,
  children,
  hint,
  className,
}: {
  label: React.ReactNode
  required?: boolean
  children: React.ReactNode
  hint?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('mb-4 flex items-start gap-3', className)}>
      <label className="flex w-[88px] shrink-0 items-center justify-end gap-0.5 pt-1.5 text-[13px] text-secondary">
        {required && <span className="text-danger">*</span>}
        {label}
      </label>
      <div className="min-w-0 flex-1">
        {children}
        {hint && <div className="mt-1 text-[11px] text-muted">{hint}</div>}
      </div>
    </div>
  )
}

export interface NumberInputProps {
  value: number | null
  onChange: (v: number | null) => void
  min?: number
  max?: number
  step?: number
  /** 前缀装饰（旧版 addonBefore="+"） */
  addonBefore?: string
  /** 后缀单位（旧版 addonAfter="股" / "¥"） */
  addonAfter?: string
  placeholder?: string
  className?: string
  disabled?: boolean
}

/** 数字输入框 —— 对应旧版 InputNumber + addonBefore/addonAfter */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  addonBefore,
  addonAfter,
  placeholder,
  className,
  disabled,
}: NumberInputProps) {
  return (
    <div
      className={cn(
        'flex h-8 items-center overflow-hidden rounded-input border border-border bg-elevated transition-colors focus-within:border-accent',
        disabled && 'opacity-50',
        className,
      )}
    >
      {addonBefore && (
        <span className="shrink-0 border-r border-border px-2 text-[12px] text-muted">
          {addonBefore}
        </span>
      )}
      <input
        type="number"
        value={value ?? ''}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => {
          const raw = e.target.value
          onChange(raw === '' ? null : Number(raw))
        }}
        className="num min-w-0 flex-1 bg-transparent px-2.5 text-[13px] text-foreground outline-none placeholder:text-muted [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      {addonAfter && (
        <span className="shrink-0 border-l border-border px-2 text-[12px] text-muted">
          {addonAfter}
        </span>
      )}
    </div>
  )
}

export interface DateTimeInputProps {
  /** 格式 "YYYY-MM-DD HH:mm:ss" */
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
}

/**
 * 日期时间输入 —— 对应旧版 DatePicker showTime。
 * 用原生 datetime-local 承载，值统一转成后端要的 "YYYY-MM-DD HH:mm:ss"。
 */
export function DateTimeInput({ value, onChange, placeholder, className }: DateTimeInputProps) {
  // "2026-11-29 14:32:51" → "2026-11-29T14:32"
  const toLocal = (v: string) => {
    if (!v) return ''
    const [d, t = ''] = v.split(' ')
    return `${d}T${t.slice(0, 5)}`
  }

  // "2026-11-29T14:32" → "2026-11-29 14:32:00"
  const fromLocal = (v: string) => {
    if (!v) return ''
    const [d, t = '00:00'] = v.split('T')
    return `${d} ${t.length === 5 ? `${t}:00` : t}`
  }

  return (
    <input
      type="datetime-local"
      value={toLocal(value)}
      placeholder={placeholder}
      onChange={(e) => onChange(fromLocal(e.target.value))}
      className={cn(
        'num h-8 rounded-input border border-border bg-elevated px-2.5 text-[13px] text-foreground',
        'outline-none transition-colors focus:border-accent',
        '[&::-webkit-calendar-picker-indicator]:opacity-60 [&::-webkit-calendar-picker-indicator]:invert',
        className,
      )}
    />
  )
}
