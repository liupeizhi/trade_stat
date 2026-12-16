import type { EChartsOption } from 'echarts'
import type { ChartPalette } from '@/lib/colors'
import type {
  AnalysisSentiment,
  FundamentalFinancial,
  PriceLevel,
  StockLevels,
} from '@/lib/api'

/** 近半年走势 + MA20/MA60 + 支撑压力虚线（页面与导出共用） */
export function buildPriceOption(
  levelsData: StockLevels | null | undefined,
  levels: Record<string, PriceLevel[]> | null | undefined,
  palette: ChartPalette,
): EChartsOption {
  const bars = levelsData?.bars ?? []
  if (bars.length < 2) {
    return {}
  }
  const sr = levels?.sr ?? levelsData?.levels?.sr ?? []
  const total = bars.length
  const from = Math.max(0, total - 120)
  const view = bars.slice(from)
  const dates = view.map((b) => (b.date ?? '').slice(5))
  const close = view.map((b) => b.close)
  const ma20 = levelsData?.ma?.ma20?.length === total
    ? (levelsData.ma.ma20 as Array<number | null>).slice(from)
    : null
  const ma60 = levelsData?.ma?.ma60?.length === total
    ? (levelsData.ma.ma60 as Array<number | null>).slice(from)
    : null
  const lastClose = close[close.length - 1]
  const res = sr
    .filter((l) => l.type === 'resistance' && (lastClose == null || l.price >= lastClose))
    .sort((a, b) => a.price - b.price)
    .slice(0, 2)
  const sup = sr
    .filter((l) => l.type === 'support' && (lastClose == null || l.price <= lastClose))
    .sort((a, b) => b.price - a.price)
    .slice(0, 2)
  const markLineData = [
    ...res.map((l) => ({
      yAxis: l.price,
      name: l.label,
      lineStyle: { color: palette.up, type: 'dashed' as const, width: 1 },
      label: { formatter: `${l.label} ${l.price.toFixed(2)}`, position: 'insideEndTop' as const, color: palette.up, fontSize: 9 },
    })),
    ...sup.map((l) => ({
      yAxis: l.price,
      name: l.label,
      lineStyle: { color: palette.down, type: 'dashed' as const, width: 1 },
      label: { formatter: `${l.label} ${l.price.toFixed(2)}`, position: 'insideEndBottom' as const, color: palette.down, fontSize: 9 },
    })),
  ]
  return {
    animation: false,
    backgroundColor: 'transparent',
    legend: {
      data: ['收盘', 'MA20', 'MA60'],
      top: 0,
      right: 4,
      itemWidth: 10,
      itemHeight: 6,
      textStyle: { color: palette.text, fontSize: 9.5 },
    },
    tooltip: {
      trigger: 'axis',
      backgroundColor: palette.axis,
      borderColor: palette.axis,
      textStyle: { color: '#fff', fontSize: 11 },
      axisPointer: { type: 'line' },
    },
    grid: { left: 46, right: 48, top: 22, bottom: 20 },
    xAxis: {
      type: 'category',
      data: dates,
      axisLine: { lineStyle: { color: palette.axis } },
      axisTick: { show: false },
      axisLabel: { color: palette.text, fontSize: 9, interval: Math.max(1, Math.floor(dates.length / 6)) },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: palette.text, fontSize: 9.5 },
      splitLine: { lineStyle: { color: palette.splitLine } },
    },
    series: [
      {
        name: '收盘',
        type: 'line',
        data: close,
        showSymbol: false,
        lineStyle: { width: 1.6, color: palette.accent },
        itemStyle: { color: palette.accent },
        areaStyle: { color: palette.accent, opacity: 0.06 },
        markLine: markLineData.length ? { symbol: 'none', silent: true, data: markLineData } : undefined,
      },
      ...(ma20
        ? [{
            name: 'MA20',
            type: 'line' as const,
            data: ma20,
            showSymbol: false,
            lineStyle: { width: 1.1, color: '#F79009' },
            itemStyle: { color: '#F79009' },
          }]
        : []),
      ...(ma60
        ? [{
            name: 'MA60',
            type: 'line' as const,
            data: ma60,
            showSymbol: false,
            lineStyle: { width: 1.1, color: '#8B5CF6' },
            itemStyle: { color: '#8B5CF6' },
          }]
        : []),
    ],
  }
}

