import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { chartPalette, type ChartPalette } from '@/lib/colors'
import { buildFinancialOption, buildPriceOption, buildSentimentOption } from '@/lib/reportChartOptions'
import { createZip, type ZipEntry } from '@/lib/docxWriter'
import type {
  AnalysisIndustryChain,
  AnalysisRisk,
  AnalysisSentiment,
  StockFundamentals,
  StockLevels,
} from '@/lib/api'

export interface ReportExportPayload {
  title: string
  code: string
  close?: number | null
  summary?: string | null
  createdTime?: string | null
  content: string
  levels?: Record<string, import('@/lib/api').PriceLevel[]> | null
  risk?: AnalysisRisk | null
  sentiment?: AnalysisSentiment | null
  industryChain?: AnalysisIndustryChain | null
  /** 页面图表用的行情/财务数据（导出时一并渲染图表） */
  levelsData?: StockLevels | null
  fundamentals?: StockFundamentals | null
}

const EXPORT_PALETTE: ChartPalette = {
  ...chartPalette.LIGHT,
  axis: '#d1d5db',
  splitLine: '#e5e7eb',
  text: '#6b7280',
  accent: '#2563eb',
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function inlineMd(text: string): string {
  let t = escapeHtml(text)
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>')
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/([+-]\d+(?:\.\d+)?%)/g, (m) => `<span class="${m.startsWith('+') ? 'up' : 'down'}">${m}</span>`)
  t = t.replace(/(涨停|跌停)/g, (m) => `<span class="${m === '涨停' ? 'tag-up' : 'tag-down'}">${m}</span>`)
  return t
}

/** 轻量 Markdown → HTML（覆盖 AI 报告用到的标题/段落/列表/表格/引用/分隔线/加粗/行内代码） */
export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()
    if (!line) {
      i++
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      out.push('<hr/>')
      i++
      continue
    }
    const h = line.match(/^(#{1,4})\s+(.+)$/)
    if (h) {
      const level = Math.min(h[1].length, 4)
      out.push(`<h${level}>${inlineMd(h[2])}</h${level}>`)
      i++
      continue
    }
    if (line.startsWith('>')) {
      const arr: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        arr.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      out.push(`<blockquote>${inlineMd(arr.join(' '))}</blockquote>`)
      continue
    }
    if (line.startsWith('|')) {
      const tbl: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tbl.push(lines[i].trim())
        i++
      }
      const isTable = tbl.length >= 2 && tbl[1].split('|').every((c) => /^[\s-:]*$/.test(c))
      if (isTable) {
        const parseRow = (r: string) =>
          r.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
        const header = parseRow(tbl[0])
        const body = tbl.slice(2).map(parseRow)
        out.push(
          `<table><thead><tr>${header.map((c) => `<th>${inlineMd(c)}</th>`).join('')}</tr></thead><tbody>${body
            .map((row) => `<tr>${row.map((c) => `<td>${inlineMd(c)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table>`,
        )
        continue
      }
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''))
        i++
      }
      out.push(`<ul>${items.map((x) => `<li>${inlineMd(x)}</li>`).join('')}</ul>`)
      continue
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
        i++
      }
      out.push(`<ol>${items.map((x) => `<li>${inlineMd(x)}</li>`).join('')}</ol>`)
      continue
    }
    const para: string[] = []
    while (i < lines.length) {
      const t = lines[i].trim()
      if (
        !t ||
        /^(#{1,4}\s|\||>\s?|[-*]\s+|\d+\.\s+)/.test(t) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(t)
      ) {
        break
      }
      para.push(t)
      i++
    }
    if (para.length) {
      out.push(`<p>${para.map((x) => inlineMd(x)).join('<br/>')}</p>`)
    }
  }
  return out.join('\n')
}

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function toneClass(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v === 0) return ''
  return v > 0 ? 'up' : 'down'
}

function fmtTime(v?: string | null): string {
  if (!v) return ''
  return v.replace('T', ' ').slice(0, 19)
}

/** 页面顶部「排雷数据」摘要条（与弹窗页一致） */
function riskStripHtml(risk?: AnalysisRisk | null): string {
  if (!risk || !(risk.windowDays ?? 0)) return ''
  const cap = risk.totalMv == null ? '—' : `${Number(risk.totalMv).toFixed(1)} 亿`
  const parts = [
    `半年 ±5% 波动 <b>${risk.bigMoveDays ?? 0}</b> 次（涨 <span class="up">${risk.bigUpDays ?? 0}</span> / 跌 <span class="down">${risk.bigDownDays ?? 0}</span>）`,
    `半年涨跌 <span class="${toneClass(risk.halfYearChangePct)}">${fmtPct(risk.halfYearChangePct)}</span> · 最大回撤 <span class="down">${fmtPct(risk.maxDrawdownPct)}</span> · 平均振幅 <b>${risk.avgAmplitude == null ? '—' : `${Number(risk.avgAmplitude).toFixed(2)}%`}</b>`,
    `市值 ${cap}${risk.capClass ? ` · ${risk.capClass}` : ''}`,
    `<span class="${risk.broken ? 'tag-down' : 'tag-up'}">${risk.broken ? '已破位' : '未破位'}</span>`,
    `<span class="${(risk.negativeCount ?? 0) > 0 ? 'tag-warn' : 'tag-up'}">利空命中 ${risk.negativeCount ?? 0} 条</span>`,
    `高开 <b>${risk.highOpenDays ?? 0}</b> 次 / 低开 <b>${risk.lowOpenDays ?? 0}</b> 次 · 高开高走 ${risk.highOpenHighCloseDays ?? 0} / 高开低走 ${risk.highOpenLowCloseDays ?? 0} / 低开高走 ${risk.lowOpenHighCloseDays ?? 0} / 低开低走 ${risk.lowOpenLowCloseDays ?? 0}`,
    `半年涨停约 <span class="up">${risk.limitUpDays ?? 0}</span> 天`,
  ]
  return `<div class="strip"><span class="strip-key">排雷数据</span>${parts.join(' &nbsp; ')}</div>`
}

