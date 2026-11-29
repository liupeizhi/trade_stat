/**
 * 图表调色板
 *
 * ECharts 画布不吃 CSS 变量（canvas 上下文无法读取 hsl(var(--x))），
 * 所以图表必须使用独立的 JS 调色板，并在主题切换时重新取色。
 */
import { useTheme } from '@/lib/theme'

export interface ChartPalette {
  axis: string
  splitLine: string
  text: string
  up: string
  down: string
  accent: string
  series: string[]
}

const DARK: ChartPalette = {
  axis: '#353539',
  splitLine: 'rgba(53,53,57,0.55)',
  text: '#8E8E96',
  up: '#F04438',
  down: '#12B76A',
  accent: '#3B82F6',
  series: ['#3B82F6', '#8B5CF6', '#F79009', '#12B76A', '#F04438', '#06B6D4', '#EC4899'],
}

const LIGHT: ChartPalette = {
  axis: '#E4E4E7',
  splitLine: 'rgba(228,228,231,0.8)',
  text: '#A1A1AA',
  up: '#F04438',
  down: '#12B76A',
  accent: '#3B82F6',
  series: ['#3B82F6', '#8B5CF6', '#F79009', '#12B76A', '#F04438', '#06B6D4', '#EC4899'],
}

/** 取当前主题下的图表调色板 */
export function useChartTheme(): ChartPalette {
  const theme = useTheme()
  return theme === 'dark' ? DARK : LIGHT
}

export const chartPalette = { DARK, LIGHT }
