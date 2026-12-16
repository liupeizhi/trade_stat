import type { AnalysisRisk, AnalysisSentiment } from '@/lib/api'

export interface ReportExportPayload {
  title: string
  code: string
  close?: number | null
  summary?: string | null
  createdTime?: string | null
  content: string
  risk?: AnalysisRisk | null
  sentiment?: AnalysisSentiment | null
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
      const isTable =
        tbl.length >= 2 && tbl[1].split('|').every((c) => /^[\s-:]*$/.test(c))
      if (isTable) {
        const parseRow = (r: string) =>
          r
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim())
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
    // 普通段落：合并连续普通行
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

function fmtTime(v?: string | null): string {
  if (!v) return ''
  return v.replace('T', ' ').slice(0, 19)
}

function riskTable(risk?: AnalysisRisk | null): string {
  if (!risk || !(risk.windowDays ?? 0)) return ''
  const cap = risk.totalMv == null ? '—' : `${Number(risk.totalMv).toFixed(1)} 亿元${risk.capClass ? `（${risk.capClass}）` : ''}`
  const rows: Array<[string, string]> = [
    ['统计区间', `${risk.startDate ?? '—'} ~ ${risk.endDate ?? '—'}（${risk.windowDays} 个交易日）`],
    ['半年涨跌', fmtPct(risk.halfYearChangePct)],
    ['最大单日涨跌', `涨 ${fmtPct(risk.maxUpPct)} / 跌 ${fmtPct(risk.maxDownPct)}`],
    ['最大回撤 / 距半年高点', `${fmtPct(risk.maxDrawdownPct)} / ${fmtPct(risk.drawdownFromHighPct)}`],
    ['单日 ±5% 波动次数', `${risk.bigMoveDays ?? 0} 次（涨 ${risk.bigUpDays ?? 0} 次 / 跌 ${risk.bigDownDays ?? 0} 次）`],
    ['涨停 / 跌停天数', `${risk.limitUpDays ?? 0} / ${risk.limitDownDays ?? 0}`],
    ['总市值', cap],
    ['均线 / 破位', `${risk.broken ? '已破位' : '未破位'}${risk.breakSignals?.length ? `（${risk.breakSignals.join('；')}）` : ''}`],
    ['利空命中', `${risk.negativeCount ?? 0} 条（公告 ${risk.negativeAnnouncements?.length ?? 0} / 新闻 ${risk.negativeNews?.length ?? 0}）`],
  ]
  return `<h2>排雷数据摘要</h2><table><thead><tr><th style="width:28%">指标</th><th>数据</th></tr></thead><tbody>${rows
    .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${inlineMd(v)}</td></tr>`)
    .join('')}</tbody></table>`
}

function sentimentTable(sentiment?: AnalysisSentiment | null): string {
  if (!sentiment || !(sentiment.total ?? 0)) return ''
  const platforms = (sentiment.platforms ?? [])
    .map((p) => {
      const extra = p.votesBull != null ? `；官方投票 看多 ${p.votesBull} / 看空 ${p.votesBear}` : ''
      return `<tr><td>${escapeHtml(p.name)}</td><td>${p.available ? `${p.count} 条` : escapeHtml(p.message ?? '暂无数据')}</td><td>${
        p.available ? `看多 ${p.bullish ?? 0} / 中性 ${p.neutral ?? 0} / 看空 ${p.bearish ?? 0}` : '—'
      }</td><td>${p.available ? `${p.bullRatio ?? 50}%${extra}` : '—'}</td></tr>`
    })
    .join('')
  return `<h2>舆情数据摘要</h2>