/** 页面顶部「舆情数据」摘要条 */
function sentimentStripHtml(sentiment?: AnalysisSentiment | null): string {
  if (!sentiment || !(sentiment.total ?? 0)) return ''
  const platforms = (sentiment.platforms ?? [])
    .filter((p) => p.available && p.count > 0)
    .map((p) => `${escapeHtml(p.name)} <b>${p.count}</b> 条`)
  const labelCls = sentiment.label.includes('多') ? 'tag-up' : sentiment.label.includes('空') ? 'tag-down' : 'tag-neutral'
  return `<div class="strip"><span class="strip-key">舆情数据</span>看多 <span class="up">${sentiment.bullish}</span> / 中性 <b>${sentiment.neutral}</b> / 看空 <span class="down">${sentiment.bearish}</span>（${sentiment.bullPct}% / ${sentiment.neutralPct}% / ${sentiment.bearPct}%） <span class="${labelCls}">多空比 ${sentiment.bullRatio}% · ${escapeHtml(sentiment.label)}</span>${platforms.length ? ' &nbsp; ' + platforms.join(' ') : ''}</div>`
}

/** 页面顶部「产业链与行业地位」摘要条 */
function industryChainStripHtml(chain?: AnalysisIndustryChain | null): string {
  if (!chain?.available || !chain.industry) return ''
  const v = chain.valuation
  const r = chain.revenue
  const parts = [
    `所属行业 <b>${escapeHtml(chain.industry.name)}</b>（${chain.industry.peerCount} 家）`,
    v?.rankInIndustry != null ? `行业市值排名 <b>${v.rankInIndustry}/${v.rankedCount ?? '—'}</b>` : '',
    v?.sharePct != null ? `市值占行业 <b>${v.sharePct.toFixed(2)}%</b>` : '',
    r?.sharePct != null
      ? `营收市占率（样本口径） <b>${r.sharePct.toFixed(2)}%</b>${r.period ? ` · ${escapeHtml(r.period)}` : ''}`
      : '',
  ].filter(Boolean)
  return `<div class="strip"><span class="strip-key">产业链</span>${parts.join(' &nbsp; ')}</div>`
}

/** 排雷概览 KPI（与页面卡片一致，浅色版） */
function riskKpiCardHtml(risk?: AnalysisRisk | null): string {
  if (!risk || !(risk.windowDays ?? 0)) return ''
  const cells: Array<{ label: string; value: string; cls?: string; sub?: string }> = [
    { label: '半年涨跌', value: fmtPct(risk.halfYearChangePct), cls: toneClass(risk.halfYearChangePct) },
    { label: '最大回撤', value: fmtPct(risk.maxDrawdownPct), cls: 'down' },
    {
      label: '±5% 波动次数',
      value: `${risk.bigMoveDays ?? 0} 次`,
      sub: `涨 ${risk.bigUpDays ?? 0} / 跌 ${risk.bigDownDays ?? 0} · 均振幅 ${risk.avgAmplitude == null ? '—' : `${Number(risk.avgAmplitude).toFixed(2)}%`}`,
    },
    {
      label: '总市值',
      value: risk.totalMv == null ? '—' : `${Number(risk.totalMv).toFixed(1)} 亿`,
      cls: risk.microCap ? 'warn' : '',
      sub: risk.capClass ?? undefined,
    },
    {
      label: '价格破位',
      value: risk.broken ? '已破位' : '未破位',
      cls: risk.broken ? 'down' : 'up',
      sub: risk.breakSignals?.length ? `${risk.breakSignals.length} 项信号` : '无破位信号',
    },
    {
      label: '利空命中',
      value: `${risk.negativeCount ?? 0} 条`,
      cls: (risk.negativeCount ?? 0) > 0 ? 'warn' : 'up',
      sub: `±5% 涨停约 ${risk.limitUpDays ?? 0} 天`,
    },
  ]
  const rowsHtml: string[] = []
  for (let i = 0; i < cells.length; i += 2) {
    rowsHtml.push(
      `<tr>${cells
        .slice(i, i + 2)
        .map(
          (c) => `<td><div class="kpi-cell"><div class="kpi-label">${c.label}</div><div class="kpi-val ${
            c.cls ?? ''
          }">${escapeHtml(c.value)}</div>${c.sub ? `<div class="kpi-sub">${escapeHtml(c.sub)}</div>` : ''}</div></td>`,
        )
        .join('')}</tr>`,
    )
  }
  return `<table class="kpi"><tbody>${rowsHtml.join('')}</tbody></table>`
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** 用离屏 ECharts 把 option 渲染成 PNG dataURL（白底、2x 清晰度，用于内嵌到 HTML/DOC） */
async function renderChartPng(option: EChartsOption, width: number, height: number): Promise<string> {
  if (!option || !Object.keys(option).length) return ''
  const div = document.createElement('div')
  div.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;visibility:hidden;`
  document.body.appendChild(div)
  let chart: echarts.ECharts | null = null
  try {
    chart = echarts.init(div)
    chart.setOption({ ...option, animation: false })
    await sleep(80)
    return chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' })
  } catch {
    return ''
  } finally {
    try {
      chart?.dispose()
    } catch {
      /* ignore */
    }
    div.remove()
  }
}

