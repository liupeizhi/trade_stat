import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, X, Loader2 } from 'lucide-react'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { useCodeMap } from '@/lib/codeMap'

export interface StockSearchProps {
  value?: string
  onChange?: (code: string) => void
  placeholder?: string
  className?: string
  /**
   * 类型过滤，逗号分隔（如 "GP-A,GP-A-KCB" 只看股票）。
   * 不传则服务端返回所有类型（股票优先排序）。
   */
  types?: string
  /** 下拉条数上限 */
  limit?: number
  /**
   * 只允许这些代码（如卖出时只看当前持仓）。
   * 传入后：搜索结果会被过滤；输入框为空时也会直接列出这些标的。
   */
  allowedCodes?: string[]
}

/**
 * 标的搜索 —— 服务端分层匹配。
 *
 * 后端排序优先级：代码前缀 > 拼音首字母前缀 > 名称前缀 > 包含，
 * 所以输入 0022 会先出 0022xx，输入 payh 会先出 平安银行。
 *
 * 输入做 250ms 防抖，避免每次按键都请求。
 */
export function StockSearch({
  value,
  onChange,
  placeholder = '输入代码、名称或拼音首字母',
  className,
  types,
  limit = 20,
  allowedCodes,
}: StockSearchProps) {
  const [keyword, setKeyword] = useState('')
  const [open, setOpen] = useState(false)
  const [debounced, setDebounced] = useState('')
  const timerRef = useRef<number | undefined>(undefined)

  // 防抖：输入停止 250ms 后才发请求
  useEffect(() => {
    window.clearTimeout(timerRef.current)
    if (!keyword.trim()) {
      setDebounced('')
      return
    }
    timerRef.current = window.setTimeout(() => setDebounced(keyword.trim()), 250)
    return () => window.clearTimeout(timerRef.current)
  }, [keyword])

  const { data: results, isFetching } = useQuery({
    queryKey: QK.suggestStocks(debounced, limit, types),
    queryFn: () => api.suggestStocks(debounced, limit, types),
    enabled: debounced.length > 0,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })

  // 已选中项的名称：优先用搜索结果，其次回落到全局 codeMap。
  // 预填场景（如从持仓行点「买入」带入代码）没有搜索关键字、results 为空，
  // 只能靠 codeMap 才能把代码翻译成名称显示出来。
  const codeMap = useCodeMap()
  const selectedName = useMemo(() => {
    if (!value) return ''
    const fromResults = (results ?? []).find((s) => s.code === value)?.name
    return fromResults ?? codeMap[value]?.name ?? ''
  }, [results, value, codeMap])

  // 传入 allowedCodes 时只保留允许的标的；输入为空时直接展示这份清单
  const allowedSet = useMemo(
    () => (allowedCodes ? new Set(allowedCodes) : null),
    [allowedCodes],
  )
  const options = useMemo(() => {
    if (!allowedSet) return results ?? []
    if (!debounced) {
      return allowedCodes!.map((code) => ({
        code,
        name: codeMap[code]?.name ?? '',
        type: 'GP-A',
      }))
    }
    return (results ?? []).filter((r) => allowedSet.has(r.code))
  }, [allowedSet, allowedCodes, debounced, results, codeMap])

  const showDropdown = open && (debounced || allowedSet)

  const displayText = open
    ? keyword
    : value
      ? selectedName
        ? `${value} ${selectedName}`
        : value
      : keyword

  return (
    <div className={cn('relative', className)}>
      <div className="flex h-8 items-center gap-2 rounded-input border border-border bg-elevated px-2.5 transition-colors focus-within:border-accent">
        <Search size={13} className="shrink-0 text-muted" />
        <input
          type="search"
          name="stock-search"
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          value={displayText}
          onChange={(e) => {
            setKeyword(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted"
        />
        {isFetching && debounced && (
          <Loader2 size={12} className="shrink-0 animate-spin text-muted" />
        )}
        {(value || keyword) && !isFetching && (
          <button
            onClick={() => {
              setKeyword('')
              setDebounced('')
              onChange?.('')
            }}
            className="shrink-0 text-muted transition-colors hover:text-foreground"
            aria-label="清除"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {showDropdown && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-card border border-border bg-surface shadow-xl">
          <div className="max-h-72 overflow-y-auto py-1">
            {options.length === 0 ? (
              <div className="px-3 py-2 text-[12px] text-muted">
                {isFetching ? '搜索中…' : allowedSet ? '当前没有可卖持仓' : '无匹配标的'}
              </div>
            ) : (
              options.map((s) => (
                <button
                  key={`${s.code}|${s.type}|${s.name}`}
                  onMouseDown={() => {
                    onChange?.(s.code)
                    setKeyword('')
                    setDebounced('')
                    setOpen(false)
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-elevated',
                    value === s.code && 'bg-accent/10',
                  )}
                >
                  <span className="num w-14 shrink-0 text-secondary">{s.code}</span>
                  <span className="truncate">{s.name}</span>
                  {/* 非股票标的加类型标记，避免和股票混淆 */}
                  {s.type && s.type !== 'GP-A' && s.type !== 'GP-A-KCB' && (
                    <span className="ml-auto shrink-0 rounded border border-border px-1 text-[10px] text-muted">
                      {s.type}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