/** 舆情多空环形图；center 传入时把多空比画进图里（导出用，Word/HTML 都能显示） */
export function buildSentimentOption(
  sentiment: AnalysisSentiment,
  palette: ChartPalette,
  center?: { ratio: number; label: string },
): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    ...(center
      ? {
          title: {
            text: `${center.ratio}%`,
            subtext: `多空比 · ${center.label}`,
            left: 'center',
            top: '34%',
            textStyle: { color: '#111827', fontSize: 21, fontWeight: 600 },
            subtextStyle: { color: '#6b7280', fontSize: 10.5 },
            itemGap: 4,
          },
        }
      : {}),
    tooltip: { trigger: 'item', formatter: '{b}: {c} 条 ({d}%)' },
    series: [
      {
        type: 'pie',
        radius: ['58%', '84%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: false,
        label: { show: false },
        labelLine: { show: false },
        data: [
          { name: '看多', value: sentiment.bullish, itemStyle: { color: palette.up } },
          { name: '中性', value: sentiment.neutral, itemStyle: { color: '#8E8E96' } },
          { name: '看空', value: sentiment.bearish, itemStyle: { color: palette.down } },
        ],
      },
    ],
  }
}

/** 最近 4 期财务趋势：营收/归母净利柱 + 净利同比线 */
export function buildFinancialOption(
  financials: FundamentalFinancial[] | null | undefined,
  palette: ChartPalette,
): EChartsOption {
  const rows = [...(financials ?? [])].slice(0, 4).reverse()
  const periods = rows.map((f) => f.period)
  const revenue = rows.map((f) => (f.revenue == null ? null : Number(f.revenue.toFixed(2))))
  const profit = rows.map((f) => (f.netProfit == null ? null : Number(f.netProfit.toFixed(2))))
  const yoy = rows.map((f) => (f.netProfitYoy == null ? null : Number(f.netProfitYoy.toFixed(2))))
  return {
    animation: false,
    backgroundColor: 'transparent',
    legend: {
      data: ['营收(亿)', '归母净利(亿)', '净利同比(%)'],
      top: 0,
      right: 4,
      itemWidth: 10,
      itemHeight: 6,
      textStyle: { color: palette.text, fontSize: 9.5 },
    },
    tooltip: {
      trigger: 'axis',
      backgroundColor: palette.axis,
      borderColor: palette.axis,
      textStyle: { color: '#fff', fontSize: 11 },
      axisPointer: { type: 'shadow' },
    },
    grid: { left: 44, right: 42, top: 24, bottom: 22 },
    xAxis: {
      type: 'category',
      data: periods,
      axisLine: { lineStyle: { color: palette.axis } },
      axisTick: { show: false },
      axisLabel: { color: palette.text, fontSize: 9.5 },
    },
    yAxis: [
      {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 9.5 },
        splitLine: { lineStyle: { color: palette.splitLine } },
      },
      {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 9.5, formatter: '{value}%' },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '营收(亿)',
        type: 'bar',
        data: revenue,
        barMaxWidth: 18,
        itemStyle: { color: palette.series[0], borderRadius: [3, 3, 0, 0] },
      },
      {
        name: '归母净利(亿)',
        type: 'bar',
        data: profit,
        barMaxWidth: 18,
        itemStyle: { color: palette.series[2], borderRadius: [3, 3, 0, 0] },
      },
      {
        name: '净利同比(%)',
        type: 'line',
        yAxisIndex: 1,
        data: yoy,
        showSymbol: true,
        symbolSize: 5,
        lineStyle: { width: 1.3, color: palette.down },
        itemStyle: { color: palette.down },
      },
    ],
  }
}