interface ExportImages {
  price: string
  sentiment: string
  financial: string
}

async function renderExportCharts(p: ReportExportPayload): Promise<ExportImages> {
  const out: ExportImages = { price: '', sentiment: '', financial: '' }
  const tasks: Array<Promise<void>> = []
  if ((p.levelsData?.bars?.length ?? 0) > 1) {
    tasks.push(
      renderChartPng(buildPriceOption(p.levelsData, p.levels, EXPORT_PALETTE), 760, 226).then((u) => {
        out.price = u
      }),
    )
  }
  if (p.sentiment && (p.sentiment.total ?? 0) > 0) {
    tasks.push(
      renderChartPng(
        buildSentimentOption(p.sentiment, EXPORT_PALETTE, {
          ratio: p.sentiment.bullRatio,
          label: p.sentiment.label,
        }),
        340,
        200,
      ).then((u) => {
        out.sentiment = u
      }),
    )
  }
  if ((p.fundamentals?.financials?.length ?? 0) > 0) {
    tasks.push(
      renderChartPng(buildFinancialOption(p.fundamentals?.financials, EXPORT_PALETTE), 620, 200).then((u) => {
        out.financial = u
      }),
    )
  }
  await Promise.all(tasks)
  return out
}

function chartCardHtml(title: string, hint: string, inner: string): string {
  return `<div class="chart-card"><div class="chart-head"><span class="chart-title">${escapeHtml(
    title,
  )}</span><span class="chart-hint">${escapeHtml(hint)}</span></div>${inner}</div>`
}

function imagesGridHtml(p: ReportExportPayload, images: ExportImages): string {
  const blocks: string[] = []

  // 第一行：走势图 + 舆情环形图（与页面 ReportVisuals 一致）
  const priceHtml = images.price
    ? chartCardHtml(
        '近半年走势与关键价位',
        '收盘 / MA20 / MA60 · 虚线为支撑压力',
        `<img class="chart-img" src="${images.price}"/>`,
      )
    : ''
  const sent = p.sentiment
  const hasSent = !!sent && (sent.total ?? 0) > 0
  const sentHtml =
    hasSent && images.sentiment
      ? chartCardHtml(
          '舆情多空比例',
          `${sent!.total} 条`,
          `<img class="chart-img" src="${images.sentiment}"/>
<div class="legend-row"><span class="up">看多 ${sent!.bullish}</span> · <span class="muted">中性 ${sent!.neutral}</span> · <span class="down">看空 ${sent!.bearish}</span></div>
${
  (sent!.platforms ?? []).length
    ? `<div class="platform-row">${(sent!.platforms ?? [])
        .map((pl) => `${escapeHtml(pl.name.replace('股吧', ''))} ${pl.available ? pl.count : '—'}`)
        .join(' · ')}</div>`
    : ''
}`,
        )
      : ''
  if (priceHtml || sentHtml) {
    if (priceHtml && sentHtml) {
      blocks.push(`<table class="layout"><tr><td style="width:64%">${priceHtml}</td><td style="width:36%">${sentHtml}</td></tr></table>`)
    } else if (priceHtml) {
      blocks.push(`<table class="layout"><tr><td>${priceHtml}</td></tr></table>`)
    } else {
      blocks.push(`<table class="layout"><tr><td style="width:50%">${sentHtml}</td></tr></table>`)
    }
  }

  // 第二行：排雷概览 KPI + 财务趋势（与页面一致）
  const riskHtml = riskKpiCardHtml(p.risk)
    ? chartCardHtml('排雷概览', p.risk?.broken ? '已破位' : '未破位', riskKpiCardHtml(p.risk))
    : ''
  const finHtml =
    images.financial && (p.fundamentals?.financials?.length ?? 0) > 0
      ? chartCardHtml(
          '财务趋势（最近 4 期）',
          '营收 / 归母净利 / 净利同比',
          `<img class="chart-img" src="${images.financial}"/>`,
        )
      : ''
  if (riskHtml || finHtml) {
    if (riskHtml && finHtml) {
      blocks.push(`<table class="layout"><tr><td style="width:36%">${riskHtml}</td><td style="width:64%">${finHtml}</td></tr></table>`)
    } else if (riskHtml) {
      blocks.push(`<table class="layout"><tr><td style="width:50%">${riskHtml}</td></tr></table>`)
    } else {
      blocks.push(`<table class="layout"><tr><td>${finHtml}</td></tr></table>`)
    }
  }
  return blocks.join('\n')
}

