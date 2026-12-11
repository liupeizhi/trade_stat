import { useMemo } from 'react'
import { EChart } from '@/components/EChart'
import { useChartTheme } from '@/lib/colors'
import { buildTreemapOption, type TreemapItem, type TreemapOptions } from '@/lib/chartOptions'

export interface TreemapChartProps {
  items: TreemapItem[]
  height?: number | string
  title?: string
  subtext?: string
  colorBy?: TreemapOptions['colorBy']
  className?: string
}

/** 盈亏热力图容器：面积按 |value| 分配，随容器宽高自动重排 */
export function TreemapChart({
  items,
  height = 260,
  title,
  subtext,
  colorBy = 'sign',
  className,
}: TreemapChartProps) {
  const palette = useChartTheme()
  const option = useMemo(
    () => buildTreemapOption(items, palette, { title, subtext, colorBy }),
    [items, palette, title, subtext, colorBy],
  )
  return <EChart option={option} height={height} className={className} />
}
