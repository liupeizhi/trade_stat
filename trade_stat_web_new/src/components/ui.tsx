import { cn } from '@/lib/cn'

export { Card } from '@/components/Card'
export type { CardProps } from '@/components/Card'

// ===== Button =====

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white hover:bg-accent/90 disabled:bg-accent/40',
  secondary:
    'border border-border bg-elevated text-foreground hover:bg-border/40 disabled:opacity-40',
  ghost: 'text-secondary hover:bg-elevated hover:text-foreground disabled:opacity-40',
  danger: 'bg-danger text-white hover:bg-danger/90 disabled:opacity-40',
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-[12px]',
  md: 'h-8 px-3 text-[13px]',
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-btn font-medium transition-colors',
        'disabled:cursor-not-allowed',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

// ===== Select =====

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  options: Array<{ value: string; label: string }>
  placeholder?: string
}

export function Select({ options, placeholder, className, ...rest }: SelectProps) {
  return (
    <select
      className={cn(
        'h-8 rounded-input border border-border bg-elevated px-2 text-[13px] text-foreground',
        'outline-none transition-colors focus:border-accent',
        className,
      )}
      {...rest}
    >
      {placeholder && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

// ===== Input =====

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export function Input({ className, ...rest }: InputProps) {
  return (
    <input
      className={cn(
        'h-8 rounded-input border border-border bg-elevated px-2.5 text-[13px] text-foreground',
        'outline-none transition-colors focus:border-accent placeholder:text-muted',
        className,
      )}
      {...rest}
    />
  )
}

// ===== Badge =====

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode
  tone?: 'neutral' | 'bull' | 'bear' | 'accent' | 'warning'
  className?: string
}) {
  const tones = {
    neutral: 'bg-elevated text-secondary border-border',
    bull: 'bg-bull/12 text-bull border-bull/25',
    bear: 'bg-bear/12 text-bear border-bear/25',
    accent: 'bg-accent/12 text-accent border-accent/25',
    warning: 'bg-warning/12 text-warning border-warning/25',
  }
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] leading-none',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

// ===== Stat =====

export function Stat({
  label,
  value,
  valueClassName,
  hint,
}: {
  label: React.ReactNode
  value: React.ReactNode
  valueClassName?: string
  hint?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-[12px] text-muted">{label}</div>
      <div className={cn('num text-xl font-semibold tabular-nums', valueClassName)}>{value}</div>
      {hint && <div className="text-[11px] text-muted">{hint}</div>}
    </div>
  )
}
