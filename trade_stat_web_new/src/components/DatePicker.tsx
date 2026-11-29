import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'
import dayjs, { type Dayjs } from 'dayjs'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

export interface DatePickerProps {
  value?: Dayjs | null
  onChange?: (d: Dayjs | null) => void
  /** 是否隐藏周六周日列（交易日历场景） */
  hideWeekend?: boolean
  /** 禁用的日期 */
  disabledDate?: (d: Dayjs) => boolean
  /** 自定义日期内容 */
  dateRender?: (d: Dayjs) => React.ReactNode
  /** 切换月份时通知父组件（用于按可视月份懒加载数据） */
  onPanelChange?: (month: Dayjs) => void
  className?: string
}

/**
 * 月历日期选择器。
 *
 * ⚠️ hideWeekend：交易日历场景只显示周一至周五。
 *    实现方式与 antd 不同 —— antd 用 CSS 选择器隐藏列（且要用 v4 的
 *    .ant-picker-date-panel 类名，用错会静默失效），这里直接构造列，
 *    从根上不存在选择器失效的风险。
 */
export function DatePicker({
  value,
  onChange,
  hideWeekend = false,
  disabledDate,
  dateRender,
  onPanelChange,
  className,
}: DatePickerProps) {
  const [cursor, setCursor] = useState<Dayjs>(value ?? dayjs())

  const visibleWeekdays = useMemo(
    () => (hideWeekend ? WEEKDAYS.slice(0, 5) : WEEKDAYS),
    [hideWeekend],
  )

  const weeks = useMemo(() => {
    const start = cursor.startOf('month').startOf('week')
    // dayjs 默认周起始为周日，这里手动对齐到周一
    const offset = (start.day() + 6) % 7
    const gridStart = start.subtract(offset, 'day')

    const rows: Dayjs[][] = []
    let cur = gridStart
    for (let r = 0; r < 6; r++) {
      const row: Dayjs[] = []
      for (let c = 0; c < 7; c++) {
        // hideWeekend 时跳过周六日两列
        if (hideWeekend && c >= 5) {
          cur = cur.add(1, 'day')
          continue
        }
        row.push(cur)
        cur = cur.add(1, 'day')
      }
      if (row.length) rows.push(row)
    }
    return rows
  }, [cursor, hideWeekend])

  const today = dayjs()

  return (
    <div className={cn('w-[280px] select-none rounded-card border border-border bg-surface p-3', className)}>
      {/* 头部 */}
      <div className="mb-2 flex items-center justify-between">
        <button
          onClick={() => {
            const next = cursor.subtract(1, 'month')
            setCursor(next)
            onPanelChange?.(next)
          }}
          className="flex h-6 w-6 items-center justify-center rounded text-secondary hover:bg-elevated"
        >
          <ChevronLeft size={14} />
        </button>
        <div className="text-[13px] font-medium">
          {cursor.format('YYYY年')} {cursor.month() + 1} 月
        </div>
        <button
          onClick={() => {
            const next = cursor.add(1, 'month')
            setCursor(next)
            onPanelChange?.(next)
          }}
          className="flex h-6 w-6 items-center justify-center rounded text-secondary hover:bg-elevated"
        >
          <ChevronRight size={14} />
        </button>
      </div>

      {/* 星期表头 */}
      <div className="mb-1 grid grid-cols-5 gap-0.5" style={{ gridTemplateColumns: `repeat(${visibleWeekdays.length}, minmax(0,1fr))` }}>
        {visibleWeekdays.map((w) => (
          <div key={w} className="py-1 text-center text-[11px] font-medium text-muted">
            {w}
          </div>
        ))}
      </div>

      {/* 日期网格 */}
      <div className="space-y-0.5">
        {weeks.map((week, wi) => (
          <div
            key={wi}
            className="grid gap-0.5"
            style={{ gridTemplateColumns: `repeat(${visibleWeekdays.length}, minmax(0,1fr))` }}
          >
            {week.map((d) => {
              const inMonth = d.month() === cursor.month()
              const isToday = d.isSame(today, 'day')
              const isSelected = value && d.isSame(value, 'day')
              const disabled = disabledDate?.(d) ?? false

              return (
                <button
                  key={d.format('YYYY-MM-DD')}
                  disabled={disabled}
                  onClick={() => onChange?.(d)}
                  title={d.format('YYYY-MM-DD')}
                  data-date={d.format('YYYY-MM-DD')}
                  className={cn(
                    'flex h-8 flex-col items-center justify-center rounded text-[12px] transition-colors',
                    isSelected
                      ? 'bg-accent text-white'
                      : disabled
                        ? 'cursor-not-allowed text-muted/50'
                        : inMonth
                          ? 'text-foreground hover:bg-elevated'
                          : 'text-muted hover:bg-elevated',
                  )}
                >
                  <span className={cn(isToday && !isSelected && 'font-semibold text-accent')}>
                    {d.date()}
                  </span>
                  {dateRender && (
                    <span className="h-1 leading-none">{dateRender(d)}</span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
