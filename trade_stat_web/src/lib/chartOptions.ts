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

/** 金额展示：两位小数 + 千分位（累计收益趋势用） */
function money2(v: number): string {
  return v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 1. 累计收益趋势（折线 + 渐变面积） */
export function buildProfitTrendOption(days: string[], values: number[], p: ChartPalette): EChartsOption {
  // 固定 y 轴范围（0 必须落在范围内，x 轴才会画在 y=0 处）
  const rawMin = Math.min(0, ...values)
  const rawMax = Math.max(0, ...values)
  const pad = (rawMax - rawMin) * 0.08 || 1
  const yMin = Number((rawMin - pad).toFixed(2))
  const yMax = Number((rawMax + pad).toFixed(2))

  const GREEN = '18,183,106'
  const RED = '240,68,56'
  // 0 → 极值之间分 10 级，靠近 0 轴最浅、极值处最深
  const LEVELS = 10
  const ALPHAS = Array.from({ length: LEVELS }, (_, i) =>
    Number((0.06 + (0.54 * i) / (LEVELS - 1)).toFixed(3)),
  )

  /**
   * 生成「阶梯渐变」。
   *
   * 面积系列按「基准 0 → 数据极值」填充，渐变的坐标系是系列自身包围盒，
   * 所以 here 的 offset 0/1 正好对应 0 轴与极值，颜色分界必然落在 y=0。
   * topFirst=true 表示 offset0 是极值端（红：越往上越深）。
   */
  const steppedGradient = (rgb: string, topFirst: boolean) => {
    const al = topFirst ? [...ALPHAS].reverse() : ALPHAS
    const stops: Array<{ offset: number; color: string }> = []
    al.forEach((a, i) => {
      stops.push({ offset: i / al.length, color: `rgba(${rgb},${a})` })
      stops.push({ offset: (i + 1) / al.length, color: `rgba(${rgb},${a})` })
    })
    return { type: 'linear' as const, x: 0, y: 0, x2: 0, y2: 1, colorStops: stops }
  }

  const profitData = values.map((v) => (v > 0 ? v : 0))
  const lossData = values.map((v) => (v < 0 ? v : 0))
  const hasProfit = values.some((v) => v > 0)
  const hasLoss = values.some((v) => v < 0)

  return {
    animation: false,
    backgroundColor: 'transparent',
    title: {
      show: false,
    },
    tooltip: {
      trigger: 'axis',
      formatter: (params: unknown) => {
        const arr = params as Array<{ axisValue: string; dataIndex: number }>
        if (!arr || !arr.length) return ''
        const v = values[arr[0].dataIndex] ?? 0
        return `${arr[0].axisValue}<br/>盈亏水位 ${money2(v)}`
      },
      ...baseTooltip(p),
    },
    grid: { left: 96, right: 24, top: 44, bottom: 64 },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: days,
      ...axisCommon(p),
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      min: yMin,
      max: yMax,
      ...axisCommon(p),
      axisLine: { show: false },
      // 坐标轴刻度统一保留两位小数
      axisLabel: { color: p.text, fontSize: 11, formatter: money2 },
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
      // 亏损面积：0 → 最小值，绿色，越往下越深
      ...(hasLoss
        ? [
            {
              name: '亏损面积',
              type: 'line' as const,
              symbol: 'none',
              sampling: 'lttb' as const,
              silent: true,
              tooltip: { show: false },
              lineStyle: { opacity: 0 },
              areaStyle: { origin: 0, color: steppedGradient(GREEN, false) },
              data: lossData,
            },
          ]
        : []),
      // 盈利面积：0 → 最大值，红色，越往上越深
      ...(hasProfit
        ? [
            {
              name: '盈利面积',
              type: 'line' as const,
              symbol: 'none',
              sampling: 'lttb' as const,
              silent: true,
              tooltip: { show: false },
              lineStyle: { opacity: 0 },
              areaStyle: { origin: 0, color: steppedGradient(RED, true) },
              data: profitData,
            },
          ]
        : []),
      // 曲线本体
      {
        id: 'trend',
        name: '累计收益',
        type: 'line',
        symbol: 'none',
        sampling: 'lttb',
        itemStyle: { color: p.accent },
        lineStyle: { width: 1.6, color: p.accent },
        data: values,
      },
    ],
  }
}

