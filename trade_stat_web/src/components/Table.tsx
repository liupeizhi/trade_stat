import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronDown, ChevronRight as ChevronRightIcon } from 'lucide-react'
import { cn } from '@/lib/cn'
import { NUM_CELL_CLASS } from '@/lib/format'

export interface Column<T> {
  /** 列唯一 key */
  key: string
  title: React.ReactNode
  /** 单元格渲染 */
  render: (row: T, index: number) => React.ReactNode
  /** 行 key，务必唯一 */
  rowKey: (row: T, index: number) => string
  /** 是否为数值列（右对齐 + 等宽数字） */
  numeric?: boolean
  /** 是否可排序 */
  sortable?: boolean
  /** 表头额外 class */
  headClassName?: string
  /** 列宽（固定列必须给，用于计算 sticky 偏移） */
  width?: number
  /** 固定列：'left' 左侧吸附 / 'right' 右侧吸附 */
  fixed?: 'left' | 'right'
}

export interface TableProps<T> {
  columns: Column<T>[]
  data: T[]
  loading?: boolean
  rowHeight?: number
  /** 排序状态（受控） */
  sortField?: string
  sortOrder?: 'ascend' | 'descend' | null
  onSortChange?: (field: string, order: 'ascend' | 'descend' | null) => void
  /** 分页（受控） */
  page?: number
  pageSize?: number
  total?: number
  onPageChange?: (page: number) => void
  onPageSizeChange?: (size: number) => void
  /** 每页条数可选项，默认 [10, 20, 50, 100] */
  pageSizeOptions?: number[]
  empty?: React.ReactNode
  /** 是否启用虚拟滚动（数据量大时开启） */
  virtualized?: boolean
  maxHeight?: number
  className?: string
  /** 表格最小宽度。不传则按各列 width 之和计算 */
  minWidth?: number
  /** 紧凑模式：单元格左右内边距 12px → 8px（列多时省出横向空间） */
  dense?: boolean
  /**
   * 可展开行 —— 对应旧版 antd expandedRowRender。
   * 在最左侧插入展开按钮列；展开内容占满整行。
   */
  expandable?: {
    expandedRowRender: (row: T) => React.ReactNode
    rowExpandable?: (row: T) => boolean
    /** 展开列宽，默认 44 */
    width?: number
    /** 展开图标点击时回调 */
    onExpand?: (expanded: boolean, row: T) => void
  }
}

/** 固定列背景（必须不透明，否则滚动时下方内容会透上来） */
const STICKY_BG = 'bg-surface group-hover:bg-elevated'
const STICKY_HEAD_BG = 'bg-elevated'

/**
 * 通用表格。
 *
 * - 固定列：`column.fixed = 'left' | 'right'`，横向滚动时吸附两侧
 * - 可展开行：`expandable.expandedRowRender`
 * - 虚拟滚动：数据量大时开启
 * - 排序 / 分页为受控组件
 */
