/**
 * 分析总览页的 ECharts 配置构建器。
 *
 * 与旧版 ProfitCard / DistCard 的图表一一对应：
 *   1. 累计收益趋势  折线 + 渐变面积
 *   2. 每日/每月/每年收益  柱状图
 *   3. 资金流水分布  饼图
 *   4. 利润排名      柱状图（降序）
 *   5. 交易次数分布  环形图
 *   6. 持股时长排名  横向柱状图
 *
 * 说明：旧版用 rgb 硬编码色值，这里统一走 palette，以便跟随明暗主题。
 */
import type { EChartsOption } from 'echarts'
import type { ChartPalette } from '@/lib/colors'

/** 通用坐标轴样式 */
function axisCommon(p: ChartPalette) {
  return {
    axisLine: { lineStyle: { color: p.axis } },
    axisTick: { show: false },
    axisLabel: { color: p.text, fontSize: 11 },
    splitLine: { lineStyle: { color: p.splitLine } },
  }
}

function baseTooltip(p: ChartPalette) {
  return {
    backgroundColor: p.axis,
    borderColor: p.axis,
    textStyle: { color: '#fff', fontSize: 11 },
  }
}

/** 1. 累计收益趋势（折线 + 渐变面积） */
export function buildProfitTrendOption(days: string[], values: number[], p: ChartPalette): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    title: {
      text: '累计收益趋势',
      left: 'center',
      textStyle: { color: p.text, fontSize: 13, fontWeight: 'normal' },
    },
    tooltip: { trigger: 'axis', ...baseTooltip(p) },
    grid: { left: 64, right: 24, top: 44, bottom: 64 },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: days,
      ...axisCommon(p),
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      ...axisCommon(p),
      axisLine: { show: false },
    },
    dataZoom: [
      { type: 'inside', start: 90, end: 100 },
      {
        type: 'slider',
        start: 90,
        end: 100,
        bottom: 8,
        height: 18,
        backgroundColor: 'transparent',
        borderColor: p.axis,
        fillerColor: 'rgba(59,130,246,0.12)',
        handleStyle: { color: p.accent },
        textStyle: { color: p.text, fontSize: 10 },
      },
    ],
    series: [
      {
        name: '累计收益',
        type: 'line',
        symbol: 'none',
        sampling: 'lttb',
        itemStyle: { color: p.series[0] },
        lineStyle: { width: 1.6, color: p.series[0] },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(59,130,246,0.42)' },
              { offset: 1, color: 'rgba(59,130,246,0.02)' },
            ],
          },
        },
        data: values,
      },
    ],
  }
}

/** 2. 每日 / 每月 / 每年收益（柱状图） */
export function buildProfitBarOption(
  days: string[],
  values: number[],
  title: string,
  p: ChartPalette,
): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    title: {
      text: title,
      left: 10,
      top: 6,
      textStyle: { color: p.text, fontSize: 13, fontWeight: 'normal' },
    },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, ...baseTooltip(p) },
    grid: { left: 64, right: 24, top: 44, bottom: 64 },
    xAxis: {
      type: 'category',
      data: days,
      ...axisCommon(p),
      axisLabel: { color: p.text, fontSize: 10, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      ...axisCommon(p),
      axisLine: { show: false },
    },
    dataZoom: [
      { type: 'inside', start: 90, end: 100 },
      {
        type: 'slider',
        start: 90,
        end: 100,
        bottom: 8,
        height: 18,
        backgroundColor: 'transparent',
        borderColor: p.axis,
        fillerColor: 'rgba(59,130,246,0.12)',
        handleStyle: { color: p.accent },
        textStyle: { color: p.text, fontSize: 10 },
      },
    ],
    series: [
      {
        name: title,
        type: 'bar',
        large: false,
        data: values.map((v) => ({
          value: v,
          itemStyle: { color: v >= 0 ? p.up : p.down },
        })),
      },
    ],
  }
}