<table><thead><tr><th>统计项</th><th>数据</th></tr></thead><tbody>
<tr><td>样本总数</td><td>${sentiment.total} 条（看多 ${sentiment.bullish} 条 ${sentiment.bullPct}% / 中性 ${sentiment.neutral} 条 ${sentiment.neutralPct}% / 看空 ${sentiment.bearish} 条 ${sentiment.bearPct}%）</td></tr>
<tr><td>多空比 / 倾向</td><td>${sentiment.bullRatio}% · ${escapeHtml(sentiment.label)}</td></tr>
</tbody></table>
${platforms ? `<table><thead><tr><th>平台</th><th>样本数</th><th>多空分布</th><th>多空比 / 补充</th></tr></thead><tbody>${platforms}</tbody></table>` : ''}`
}

function buildReportHtml(p: ReportExportPayload, forWord: boolean): string {
  const safeName = (p.title || p.code || '股票').replace(/[\\/:*?"<>|]/g, '_')
  const closeText = p.close != null ? `现价 ${Number(p.close).toFixed(2)}` : ''
  const timeText = p.createdTime ? `生成时间 ${fmtTime(p.createdTime)}` : ''
  const bodyHtml = markdownToHtml(p.content || '')
  const wordHead = forWord
    ? `<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->`
    : ''
  const pageCss = forWord
    ? `@page WordSection1 { size: 21cm 29.7cm; margin: 2cm 2cm 2cm 2cm; } div.WordSection1 { page: WordSection1; } body { margin: 0; }`
    : `body { max-width: 860px; margin: 0 auto; padding: 32px 28px 48px; background: #fff; }`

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
.summary { background: #f8fafc; border: 1px solid #e5e7eb; border-left: 4px solid #2563eb; padding: 10px 14px; border-radius: 4px; margin: 12px 0 18px; color: #374151; }
h2 { font-size: 16px; margin: 26px 0 10px; padding: 0 0 6px 10px; border-left: 4px solid #2563eb; border-bottom: 1px solid #e5e7eb; color: #111827; }
h3 { font-size: 14.5px; margin: 22px 0 8px; padding: 0 0 5px 9px; border-left: 3px solid #2563eb; border-bottom: 1px solid #e5e7eb; color: #111827; }
h4 { font-size: 13.5px; margin: 16px 0 6px; color: #111827; }
p { margin: 8px 0; text-align: justify; }
ul, ol { margin: 8px 0 8px 0; padding-left: 22px; }
li { margin: 4px 0; }
strong { color: #111827; }
code { background: #f3f4f6; padding: 1px 4px; border-radius: 3px; font-family: Consolas, Menlo, monospace; font-size: 12.5px; }
blockquote { margin: 12px 0; padding: 8px 12px; border-left: 3px solid #f59e0b; background: #fffbeb; color: #4b5563; }
hr { border: none; border-top: 1px solid #e5e7eb; margin: 20px 0; }
table { width: 100%; border-collapse: collapse; margin: 10px 0 16px; font-size: 12.5px; }
th, td { border: 1px solid #d1d5db; padding: 6px 8px; vertical-align: top; text-align: left; word-break: break-word; }
th { background: #f3f4f6; color: #111827; font-weight: 600; }
tr:nth-child(even) td { background: #fafafa; }
.up { color: #d92d20; font-weight: 600; }
.down { color: #0e9f6e; font-weight: 600; }
.tag-up { color: #d92d20; background: #fee4e2; padding: 0 4px; border-radius: 3px; }
.tag-down { color: #0e9f6e; background: #d1fae5; padding: 0 4px; border-radius: 3px; }
.footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #e5e7eb; color: #9ca3af; font-size: 11.5px; }
@media print { body { max-width: none; padding: 0; } }
</style>
</head>
<body>
<div class="${forWord ? 'WordSection1' : 'report'}">
<h1>${escapeHtml(p.title || p.code)}（${escapeHtml(p.code)}）AI 个股分析报告</h1>
<div class="sub">${[closeText, timeText, 'TradeStat AI 个股分析'].filter(Boolean).join(' · ')}</div>
${p.summary ? `<div class="summary"><strong>关键价位摘要：</strong>${inlineMd(p.summary)}</div>` : ''}
${riskTable(p.risk)}
${sentimentTable(p.sentiment)}
<h2>分析报告正文</h2>
${bodyHtml}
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
  const time = p.createdTime ? fmtTime(p.createdTime).slice(0, 10).replace(/-/g, '') : new Date().toISOString().slice(0, 10).replace(/-/g, '')
  return `${safeName}(${p.code})_AI分析报告_${time}`
}

export function downloadReportHtml(payload: ReportExportPayload): void {
  triggerDownload(`${baseFileName(payload)}.html`, buildReportHtml(payload, false), 'text/html;charset=utf-8')
}

export function downloadReportDoc(payload: ReportExportPayload): void {
  triggerDownload(`${baseFileName(payload)}.doc`, buildReportHtml(payload, true), 'application/msword;charset=utf-8')
}
