import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { chartPalette, type ChartPalette } from '@/lib/colors'
import { buildFinancialOption, buildPriceOption, buildSentimentOption } from '@/lib/reportChartOptions'
import type {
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
    `半年涨跌 <span class="${toneClass(risk.halfYearChangePct)}">${fmtPct(risk.halfYearChangePct)}</span> · 最大回撤 <span class="down">${fmtPct(risk.maxDrawdownPct)}</span>`,
    `市值 ${cap}${risk.capClass ? ` · ${risk.capClass}` : ''}`,
    `<span class="${risk.broken ? 'tag-down' : 'tag-up'}">${risk.broken ? '已破位' : '未破位'}</span>`,
    `<span class="${(risk.negativeCount ?? 0) > 0 ? 'tag-warn' : 'tag-up'}">利空命中 ${risk.negativeCount ?? 0} 条</span>`,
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

/** 排雷概览 KPI（与页面卡片一致，浅色版） */
function riskKpiCardHtml(risk?: AnalysisRisk | null): string {
  if (!risk || !(risk.windowDays ?? 0)) return ''
  const cells: Array<{ label: string; value: string; cls?: string; sub?: string }> = [
    { label: '半年涨跌', value: fmtPct(risk.halfYearChangePct), cls: toneClass(risk.halfYearChangePct) },
    { label: '最大回撤', value: fmtPct(risk.maxDrawdownPct), cls: 'down' },
    {
      label: '±5% 波动次数',
      value: `${risk.bigMoveDays ?? 0} 次`,
      sub: `涨 ${risk.bigUpDays ?? 0} / 跌 ${risk.bigDownDays ?? 0}`,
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