/** 3. 资金流水分布（饼图，图例在右侧） */
export function buildFlowPieOption(
  data: Array<{ name: string; value: number }>,
  p: ChartPalette,
): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    color: p.series,
    title: {
      text: '资金流水分布',
      subtext: '各股票资金流水',
      left: 'center',
      top: 0,
      textStyle: { color: p.text, fontSize: 13, fontWeight: 'normal' },
      subtextStyle: { color: p.text, fontSize: 11 },
    },
    tooltip: { trigger: 'item', formatter: '{b}<br/>{c} ({d}%)', ...baseTooltip(p) },
    legend: {
      type: 'scroll',
      orient: 'vertical',
      right: 8,
      top: 48,
      bottom: 24,
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: p.text, fontSize: 11 },
    },
    series: [
      {
        name: '资金流水',
        type: 'pie',
        radius: '55%',
        center: ['38%', '56%'],
        data,
        label: { color: p.text, fontSize: 10 },
        labelLine: { lineStyle: { color: p.axis } },
        emphasis: {
          itemStyle: { shadowBlur: 10, shadowOffsetX: 0, shadowColor: 'rgba(0,0,0,0.4)' },
        },
      },
    ],
  }
}

/** 4. 利润排名（柱状图，按利润降序） */
export function buildProfitRankOption(
  data: Array<{ name: string; profit: number }>,
  p: ChartPalette,
): EChartsOption {
  const sorted = [...data].sort((a, b) => b.profit - a.profit)
  return {
    animation: false,
    backgroundColor: 'transparent',
    title: {
      text: '利润排名',
      left: 'center',
      top: 0,
      textStyle: { color: p.text, fontSize: 13, fontWeight: 'normal' },
    },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, ...baseTooltip(p) },
    grid: { left: 64, right: 24, top: 44, bottom: 72 },
    xAxis: {
      type: 'category',
      data: sorted.map((d) => d.name),
      ...axisCommon(p),
      axisLabel: { color: p.text, fontSize: 10, interval: 0, rotate: 30 },
    },
    yAxis: {
      type: 'value',
      ...axisCommon(p),
      axisLine: { show: false },
    },
    series: [
      {
        name: '利润',
        type: 'bar',
        data: sorted.map((d) => ({
          value: d.profit,
          // 盈利用主色，亏损用绿色（避免整屏红色）
          itemStyle: { color: d.profit >= 0 ? p.series[0] : p.down },
        })),
      },
    ],
  }
}

/** 5. 交易次数分布（环形图，图例在顶部） */
export function buildTimesDonutOption(
  data: Array<{ name: string; value: number }>,
  p: ChartPalette,
): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    color: p.series,
    title: {
      text: '交易次数分布',
      left: 'center',
      top: 0,
      textStyle: { color: p.text, fontSize: 13, fontWeight: 'normal' },
    },
    tooltip: { trigger: 'item', formatter: '{b}<br/>{c} 次 ({d}%)', ...baseTooltip(p) },
    legend: {
      type: 'scroll',
      top: 28,
      left: 'center',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: p.text, fontSize: 11 },
    },
    series: [
      {
        name: '次数分布',
        type: 'pie',
        radius: ['40%', '70%'],
        center: ['50%', '60%'],
        avoidLabelOverlap: false,
        itemStyle: { borderRadius: 6, borderColor: 'transparent', borderWidth: 2 },
        label: { show: false, position: 'center' },
        emphasis: {
          label: { show: true, fontSize: 20, fontWeight: 'bold', color: p.text },
        },
        labelLine: { show: false },
        data,
      },
    ],
  }
}

/** 6. 持股时长排名（横向柱状图） */
export function buildHoldRankOption(
  data: Array<{ name: string; value: number }>,
  p: ChartPalette,
): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    title: {
      text: '持股时长排名',
      left: 'center',
      top: 0,
      textStyle: { color: p.text, fontSize: 13, fontWeight: 'normal' },
    },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, ...baseTooltip(p) },
    grid: { left: 76, right: 32, top: 44, bottom: 32, containLabel: true },
    xAxis: {
      type: 'value',
      ...axisCommon(p),
      axisLine: { show: false },
      boundaryGap: [0, 0.01],
    },
    yAxis: {
      type: 'category',
      data: data.map((d) => d.name),
      ...axisCommon(p),
      splitLine: { show: false },
      inverse: true,
    },
    series: [
      {
        name: '持股天数',
        type: 'bar',
        data: data.map((d) => d.value),
        itemStyle: { color: p.series[0], borderRadius: [0, 3, 3, 0] },
      },
    ],
  }
}