export function Table<T>({
  columns,
  data,
  loading = false,
  rowHeight = 38,
  sortField,
  sortOrder,
  onSortChange,
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  empty,
  virtualized = false,
  maxHeight = 600,
  className,
  minWidth,
  dense = false,
  expandable,
}: TableProps<T>) {
  /** 单元格左右内边距：列多时用紧凑模式 */
  const cellPad = dense ? 'px-2' : 'px-3'
  const parentRef = useRef<HTMLDivElement>(null)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set())
  // 记录滚动容器宽度：展开行内容需要按可视宽度吸在左侧，不随横向滚动移动
  const [containerWidth, setContainerWidth] = useState(0)

  useEffect(() => {
    const el = parentRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    setContainerWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const rowVirtualizer = useVirtualizer({
    count: data.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
    enabled: virtualized,
  })

  const totalPages = page && pageSize ? Math.max(1, Math.ceil((total ?? 0) / pageSize)) : 1
  const expandWidth = expandable ? (expandable.width ?? 44) : 0

  // ===== 列布局 + 固定列偏移 =====
  const layout = useMemo(() => {
    // 第 0 列是展开列（若启用），其后才是业务列
    const slotCount = columns.length + (expandable ? 1 : 0)
    const leftOffsets: Array<number | undefined> = new Array(slotCount).fill(undefined)
    const rightOffsets: Array<number | undefined> = new Array(slotCount).fill(undefined)

    let acc = 0
    if (expandable) {
      leftOffsets[0] = 0
      acc += expandWidth
    }
    columns.forEach((c, i) => {
      const slot = expandable ? i + 1 : i
      if (c.fixed === 'left') {
        leftOffsets[slot] = acc
        acc += c.width ?? 120
      }
    })

    let racc = 0
    for (let i = columns.length - 1; i >= 0; i--) {
      const c = columns[i]
      if (c.fixed === 'right') {
        const slot = expandable ? i + 1 : i
        rightOffsets[slot] = racc
        racc += c.width ?? 120
      }
    }

    const sumWidth = columns.reduce((s, c) => s + (c.width ?? 120), 0) + expandWidth
    const hasFixed = columns.some((c) => c.fixed) || !!expandable

    let lastLeftIndex = -1
    leftOffsets.forEach((v, i) => {
      if (v !== undefined) lastLeftIndex = i
    })
    let firstRightIndex = -1
    rightOffsets.forEach((v, i) => {
      if (v !== undefined && firstRightIndex === -1) firstRightIndex = i
    })

    return {
      leftOffsets,
      rightOffsets,
      tableWidth: minWidth ?? (hasFixed ? Math.max(sumWidth, 800) : undefined),
      lastLeftIndex,
      firstRightIndex,
    }
  }, [columns, minWidth, expandable, expandWidth])

  /** 固定列 sticky 类名与样式 */
  const stickyProps = (slot: number, isHeader: boolean) => {
    const left = layout.leftOffsets[slot]
    const right = layout.rightOffsets[slot]
    if (left === undefined && right === undefined) {
      return { className: '', style: {} as React.CSSProperties }
    }
    const isLeft = left !== undefined
    return {
      className: cn(
        'sticky',
        isHeader ? STICKY_HEAD_BG : STICKY_BG,
        isHeader ? 'z-30' : 'z-20',
        slot === layout.lastLeftIndex && 'border-r border-border',
        slot === layout.firstRightIndex && 'border-l border-border',
      ),
      style: (isLeft ? { left } : { right }) as React.CSSProperties,
    }
  }

  const handleSort = (col: Column<T>) => {
    if (!col.sortable || !onSortChange) return
    if (sortField !== col.key) onSortChange(col.key, 'descend')
    else if (sortOrder === 'descend') onSortChange(col.key, 'ascend')
    else onSortChange(col.key, null)
  }

  const toggleExpand = (key: string, row: T) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      const willExpand = !next.has(key)
      if (willExpand) next.add(key)
      else next.delete(key)
      expandable?.onExpand?.(willExpand, row)
      return next
    })
  }

  const renderHead = () => (
    <thead className="sticky top-0 z-10 bg-elevated">
      <tr className="border-b border-border">
        {/* 展开列表头 */}
        {expandable && (
          <th
            style={{ width: expandWidth, minWidth: expandWidth, ...stickyProps(0, true).style }}
            className={cn('px-1 py-2', stickyProps(0, true).className)}
          />
        )}

        {columns.map((col, i) => {
          const slot = expandable ? i + 1 : i
          const sticky = stickyProps(slot, true)
          const active = sortField === col.key
          return (
            <th
              key={col.key}
              style={{ ...(col.width ? { width: col.width, minWidth: col.width } : {}), ...sticky.style }}
              className={cn(
                'whitespace-nowrap py-2 text-[12px] font-medium text-secondary',
                cellPad,
                col.numeric ? 'text-right' : 'text-left',
                col.sortable && 'cursor-pointer select-none hover:text-foreground',
                sticky.className,
                col.headClassName,
              )}
              onClick={() => handleSort(col)}
            >
              <span className={cn('inline-flex items-center gap-1', col.numeric && 'flex-row-reverse')}>
                {col.title}
                {col.sortable && (
                  <span className={cn('shrink-0', active ? 'text-accent' : 'text-muted')}>
                    {active && sortOrder === 'ascend' ? (
                      <ArrowUp size={11} />
                    ) : active && sortOrder === 'descend' ? (
                      <ArrowDown size={11} />
                    ) : (
                      <ArrowUp size={11} className="opacity-30" />
                    )}
                  </span>
                )}
              </span>
            </th>
          )
        })}
      </tr>
    </thead>
  )

  const renderRow = (row: T, rowIndex: number) => {
    const key = columns[0]?.rowKey(row, rowIndex) ?? String(rowIndex)
    const canExpand = expandable ? (expandable.rowExpandable?.(row) ?? true) : false
    const isExpanded = expandedKeys.has(key)

    return (
      <Fragment key={key}>
        <tr
          className="group border-b border-border/60 transition-colors last:border-0 hover:bg-elevated/60"
        >
          {expandable && (
            <td
              style={{ width: expandWidth, minWidth: expandWidth, ...stickyProps(0, false).style }}
              className={cn('px-1 py-2 text-center', stickyProps(0, false).className)}
            >
              {canExpand && (
                <button
                  onClick={() => toggleExpand(key, row)}
                  aria-label={isExpanded ? '收起' : '展开'}
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-muted transition-colors hover:bg-elevated hover:text-foreground"
                >
                  {isExpanded ? <ChevronDown size={14} /> : <ChevronRightIcon size={14} />}
                </button>
              )}
            </td>
          )}

          {columns.map((col, ci) => {
            const slot = expandable ? ci + 1 : ci
            const sticky = stickyProps(slot, false)
            return (
              <td
                key={col.key}
                style={{ ...(col.width ? { width: col.width, minWidth: col.width } : {}), ...sticky.style }}
                className={cn(
                  'whitespace-nowrap py-2 text-[13px]',
                  cellPad,
                  col.numeric && NUM_CELL_CLASS,
                  sticky.className,
                )}
              >
                {col.render(row, rowIndex)}
              </td>
            )
          })}
        </tr>

        {expandable && isExpanded && canExpand && (
          <tr className="bg-base/40">
            <td colSpan={columns.length + 1} className="p-0">
              {/* 吸在左侧并限制为可视宽度：横向滚动时明细不跟着移动 */}
              <div
                style={{
                  position: 'sticky',
                  left: 0,
                  width: containerWidth > 0 ? containerWidth : undefined,
                }}
                className="overflow-hidden"
              >
                {expandable.expandedRowRender(row)}
              </div>
            </td>
          </tr>
        )}
      </Fragment>
    )
  }

  const renderRows = () => {
    if (!data.length) {
      return (
        <tbody>
          <tr>
            <td colSpan={columns.length + (expandable ? 1 : 0)} className="px-3 py-10 text-center text-sm text-muted">
              {empty ?? '暂无数据'}
            </td>
          </tr>
        </tbody>
      )
    }

    if (!virtualized) {
      return <tbody>{data.map((row, i) => renderRow(row, i))}</tbody>
    }

    const items = rowVirtualizer.getVirtualItems()
    return (
      <tbody style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}>
        {items.map((item) => {
          const row = data[item.index]
          const key = columns[0]?.rowKey(row, item.index) ?? item.key
          return (
            <tr
              key={key}
              className="group border-b border-border/60 transition-colors hover:bg-elevated/60"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: item.size,
                transform: `translateY(${item.start}px)`,
              }}
            >
              {columns.map((col, ci) => {
                const slot = expandable ? ci + 1 : ci
                const sticky = stickyProps(slot, false)
                return (
                  <td
                    key={col.key}
                    style={{ ...(col.width ? { width: col.width, minWidth: col.width } : {}), ...sticky.style }}
                    className={cn(
                      'whitespace-nowrap py-2 text-[13px]',
                      cellPad,
                      col.numeric && NUM_CELL_CLASS,
                      sticky.className,
                    )}
                  >
                    {col.render(row, item.index)}
                  </td>
                )
              })}
            </tr>
          )
        })}
      </tbody>
    )
  }

  return (
    <div className={cn('flex flex-col', className)}>
      <div ref={parentRef} className="relative overflow-auto" style={virtualized ? { maxHeight } : undefined}>
        <table
          className="w-full border-collapse text-left"
          style={layout.tableWidth ? { minWidth: layout.tableWidth } : undefined}
        >
          {renderHead()}
          {renderRows()}
        </table>
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface/50">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          </div>
        )}
      </div>

      {page && pageSize && onPageChange && (
        <div className="flex items-center justify-between border-t border-border px-3 py-2 text-[12px] text-secondary">
          <div className="flex items-center gap-2">
            <span>共 {total ?? 0} 条</span>
            {onPageSizeChange && (
              <select
                value={pageSize}
                onChange={(e) => onPageSizeChange(Number(e.target.value))}
                className="rounded-input border border-border bg-elevated px-1.5 py-0.5 text-[12px] text-foreground outline-none focus:border-accent"
              >
                {pageSizeOptions.map((n) => (
                  <option key={n} value={n}>
                    {n} 条/页
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => onPageChange(Math.max(1, page - 1))}
              disabled={page <= 1}
              className="flex h-6 w-6 items-center justify-center rounded border border-border text-secondary transition-colors hover:bg-elevated disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronLeft size={13} />
            </button>
            <span className="px-1 tabular-nums">
              {page} / {totalPages}
            </span>
            <button
              onClick={() => onPageChange(Math.min(totalPages, page + 1))}
              disabled={page >= totalPages}
              className="flex h-6 w-6 items-center justify-center rounded border border-border text-secondary transition-colors hover:bg-elevated disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
