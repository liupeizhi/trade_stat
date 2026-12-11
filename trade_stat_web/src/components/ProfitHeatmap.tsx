import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { fmtMoney } from '@/lib/format'

export interface HeatCell {
  name: string
  code?: string
  /** 当日盈亏（正=盈利 红 / 负=亏损 绿） */
  value: number
}

/**
 * 盈亏热力图：一排长短不一的矩形块，颜色越深 |盈亏| 越大。
 *
 * 用 CSS grid 而不是 ECharts——格子会随容器宽高自动重排/拉伸
 * （`auto-fill` + `auto-rows-fr`），最大化、拖拽宽度都不用重算。
 */
export function ProfitHeatmap({ items, className }: { items: HeatCell[]; className?: string }) {
  const sorted = [...items].sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  const max = Math.max(1, ...sorted.map((i) => Math.abs(i.value)))

  // 根据容器宽高算列数：让格子接近 1.4:1，既铺满空间又不会拉成一根长条
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    update()
    return () => ro.disconnect()
  }, [])

  const cols = useMemo(() => {
    const n = sorted.length
    if (n === 0) return 1
    if (!box.w || !box.h) return Math.min(4, n)
    const c = Math.round(Math.sqrt((box.w * n) / (1.4 * box.h)))
    return Math.max(1, Math.min(n, c))
  }, [sorted.length, box])

  return (
    <div
      ref={ref}
      className={cn('grid w-full gap-1.5', className)}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: 'minmax(64px, 1fr)' }}
    >
      {sorted.map((it) => {
        const up = it.value > 0
        const down = it.value < 0
        const heat = Math.min(1, Math.abs(it.value) / max)
        return (
          <div
            key={it.code ?? it.name}
            title={`${it.name}${it.code ? ` ${it.code}` : ''}　${it.value >= 0 ? '+' : ''}${it.value.toFixed(2)}`}
            className={cn(
              'flex flex-col justify-between overflow-hidden rounded-input border p-2 transition-[filter] hover:brightness-110',
              up
                ? 'border-bull/40 text-bull'
                : down
                  ? 'border-bear/40 text-bear'
                  : 'border-border text-muted',
            )}
            style={{
              backgroundColor: up
                ? `rgba(240,68,56,${(0.07 + heat * 0.22).toFixed(3)})`
                : down
                  ? `rgba(18,183,106,${(0.07 + heat * 0.22).toFixed(3)})`
                  : 'rgba(255,255,255,0.03)',
            }}
          >
            <span className="truncate text-[12px] font-medium text-foreground/90">{it.name}</span>
            <span className="num text-[13px] font-semibold">
              {it.value >= 0 ? '+' : ''}
              {fmtMoney(it.value)}
            </span>
          </div>
        )
      })}
    </div>
  )
}