function buildReportHtml(
  p: ReportExportPayload,
  images: ExportImages,
  forWord: boolean,
): string {
  const safeName = (p.title || p.code || '股票').replace(/[\\/:*?"<>|]/g, '_')
  const closeText = p.close != null ? `现价 ${Number(p.close).toFixed(2)}` : ''
  const timeText = p.createdTime ? `生成时间 ${fmtTime(p.createdTime)}` : ''
  const bodyHtml = markdownToHtml(p.content || '')
  const wordHead = forWord
    ? `<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->`
    : ''
  const pageCss = forWord
    ? `@page WordSection1 { size: 21cm 29.7cm; margin: 1.8cm 1.8cm 1.8cm 1.8cm; } div.WordSection1 { page: WordSection1; } body { margin: 0; }`
    : `body { max-width: 900px; margin: 0 auto; padding: 32px 28px 48px; background: #fff; }`

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(safeName)}（${escapeHtml(p.code)}）AI 个股分析报告</title>
${wordHead}
<style>
${pageCss}
body { font-family: "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", Arial, sans-serif; color: #1f2937; font-size: 14px; line-height: 1.8; }
h1 { font-size: 22px; margin: 0 0 6px; color: #111827; }
.sub { color: #6b7280; font-size: 12px; margin-bottom: 12px; }
.summary { background: #f8fafc; border: 1px solid #e5e7eb; border-left: 4px solid #2563eb; padding: 9px 14px; border-radius: 4px; margin: 10px 0 14px; color: #374151; font-size: 12.5px; }
.strip { background: #f8fafc; border: 1px solid #e5e7eb; border-radius: 4px; padding: 6px 10px; margin: 6px 0; color: #4b5563; font-size: 12px; line-height: 1.7; }
.strip-key { display: inline-block; margin-right: 8px; padding: 0 5px; border-radius: 3px; background: #e5e7eb; color: #111827; font-weight: 600; }
.chart-card { border: 1px solid #e5e7eb; background: #f9fafb; border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; }
.chart-head { margin-bottom: 6px; }
.chart-title { font-size: 12.5px; font-weight: 600; color: #374151; }
.chart-hint { float: right; font-size: 10.5px; color: #9ca3af; }
.chart-img { width: 100%; height: auto; display: block; border-radius: 4px; background: #ffffff; }
.legend-row { text-align: center; font-size: 11px; margin-top: 4px; color: #4b5563; }
.platform-row { text-align: center; font-size: 10px; margin-top: 3px; color: #9ca3af; }
.muted { color: #6b7280; }
table.layout { width: 100%; border-collapse: collapse; }
table.layout > tbody > tr > td { border: none !important; padding: 0 !important; vertical-align: top; background: transparent !important; }
table.kpi { width: 100%; border-collapse: collapse; }
table.kpi > tbody > tr > td { border: none !important; padding: 3px !important; background: transparent !important; width: 50%; }
.kpi-cell { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 4px; padding: 6px 8px; }
.kpi-label { font-size: 9.5px; color: #9ca3af; }
.kpi-val { font-size: 13px; font-weight: 600; color: #111827; margin-top: 2px; font-family: Consolas, Menlo, monospace; }
.kpi-sub { font-size: 9px; color: #9ca3af; margin-top: 2px; }
h2 { font-size: 16px; margin: 24px 0 10px; padding: 0 0 6px 10px; border-left: 4px solid #2563eb; border-bottom: 1px solid #e5e7eb; color: #111827; }
h3 { font-size: 14.5px; margin: 22px 0 8px; padding: 0 0 5px 9px; border-left: 3px solid #2563eb; border-bottom: 1px solid #e5e7eb; color: #111827; }
h4 { font-size: 13.5px; margin: 16px 0 6px; color: #111827; }
p { margin: 8px 0; text-align: justify; }
ul, ol { margin: 8px 0 8px 0; padding-left: 22px; }
li { margin: 4px 0; }
strong { color: #111827; }
code { background: #f3f4f6; padding: 1px 4px; border-radius: 3px; font-family: Consolas, Menlo, monospace; font-size: 12.5px; }
blockquote { margin: 12px 0; padding: 8px 12px; border-left: 3px solid #f59e0b; background: #fffbeb; color: #4b5563; }
hr { border: none; border-top: 1px solid #e5e7eb; margin: 20px 0; }
.report-body table { width: 100%; border-collapse: collapse; margin: 10px 0 16px; font-size: 12.5px; }
.report-body th, .report-body td { border: 1px solid #d1d5db; padding: 6px 8px; vertical-align: top; text-align: left; word-break: break-word; }
.report-body th { background: #f3f4f6; color: #111827; font-weight: 600; }
.report-body tr:nth-child(even) td { background: #fafafa; }
.up { color: #d92d20; font-weight: 600; }
.down { color: #0e9f6e; font-weight: 600; }
.warn { color: #d97706; font-weight: 600; }
.kpi-val.up { color: #d92d20; }
.kpi-val.down { color: #0e9f6e; }
.kpi-val.warn { color: #d97706; }
.tag-up { color: #d92d20; background: #fee4e2; padding: 0 4px; border-radius: 3px; }
.tag-down { color: #0e9f6e; background: #d1fae5; padding: 0 4px; border-radius: 3px; }
.tag-warn { color: #b45309; background: #fef3c7; padding: 0 4px; border-radius: 3px; }
.tag-neutral { color: #4b5563; background: #e5e7eb; padding: 0 4px; border-radius: 3px; }
.footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #e5e7eb; color: #9ca3af; font-size: 11.5px; }
@media print { body { max-width: none; padding: 0; } }
</style>
</head>
<body>
<div class="${forWord ? 'WordSection1' : 'report'}">
<h1>${escapeHtml(p.title || p.code)}（${escapeHtml(p.code)}）AI 个股分析报告</h1>
<div class="sub">${[closeText, timeText, 'TradeStat AI 个股分析'].filter(Boolean).join(' · ')}</div>
${riskStripHtml(p.risk)}
${sentimentStripHtml(p.sentiment)}
${industryChainStripHtml(p.industryChain)}
${p.summary ? `<div class="summary"><strong>关键价位摘要：</strong>${inlineMd(p.summary)}</div>` : ''}
${imagesGridHtml(p, images)}
<h2>分析报告正文</h2>
<div class="report-body">${bodyHtml}</div>
<div class="footer">以上内容由 AI 基于公开数据与量化排雷/舆情指标生成，仅供研究参考，不构成投资建议。</div>
</div>
</body>
</html>`
}

function triggerDownload(filename: string, html: string, mime: string): void {
  const blob = new Blob(['\ufeff', html], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function baseFileName(p: ReportExportPayload): string {
  const safeName = (p.title || p.code || '股票').replace(/[\\/:*?"<>|]/g, '_')
  const time = p.createdTime
    ? fmtTime(p.createdTime).slice(0, 10).replace(/-/g, '')
    : new Date().toISOString().slice(0, 10).replace(/-/g, '')
  return `${safeName}(${p.code})_AI分析报告_${time}`
}

/** 构建与页面一致的导出 HTML（含图表 PNG、排雷/舆情摘要条、KPI、财务图 + 正文） */
export async function buildReportExportHtml(p: ReportExportPayload, forWord = false): Promise<string> {
  const images = await renderExportCharts(p)
  return buildReportHtml(p, images, forWord)
}

export async function downloadReportHtml(payload: ReportExportPayload): Promise<void> {
  const html = await buildReportExportHtml(payload, false)
  triggerDownload(`${baseFileName(payload)}.html`, html, 'text/html;charset=utf-8')
}

export async function downloadReportDoc(payload: ReportExportPayload): Promise<void> {
  const html = await buildReportExportHtml(payload, true)
  triggerDownload(`${baseFileName(payload)}.doc`, html, 'application/msword;charset=utf-8')
}


// ======================================================================
// 原生 DOCX 导出（OOXML，Word/WPS 原生格式，不依赖 HTML 伪装 .doc）
// ======================================================================

const PAGE_WIDTH_TWIPS = 9638

function xmlEsc(s: string): string {
  return escapeHtml(s || '').replace(/\u0000/g, '')
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return new Uint8Array()
  try {
    const bin = atob(dataUrl.slice(comma + 1))
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return new Uint8Array()
  }
}

interface RunOpts {
  bold?: boolean
  color?: string
  size?: number
  code?: boolean
}

function docxRun(text: string, opts: RunOpts = {}): string {
  if (!text) return ''
  const props: string[] = []
  if (opts.code) props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>')
  if (opts.bold) props.push('<w:b/><w:bCs/>')
  if (opts.color) props.push(`<w:color w:val="${opts.color}"/>`)
  if (opts.size) props.push(`<w:sz w:val="${opts.size}"/><w:szCs w:val="${opts.size}"/>`)
  return `<w:r>${props.length ? `<w:rPr>${props.join('')}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`
}

/** 行内 Markdown → 多个 Word run（加粗 / 行内代码 / 红涨绿跌 / 涨跌停着色） */
function docxInline(text: string, opts: { size?: number; baseBold?: boolean; color?: string } = {}): string {
  const re = /(\*\*([^*]+)\*\*)|(`([^`]+)`)|([+-]\d+(?:\.\d+)?%)|(涨停|跌停)/g
  const out: string[] = []
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      out.push(docxRun(text.slice(last, m.index), { size: opts.size, bold: opts.baseBold, color: opts.color }))
    }
    if (m[1]) {
      out.push(docxRun(m[2], { size: opts.size, bold: true, color: opts.color }))
    } else if (m[3]) {
      out.push(docxRun(m[4], { size: opts.size, code: true, bold: true, color: '2563EB' }))
    } else if (m[5]) {
      out.push(docxRun(m[5], { size: opts.size, bold: true, color: m[5].startsWith('+') ? 'D92D20' : '0E9F6E' }))
    } else if (m[6]) {
      out.push(docxRun(m[6], { size: opts.size, bold: true, color: m[6] === '涨停' ? 'D92D20' : '0E9F6E' }))
    }
    last = m.index + m[0].length
  }
  if (last < text.length) {
    out.push(docxRun(text.slice(last), { size: opts.size, bold: opts.baseBold, color: opts.color }))
  }
  return out.join('') || docxRun('', { size: opts.size })
}

interface ParaOpts {
  /** 左对齐 left / 居中 center / 右对齐 right */
  align?: 'left' | 'center' | 'right'
  before?: number
  after?: number
  line?: number
  leftBorderColor?: string
  leftBorderSize?: number
  bottomBorderColor?: string
  shading?: string
  indentLeft?: number
  hanging?: number
  keepNext?: boolean
}

function docxPara(inner: string, opts: ParaOpts = {}): string {
  const pPr: string[] = []
  const spacing: string[] = []
  if (opts.before != null) spacing.push(`w:before="${opts.before}"`)
  if (opts.after != null) spacing.push(`w:after="${opts.after}"`)
  if (opts.line != null) {
    spacing.push(`w:line="${opts.line}" w:lineRule="auto"`)
  } else {
    spacing.push('w:line="360" w:lineRule="auto"')
  }
  pPr.push(`<w:spacing ${spacing.join(' ')}/>`)
  if (opts.align && opts.align !== 'left') pPr.push(`<w:jc w:val="${opts.align}"/>`)
  if (opts.keepNext) pPr.push('<w:keepNext/>')
  if (opts.indentLeft != null) {
    pPr.push(`<w:ind w:left="${opts.indentLeft}"${opts.hanging ? ` w:hanging="${opts.hanging}"` : ''}/>`)
  }
  const borders: string[] = []
  if (opts.leftBorderColor) {
    borders.push(
      `<w:left w:val="single" w:sz="${opts.leftBorderSize ?? 18}" w:space="8" w:color="${opts.leftBorderColor}"/>`,
    )
  }
  if (opts.bottomBorderColor) {
    borders.push(`<w:bottom w:val="single" w:sz="4" w:space="4" w:color="${opts.bottomBorderColor}"/>`)
  }
  if (borders.length) pPr.push(`<w:pBdr>${borders.join('')}</w:pBdr>`)
  if (opts.shading) pPr.push(`<w:shd w:val="clear" w:color="auto" w:fill="${opts.shading}"/>`)
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${inner}</w:p>`
}

function docxHeading(text: string, level: number): string {
  if (level >= 3) {
    return docxPara(docxInline(text, { size: 27, baseBold: true, color: '111827' }), {
      before: 260,
      after: 120,
      leftBorderColor: '2563EB',
      leftBorderSize: 18,
      keepNext: true,
    })
  }
  return docxPara(docxInline(text, { size: level === 1 ? 36 : 30, baseBold: true, color: '111827' }), {
    before: 280,
    after: 140,
    leftBorderColor: '2563EB',
    leftBorderSize: 24,
    keepNext: true,
  })
}

function docxTable(rows: string[][]): string {
  const ncol = Math.max(1, ...rows.map((r) => r.length))
  const colW = Math.floor(PAGE_WIDTH_TWIPS / ncol)
  const grid = Array.from({ length: ncol }, () => `<w:gridCol w:w="${colW}"/>`).join('')
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>`)
    .join('')
  const trs = rows
    .map((row, ri) => {
      const cells = Array.from({ length: ncol }, (_, ci) => {
        const text = row[ci] ?? ''
        const para = docxPara(docxInline(text, { size: 18, baseBold: ri === 0 }), {
          after: 0,
          line: 260,
        })
        return `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/>${
          ri === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>' : ''
        }<w:vAlign w:val="top"/></w:tcPr>${para}</w:tc>`
      }).join('')
      return `<w:tr>${ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`
    })
    .join('')
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${trs}</w:tbl>${docxPara('', { after: 60, line: 240 })}`
}

function markdownToDocx(md: string): string {
  const lines = (md || '').replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const raw = lines[i]
    const line = raw.trim()
    if (!line) {
      i++
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      out.push(docxPara('', { before: 120, after: 120, bottomBorderColor: 'D1D5DB' }))
      i++
      continue
    }
    const h = line.match(/^(#{1,4})\s+(.+)$/)
    if (h) {
      out.push(docxHeading(h[2], h[1].length))
      i++
      continue
    }
    if (line.startsWith('>')) {
      const arr: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        arr.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      out.push(
        docxPara(docxInline(arr.join(' '), { size: 20, color: '4B5563' }), {
          before: 80,
          after: 120,
          leftBorderColor: 'F59E0B',
          leftBorderSize: 18,
          shading: 'FFFBEB',
          indentLeft: 160,
        }),
      )
      continue
    }
    if (line.startsWith('|')) {
      const tbl: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tbl.push(lines[i].trim())
        i++
      }
      const isTable = tbl.length >= 2 && tbl[1].split('|').every((c) => /^[\s-:]*$/.test(c))
      if (isTable) {
        const parseRow = (r: string) =>
          r.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
        out.push(docxTable([parseRow(tbl[0]), ...tbl.slice(2).map(parseRow)]))
        continue
      }
    }
    if (/^[-*]\s+/.test(line)) {
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const item = lines[i].replace(/^\s*[-*]\s+/, '')
        out.push(
          docxPara(`${docxRun('• ', { color: '2563EB', bold: true })}${docxInline(item)}`, {
            after: 60,
            line: 320,
            indentLeft: 420,
            hanging: 220,
          }),
        )
        i++
      }
      continue
    }
    if (/^\d+\.\s+/.test(line)) {
      let n = 1
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const item = lines[i].replace(/^\s*\d+\.\s+/, '')
        out.push(
          docxPara(`${docxRun(`${n}. `, { bold: true, color: '2563EB' })}${docxInline(item)}`, {
            after: 60,
            line: 320,
            indentLeft: 420,
            hanging: 220,
          }),
        )
        n++
        i++
      }
      continue
    }
    const para: string[] = []
    while (i < lines.length) {
      const t = lines[i].trim()
      if (
        !t ||
        /^(#{1,4}\s|\||>\s?|[-*]\s+|\d+\.\s+)/.test(t) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(t)
      ) {
        break
      }
      para.push(t)
      i++
    }
    if (para.length) {
      out.push(docxPara(para.map((x) => docxInline(x)).join('<w:r><w:br/></w:r>'), { after: 100 }))
    }
  }
  return out.join('')
}

function riskStripPlain(risk?: AnalysisRisk | null): string {
  if (!risk || !(risk.windowDays ?? 0)) return ''
  const cap = risk.totalMv == null ? '—' : `${Number(risk.totalMv).toFixed(1)} 亿`
  return `排雷数据：半年 ±5% 波动 ${risk.bigMoveDays ?? 0} 次（涨 ${risk.bigUpDays ?? 0} / 跌 ${risk.bigDownDays ?? 0}）｜半年涨跌 ${fmtPct(
    risk.halfYearChangePct,
  )}｜最大回撤 ${fmtPct(risk.maxDrawdownPct)}｜平均振幅 ${risk.avgAmplitude == null ? '—' : `${Number(risk.avgAmplitude).toFixed(2)}%`}｜高开 ${risk.highOpenDays ?? 0} 次 / 低开 ${risk.lowOpenDays ?? 0} 次（高开高走 ${risk.highOpenHighCloseDays ?? 0} / 高开低走 ${risk.highOpenLowCloseDays ?? 0} / 低开高走 ${risk.lowOpenHighCloseDays ?? 0} / 低开低走 ${risk.lowOpenLowCloseDays ?? 0}）｜市值 ${cap}${risk.capClass ? ` ${risk.capClass}` : ''}｜${
    risk.broken ? '已破位' : '未破位'
  }｜利空命中 ${risk.negativeCount ?? 0} 条｜半年涨停约 ${risk.limitUpDays ?? 0} 天`
}

function sentimentStripPlain(sentiment?: AnalysisSentiment | null): string {
  if (!sentiment || !(sentiment.total ?? 0)) return ''
  const platforms = (sentiment.platforms ?? [])
    .filter((p) => p.available && p.count > 0)
    .map((p) => `${p.name} ${p.count} 条`)
    .join(' ')
  return `舆情数据：看多 ${sentiment.bullish} / 中性 ${sentiment.neutral} / 看空 ${sentiment.bearish}（${sentiment.bullPct}% / ${sentiment.neutralPct}% / ${sentiment.bearPct}%）｜多空比 ${sentiment.bullRatio}% · ${sentiment.label}${
    platforms ? `｜${platforms}` : ''
  }`
}

function industryChainStripPlain(chain?: AnalysisIndustryChain | null): string {
  if (!chain?.available || !chain.industry) return ''
  const v = chain.valuation
  const r = chain.revenue
  const parts = [`所属行业 ${chain.industry.name}（${chain.industry.peerCount} 家）`]
  if (v?.rankInIndustry != null) parts.push(`行业市值排名 ${v.rankInIndustry}/${v.rankedCount ?? '—'}`)
  if (v?.sharePct != null) parts.push(`市值占行业 ${v.sharePct.toFixed(2)}%`)
  if (r?.sharePct != null) {
    parts.push(`营收市占率（样本口径） ${r.sharePct.toFixed(2)}%${r.period ? ` · ${r.period}` : ''}`)
  }
  return `产业链数据：${parts.join('｜')}`
}

interface DocxMedia {
  rId: string
  fileName: string
  bytes: Uint8Array
}

function docxImageParagraph(media: DocxMedia, widthIn: number, heightIn: number, docPrId: number): string {
  const cx = Math.round(widthIn * 914400)
  const cy = Math.round(heightIn * 914400)
  const drawing = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="Picture ${docPrId}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${media.fileName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${media.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  return docxPara(drawing, { align: 'center', before: 60, after: 160, line: 240 })
}

function kpiDocxTable(risk: AnalysisRisk): string {
  const cells: Array<{ label: string; value: string; color?: string; sub?: string }> = [
    { label: '半年涨跌', value: fmtPct(risk.halfYearChangePct), color: risk.halfYearChangePct && risk.halfYearChangePct > 0 ? 'D92D20' : risk.halfYearChangePct && risk.halfYearChangePct < 0 ? '0E9F6E' : '111827' },
    { label: '最大回撤', value: fmtPct(risk.maxDrawdownPct), color: '0E9F6E' },
    { label: '±5% 波动次数', value: `${risk.bigMoveDays ?? 0} 次`, sub: `涨 ${risk.bigUpDays ?? 0} / 跌 ${risk.bigDownDays ?? 0} · 均振幅 ${risk.avgAmplitude == null ? '—' : `${Number(risk.avgAmplitude).toFixed(2)}%`}` },
    { label: '总市值', value: risk.totalMv == null ? '—' : `${Number(risk.totalMv).toFixed(1)} 亿`, sub: risk.capClass ?? undefined, color: risk.microCap ? 'D97706' : '111827' },
    { label: '价格破位', value: risk.broken ? '已破位' : '未破位', color: risk.broken ? '0E9F6E' : 'D92D20', sub: risk.breakSignals?.length ? `${risk.breakSignals.length} 项信号` : '无破位信号' },
    { label: '利空命中', value: `${risk.negativeCount ?? 0} 条`, color: (risk.negativeCount ?? 0) > 0 ? 'D97706' : 'D92D20', sub: `±5% 涨停约 ${risk.limitUpDays ?? 0} 天` },
  ]
  const cellXml = (c: { label: string; value: string; color?: string; sub?: string }) =>
    `<w:tc><w:tcPr><w:tcW w:w="4819" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F9FAFB"/><w:vAlign w:val="top"/></w:tcPr>${docxPara(
      docxRun(c.label, { size: 16, color: '6B7280' }),
      { after: 20, line: 240 },
    )}${docxPara(docxRun(c.value, { size: 24, bold: true, color: c.color ?? '111827' }), { after: 20, line: 260 })}${
      c.sub ? docxPara(docxRun(c.sub, { size: 16, color: '9CA3AF' }), { after: 40, line: 240 }) : ''
    }</w:tc>`
  const rows: string[] = []
  for (let i = 0; i < cells.length; i += 2) {
    rows.push(`<w:tr>${cellXml(cells[i])}${cellXml(cells[i + 1])}</w:tr>`)
  }
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/>`)
    .join('')
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="4819"/><w:gridCol w:w="4819"/></w:tblGrid>${rows.join(
    '',
  )}</w:tbl>${docxPara('', { after: 60, line: 240 })}`
}

function buildDocxDocument(p: ReportExportPayload, images: ExportImages): { xml: string; media: DocxMedia[] } {
  const media: DocxMedia[] = []
  const body: string[] = []
  let docPrId = 1
  const addImage = (dataUrl: string, widthIn: number, heightIn: number): string => {
    const bytes = dataUrlToBytes(dataUrl)
    if (!bytes.length) return ''
    const idx = media.length + 1
    const m: DocxMedia = { rId: `rIdImg${idx}`, fileName: `image${idx}.png`, bytes }
    media.push(m)
    return docxImageParagraph(m, widthIn, heightIn, docPrId++)
  }

  const closeText = p.close != null ? `现价 ${Number(p.close).toFixed(2)}` : ''
  const timeText = p.createdTime ? `生成时间 ${fmtTime(p.createdTime)}` : ''
  body.push(docxPara(docxRun(`${p.title || p.code}（${p.code}）AI 个股分析报告`, { size: 40, bold: true, color: '111827' }), { after: 80, line: 300 }))
  body.push(docxPara(docxRun([closeText, timeText, 'TradeStat AI 个股分析'].filter(Boolean).join(' · '), { size: 18, color: '6B7280' }), { after: 140, line: 260 }))

  const riskText = riskStripPlain(p.risk)
  if (riskText) {
    body.push(docxPara(docxInline(riskText, { size: 18 }), { after: 70, line: 280, shading: 'F8FAFC', indentLeft: 120 }))
  }
  const sentText = sentimentStripPlain(p.sentiment)
  if (sentText) {
    body.push(docxPara(docxInline(sentText, { size: 18 }), { after: 70, line: 280, shading: 'F8FAFC', indentLeft: 120 }))
  }
  const chainText = industryChainStripPlain(p.industryChain)
  if (chainText) {
    body.push(docxPara(docxInline(chainText, { size: 18 }), { after: 70, line: 280, shading: 'F8FAFC', indentLeft: 120 }))
  }
  if (p.summary) {
    body.push(
      docxPara(docxInline(`关键价位摘要：${p.summary}`, { size: 19 }), {
        after: 160,
        line: 300,
        leftBorderColor: '2563EB',
        leftBorderSize: 24,
        shading: 'F8FAFC',
        indentLeft: 140,
      }),
    )
  }

  // 图表区（顺序与页面一致：走势 / 舆情 / 排雷 / 财务）
  if (images.price) {
    body.push(docxPara(docxRun('近半年走势与关键价位', { size: 22, bold: true, color: '374151' }), { before: 140, after: 40, keepNext: true }))
    body.push(addImage(images.price, 6.5, (226 / 760) * 6.5))
  }
  if (images.sentiment && p.sentiment && (p.sentiment.total ?? 0) > 0) {
    body.push(docxPara(docxRun('舆情多空比例', { size: 22, bold: true, color: '374151' }), { before: 140, after: 40, keepNext: true }))
    body.push(addImage(images.sentiment, 3.5, (200 / 340) * 3.5))
    const s = p.sentiment
    body.push(
      docxPara(
        `${docxRun('看多 ', { size: 18, color: 'D92D20', bold: true })}${docxRun(String(s.bullish), { size: 18, color: 'D92D20', bold: true })}${docxRun(' · 中性 ', { size: 18, color: '6B7280' })}${docxRun(String(s.neutral), { size: 18, color: '6B7280' })}${docxRun(' · 看空 ', { size: 18, color: '0E9F6E', bold: true })}${docxRun(String(s.bearish), { size: 18, color: '0E9F6E', bold: true })}`,
        { align: 'center', after: 40, line: 260 },
      ),
    )
    const platforms = (s.platforms ?? [])
      .map((pl) => `${pl.name.replace('股吧', '')} ${pl.available ? pl.count : '—'}`)
      .join(' · ')
    if (platforms) {
      body.push(docxPara(docxRun(platforms, { size: 16, color: '9CA3AF' }), { align: 'center', after: 140, line: 260 }))
    }
  }
  if (p.risk && (p.risk.windowDays ?? 0) > 0) {
    body.push(docxPara(docxRun('排雷概览', { size: 22, bold: true, color: '374151' }), { before: 140, after: 60, keepNext: true }))
    body.push(kpiDocxTable(p.risk))
  }
  if (images.financial && (p.fundamentals?.financials?.length ?? 0) > 0) {
    body.push(docxPara(docxRun('财务趋势（最近 4 期）', { size: 22, bold: true, color: '374151' }), { before: 140, after: 40, keepNext: true }))
    body.push(addImage(images.financial, 6.5, (200 / 620) * 6.5))
  }

  body.push(docxHeading('分析报告正文', 2))
  body.push(markdownToDocx(p.content || ''))
  body.push(
    docxPara(docxRun('以上内容由 AI 基于公开数据与量化排雷/舆情指标生成，仅供研究参考，不构成投资建议。', { size: 16, color: '9CA3AF' }), {
      before: 200,
      after: 40,
      align: 'center',
      line: 260,
    }),
  )

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/><w:cols w:space="720"/></w:sectPr></w:body></w:document>`
  return { xml: documentXml, media }
}

function buildDocxZip(p: ReportExportPayload, images: ExportImages): Uint8Array {
  const { xml, media } = buildDocxDocument(p, images)
  const encoder = new TextEncoder()
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:eastAsia="Microsoft YaHei" w:cs="Arial"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="1F2937"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${media
    .map(
      (m) =>
        `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.fileName}"/>`,
    )
    .join('')}</Relationships>`
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(rootRels) },
    { name: 'word/document.xml', data: encoder.encode(xml) },
    { name: 'word/styles.xml', data: encoder.encode(styles) },
    { name: 'word/_rels/document.xml.rels', data: encoder.encode(docRels) },
    ...media.map((m) => ({ name: `word/media/${m.fileName}`, data: m.bytes })),
  ]
  return createZip(entries)
}

/** 下载原生 Word 文档（.docx） */
export async function downloadReportDocx(payload: ReportExportPayload): Promise<void> {
  const images = await renderExportCharts(payload)
  const zip = buildDocxZip(payload, images)
  const blob = new Blob([zip as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${baseFileName(payload)}.docx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