/**
 * 盈亏时间轴：把盈利/亏损最大的日子按时间排成一条轴。
 *
 * 横轴是「事件序列」而不是真实时间间隔（近似表示），
 * 柱子高度按盈亏绝对值成比例，盈利向上红色、亏损向下绿色。
 */
export function buildProfitTimelineOption(
  items: Array<{ label: string; value: number }>,
  p: ChartPalette,
): EChartsOption {
  const sorted = [...items].sort((a, b) => a.label.localeCompare(b.label))
  const labels = sorted.map((i) => i.label)
  const data = sorted.map((i) => ({
    value: i.value,
    itemStyle: {
      color: i.value >= 0 ? p.up : p.down,
      borderRadius: (i.value >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3]) as number[],
    },
    label: {
      show: true,
      position: (i.value >= 0 ? 'top' : 'bottom') as 'top' | 'bottom',
      color: i.value >= 0 ? p.up : p.down,
      fontSize: 9,
      formatter: compactMoney(i.value),
    },
  }))

  return {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: unknown) => {
        const arr = params as Array<{ axisValue: string; dataIndex: number }>
        if (!arr || !arr.length) return ''
        const i = arr[0].dataIndex
        const v = sorted[i]?.value ?? 0
        return `${arr[0].axisValue}<br/>${v >= 0 ? '盈利' : '亏损'} ${compactMoney(v)}`
      },
      ...baseTooltip(p),
    },
    grid: { left: 76, right: 24, top: 34, bottom: 78 },
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { onZero: true, lineStyle: { color: p.axis } },
      axisTick: { show: false },
      axisLabel: { color: p.text, fontSize: 10, interval: 0, rotate: 40 },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: p.text, fontSize: 10, formatter: compactMoney },
      splitLine: { lineStyle: { color: p.splitLine } },
    },
    series: [
      {
        type: 'bar',
        barWidth: 9,
        data,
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

/** 数值保留两位小数（饼图 tooltip 用） */
function round2(v: number): number {
  return Math.round(v * 100) / 100
}

/** 饼图通用图例（右侧竖排、可滚动） */
function pieLegend(p: ChartPalette) {
  return {
    type: 'scroll' as const,
    orient: 'vertical' as const,
    right: 4,
    top: 40,
    bottom: 16,
    itemWidth: 9,
    itemHeight: 9,
    textStyle: { color: p.text, fontSize: 10 },
  }
}

/**
 * 持仓比例分布饼图（按市值）。
 *
 * 历史持仓页用「当日持仓比例分布」，当前持仓页用「当前仓位占比」。
 */
export interface HoldPieOptions {
  title?: string
  subtext?: string
  /** 宽面板（最大化/拖宽）：饼图居中并放大 */
  wide?: boolean
}

export function buildHoldPieOption(
  data: Array<{ name: string; value: number }>,
  p: ChartPalette,
  opts: HoldPieOptions = {},
): EChartsOption {
  const { title = '当日持仓比例分布', subtext = '按持仓市值', wide = false } = opts
  const list = data
    .filter((d) => d.value > 0)
    .sort((a, b) => b.value - a.value)
    .map((d) => ({ name: d.name, value: round2(d.value) }))

  return {
    animation: false,
    backgroundColor: 'transparent',
    color: p.series,
    title: {
      text: title,
      subtext,
      left: 'center',
      top: 0,
      textStyle: { color: p.text, fontSize: 12, fontWeight: 'normal' },
      subtextStyle: { color: p.text, fontSize: 10 },
    },
    tooltip: {
      trigger: 'item',
      formatter: (params: unknown) => {
        const q = params as { name: string; value: number; percent: number }
        return `${q.name}<br/>¥${q.value.toFixed(2)}（${q.percent}%）`
      },
      ...baseTooltip(p),
    },
    legend: pieLegend(p),
    series: [
      {
        name: '持仓市值',
        type: 'pie',
        // 窄面板右侧要留图例，饼靠左；宽面板放大并居中
        radius: wide ? '82%' : '66%',
        center: wide ? ['50%', '52%'] : ['34%', '55%'],
        data: list,
        itemStyle: { borderColor: 'rgba(0,0,0,0.35)', borderWidth: 1 },
        // 平时不画引线和标签（饼图本来就小，标签会糊成一团），
        // 只有光标悬停到某个扇区时才显示该扇区的名称+占比
        label: { show: false },
        labelLine: { show: false },
        emphasis: {
          itemStyle: { shadowBlur: 10, shadowOffsetX: 0, shadowColor: 'rgba(0,0,0,0.4)' },
          label: { show: true, color: p.text, fontSize: 11, formatter: '{b}\n{d}%' },
          labelLine: { show: true, length: 8, length2: 8, lineStyle: { color: p.axis } },
        },
      },
    ],
  }
}

/**
 * 盈亏比例分布饼图。
 *
 * 饼图不能画负值，所以扇区大小取|盈亏|，颜色区分盈利（红）/亏损（绿），
 * tooltip 里显示带符号的真实金额。
 */
export interface TreemapItem {
  name: string
  /** 决定方块面积的值（取绝对值） */
  value: number
  /** 带符号的金额，用于颜色与 tooltip（不传则用 value） */
  signed?: number
  /** 业务主键（如股票代码），点击时回传给调用方 */
  code?: string
}

export interface TreemapOptions {
  title?: string
  subtext?: string
  /** sign=红盈绿亏（盈亏图）；series=按调色板（持仓占比） */
  colorBy?: 'sign' | 'series'
}

const fmtAmount = (v: number) => {
  const abs = Math.abs(v)
  const sign = v >= 0 ? '+' : '-'
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(2)}万`
  return `${sign}${abs.toFixed(0)}`
}

/**
 * 盈亏热力图（treemap）：面积 ∝ |value|，正方形/长方形自动铺满容器。
 *
 * 盈亏图用红（盈利）/绿（亏损）；持仓占比图用调色板区分个股。
 * 用 ECharts treemap 而不是 CSS grid，是为了让面积严格按数值比例分配，
 * 同时随容器宽高自动重排。
 */
export function buildTreemapOption(
  data: TreemapItem[],
  p: ChartPalette,
  opts: TreemapOptions = {},
): EChartsOption {
  const { title, subtext, colorBy = 'sign' } = opts
  const list = data
    .filter((d) => Math.abs(d.value) > 0.005)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  const total = list.reduce((s, d) => s + Math.abs(d.value), 0) || 1

  return {
    animation: false,
    backgroundColor: 'transparent',
    title: title
      ? {
          text: title,
          subtext,
          left: 'center',
          top: 0,
          textStyle: { color: p.text, fontSize: 12, fontWeight: 'normal' },
          subtextStyle: { color: p.text, fontSize: 10 },
        }
      : undefined,
    tooltip: {
      trigger: 'item',
      formatter: (params: unknown) => {
        const q = params as { name?: string; data?: { signed?: number; value?: number } }
        const signed = q.data?.signed ?? q.data?.value ?? 0
        const pct = ((Math.abs(q.data?.value ?? 0) / total) * 100).toFixed(1)
        return `${q.name ?? ''}<br/>${signed >= 0 ? '+' : ''}${signed.toFixed(2)}（${pct}%）`
      },
      ...baseTooltip(p),
    },
    series: [
      {
        type: 'treemap',
        top: title ? 38 : 2,
        left: 2,
        right: 2,
        bottom: 2,
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false },
        itemStyle: { borderColor: 'rgba(0,0,0,0.45)', borderWidth: 1, gapWidth: 2 },
        label: {
          show: true,
          color: '#fff',
          fontSize: 11,
          lineHeight: 15,
          textShadowColor: 'rgba(0,0,0,0.6)',
          textShadowBlur: 3,
        },
        upperLabel: { show: false },
        data: list.map((d, i) => {
          const signed = d.signed ?? d.value
          const up = signed >= 0
          return {
            name: d.name,
            value: Math.abs(d.value),
            signed,
            code: d.code,
            itemStyle: {
              color: colorBy === 'sign' ? (up ? p.up : p.down) : p.series[i % p.series.length],
            },
            label: { formatter: `${d.name}\n${fmtAmount(signed)}` },
          }
        }),
      },
    ],
  }
}

export interface ProfitPieOptions {
  title?: string
  subtext?: string
  /**
   * 宽面板（最大化 / 拖得很宽）：饼图居中显示。
   * 窄面板图例在右侧，饼图要偏左让位，否则会压到图例上。
   */
  wide?: boolean
}

export function buildProfitPieOption(
  data: Array<{ name: string; value: number }>,
  p: ChartPalette,
  opts: ProfitPieOptions = {},
): EChartsOption {
  const {
    title = '当日盈亏比例分布',
    subtext = '扇区按|盈亏|，红=盈利 绿=亏损',
    wide = false,
  } = opts
  // 同色系深浅区分个股：盈利统一用红色系、亏损统一用绿色系，
  // 再按大小依次降低不透明度，避免"全红一片"看不出是几只股票
  const INDEX_OPACITY = [1, 0.78, 0.6, 0.46, 0.36, 0.28]
  let upIdx = 0
  let downIdx = 0
  const list = data
    .filter((d) => Math.abs(d.value) > 0.005)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .map((d) => {
      const isUp = d.value >= 0
      const idx = isUp ? upIdx++ : downIdx++
      return {
        name: d.name,
        value: round2(Math.abs(d.value)),
        signed: round2(d.value),
        itemStyle: {
          color: isUp ? p.up : p.down,
          opacity: INDEX_OPACITY[Math.min(idx, INDEX_OPACITY.length - 1)],
          borderColor: 'transparent',
          borderWidth: 2,
        },
      }
    })

  return {
    animation: false,
    backgroundColor: 'transparent',
    title: {
      text: title,
      subtext,
      left: 'center',
      top: 0,
      textStyle: { color: p.text, fontSize: 12, fontWeight: 'normal' },
      subtextStyle: { color: p.text, fontSize: 10 },
    },
    tooltip: {
      trigger: 'item',
      formatter: (params: unknown) => {
        const q = params as {
          name: string
          value: number
          percent: number
          data?: { signed?: number }
        }
        const signed = q.data?.signed ?? q.value
        return `${q.name}<br/>${signed >= 0 ? '+' : ''}${signed.toFixed(2)} 元（${q.percent}%）`
      },
      ...baseTooltip(p),
    },
    legend: {
      ...pieLegend(p),
      // 图例颜色必须跟扇区一致（ECharts 默认按调色板取色，会把亏损股显示成红色），
      // 顺便把带符号金额标在图例上，一眼能看出每只股票盈/亏多少
      data: list.map((d) => ({ name: d.name, itemStyle: { color: d.itemStyle.color } })),
      formatter: (name: string) => {
        const item = list.find((d) => d.name === name)
        const v = item?.signed ?? 0
        const abs = Math.abs(v)
        const amount = abs >= 10000 ? `${(abs / 10000).toFixed(2)}万` : abs.toFixed(0)
        return `${name} ${v >= 0 ? '+' : '-'}${amount}`
      },
    },
    series: [
      {
        name: '当日盈亏',
        type: 'pie',
        // 宽面板把饼放到接近满高，避免四周大片空白；
        // 窄面板右侧有图例，半径不能太大，否则会压到图例
        radius: wide ? '82%' : '62%',
        center: wide ? ['50%', '52%'] : ['30%', '52%'],
        data: list,
        itemStyle: { borderColor: 'rgba(0,0,0,0.35)', borderWidth: 1 },
        // 平时不画引线和标签（饼图本来就小，标签会糊成一团），
        // 只有光标悬停到某个扇区时才显示该扇区的名称+占比
        label: { show: false },
        labelLine: { show: false },
        emphasis: {
          itemStyle: { shadowBlur: 10, shadowOffsetX: 0, shadowColor: 'rgba(0,0,0,0.4)' },
          label: { show: true, color: p.text, fontSize: 11, formatter: '{b}\n{d}%' },
          labelLine: { show: true, length: 8, length2: 8, lineStyle: { color: p.axis } },
        },
      },
    ],
  }
}


/** 坐标轴用的紧凑金额：1.2万 / 3,500 */
function compactMoney(v: number): string {
  const abs = Math.abs(v)
  if (abs >= 1e8) return (v / 1e8).toFixed(2) + '亿'
  if (abs >= 1e4) return (v / 1e4).toFixed(1) + '万'
  return String(Math.round(v))
}

/** 完整的 A 股交易时段（09:30-11:30 / 13:00-15:00，共 242 个分钟点） */
export const SESSION_TIMES: string[] = (() => {
  const out: string[] = []
  const fill = (fromH: number, fromM: number, toH: number, toM: number) => {
    for (let t = fromH * 60 + fromM, end = toH * 60 + toM; t <= end; t++) {
      const hh = String(Math.floor(t / 60)).padStart(2, '0')
      const mm = String(t % 60).padStart(2, '0')
      out.push(`${hh}:${mm}`)
    }
  }
  fill(9, 30, 11, 30)
  fill(13, 0, 15, 0)
  return out
})()

/** X 轴固定显示的刻度（整点/半点） */
export const SESSION_LABELS = new Set(['09:30', '10:30', '11:30', '13:30', '14:30', '15:00'])

/**
 * 基线填充数据：把一条曲线按基准值拆成「上方」和「下方」两条填充用曲线。
 * - 上方：max(v, base)，下方：min(v, base)（落在另一侧时贴着基线，面积为 0）
 * - 相邻有效点之间的缺失分钟（如 5 分钟粒度/午休）线性插值补齐，避免 fill 变成一根根竖条
 */
export function buildBaselineFill(
  data: Array<number | null>,
  base: number,
): { above: Array<number | null>; below: Array<number | null> } {
  const above: Array<number | null> = data.map((v) => (v == null ? null : Math.max(v, base)))
  const below: Array<number | null> = data.map((v) => (v == null ? null : Math.min(v, base)))
  let prevIdx = -1
  for (let i = 0; i < data.length; i++) {
    const cur = data[i]
    if (cur == null) continue
    if (prevIdx >= 0 && i - prevIdx > 1) {
      const pv = data[prevIdx] as number
      const span = i - prevIdx
      for (let k = prevIdx + 1; k < i; k++) {
        const v = pv + (cur - pv) * ((k - prevIdx) / span)
        above[k] = Math.max(v, base)
        below[k] = Math.min(v, base)
      }
    }
    prevIdx = i
  }
  return { above, below }
}

/**
 * 当前持仓：当日盈亏分时曲线。
 *
 * X 轴固定为完整交易时段（09:30-11:30 / 13:00-15:00）——
 * 开盘初期不会因为只有几个点就把坐标轴拉伸成 09:30-09:33，
 * 曲线只在「当前时间」之前有值，其余为 null 不绘制。
 */
export function buildIntradayProfitOption(
  times: string[],
  values: number[],
  p: ChartPalette,
): EChartsOption {
  const latest = values.length ? values[values.length - 1] : 0
  const color = latest >= 0 ? p.up : p.down

  // 把「时间 → 盈亏」映射到固定时间轴上，缺失的位置留 null
  const byTime = new Map<string, number>()
  times.forEach((t, i) => byTime.set(t, values[i] ?? 0))
  const data: Array<number | null> = SESSION_TIMES.map((t) => (byTime.has(t) ? byTime.get(t)! : null))

  // 已经出现过的最高 / 最低点（跳过 null，即开盘前和「现在之后」的位置）
  let maxIdx = -1
  let minIdx = -1
  let maxV = Number.NEGATIVE_INFINITY
  let minV = Number.POSITIVE_INFINITY
  data.forEach((v, i) => {
    if (v == null) return
    if (v > maxV) {
      maxV = v
      maxIdx = i
    }
    if (v < minV) {
      minV = v
      minIdx = i
    }
  })

  const signedCompact = (v: number) => `${v >= 0 ? '+' : '-'}${compactMoney(Math.abs(v))}`

  type MarkPointItem = {
    name: string
    coord: [number, number]
    value: number
    itemStyle: { color: string }
    label: {
      show: boolean
      position: 'top' | 'bottom' | 'left' | 'right'
      distance: number
      color: string
      fontSize: number
      formatter: string
    }
  }
  // 标签朝内放：贴近左右边界时改成左右方向，避免被坐标轴裁掉
  const labelPos = (idx: number, want: 'top' | 'bottom'): 'top' | 'bottom' | 'left' | 'right' => {
    if (idx <= 3) return 'right'
    if (idx >= SESSION_TIMES.length - 4) return 'left'
    return want
  }

  const markPoints: MarkPointItem[] = []
  if (maxIdx >= 0) {
    markPoints.push({
      name: '最高',
      coord: [maxIdx, maxV],
      value: maxV,
      itemStyle: { color: p.up },
      label: {
        show: true,
        position: labelPos(maxIdx, 'top'),
        distance: 6,
        color: p.up,
        fontSize: 10,
        formatter: `最高 ${SESSION_TIMES[maxIdx]} ${signedCompact(maxV)}`,
      },
    })
  }
  if (minIdx >= 0 && minIdx !== maxIdx) {
    markPoints.push({
      name: '最低',
      coord: [minIdx, minV],
      value: minV,
      itemStyle: { color: p.down },
      label: {
        show: true,
        position: labelPos(minIdx, 'bottom'),
        distance: 6,
        color: p.down,
        fontSize: 10,
        formatter: `最低 ${SESSION_TIMES[minIdx]} ${signedCompact(minV)}`,
      },
    })
  }

  // 零轴上方 → 红色填充，下方 → 绿色填充（面积基线为 0，与分时图昨收基线同一套逻辑）
  const { above: aboveFill, below: belowFill } = buildBaselineFill(data, 0)

  // 纵轴与分时/五日图统一：按可见最高/最低（含 0 轴）自适应，上下各留 8% 边距
  const validVals = data.filter((v): v is number => v != null)
  const top = Math.max(0, ...(validVals.length ? validVals : [0]))
  const bottom = Math.min(0, ...(validVals.length ? validVals : [0]))
  const valueSpan = top - bottom
  const valuePad = valueSpan > 0 ? valueSpan * 0.08 : Math.max(Math.abs(top) * 0.003, 1)
  const yMin = bottom - valuePad
  const yMax = top + valuePad

  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 70, right: 20, top: 16, bottom: 36 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: p.axis } },
      formatter: (params: unknown) => {
        const arr = params as Array<{ axisValue: string; value: number }>
        if (!arr || !arr.length) return ''
        const it = arr[0]
        const v = it.value ?? 0
        return `${it.axisValue}<br/>当日盈亏 ${v >= 0 ? '+' : ''}${v.toFixed(2)}`
      },
      ...baseTooltip(p),
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: SESSION_TIMES,
      ...axisCommon(p),
      splitLine: { show: false },
      // 固定只标 09:30 / 10:30 / 11:30 / 13:30 / 14:30 / 15:00
      axisLabel: {
        color: p.text,
        fontSize: 10,
        interval: (_index: number, value: string) => SESSION_LABELS.has(value),
      },
    },
    yAxis: {
      type: 'value',
      min: Number(yMin.toFixed(2)),
      max: Number(yMax.toFixed(2)),
      ...axisCommon(p),
      axisLine: { show: false },
      axisLabel: { color: p.text, fontSize: 10, formatter: compactMoney },
    },
    series: [
      {
        name: '当日盈亏',
        type: 'line',
        data,
        showSymbol: false,
        smooth: false,
        z: 5,
        // 东财分钟线的午休是 11:30 → 13:01，中间缺 13:00，
        // 不连接会留下一条竖缝；这里跨过 null 连起来，曲线保持连续
        connectNulls: true,
        lineStyle: { color, width: 1.6 },
        itemStyle: { color },
        markPoint: {
          silent: true,
          symbol: 'circle',
          symbolSize: 7,
          data: markPoints,
        },
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { color: p.axis, type: 'dashed', width: 1 },
          data: [{ yAxis: 0 }],
        },
      },
      {
        name: '零轴上方',
        type: 'line',
        data: aboveFill,
        showSymbol: false,
        connectNulls: false,
        silent: true,
        z: 2,
        tooltip: { show: false },
        lineStyle: { width: 0, opacity: 0 },
        areaStyle: { origin: 0, color: 'rgba(240,68,56,0.24)' },
      },
      {
        name: '零轴下方',
        type: 'line',
        data: belowFill,
        showSymbol: false,
        connectNulls: false,
        silent: true,
        z: 1,
        tooltip: { show: false },
        lineStyle: { width: 0, opacity: 0 },
        areaStyle: { origin: 0, color: 'rgba(18,183,106,0.24)' },
      },
    ],
  }
}
