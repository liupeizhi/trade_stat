import type { AnalysisIndustryChain, AnalysisReport, AnalysisRisk, AnalysisSentiment } from '@/lib/api'

/**
 * AI 个股分析流式客户端（NDJSON）。
 *
 * 协议与后端 StockAnalysisController 一致：
 *   {"type":"meta", close, summary, levels}
 *   {"type":"delta","content":"..."}
 *   {"type":"error","message":"..."}
 *   {"type":"done"}
 */
export interface AnalysisSources {
  profile: boolean
  financials: number
  announcements: number
  news: number
  shareholders: number
}

export type AnalyzeEvent =
  | {
      type: 'meta'
      code: string
      close: number | null
      summary: string
      levels: unknown
      risk?: AnalysisRisk
      sentiment?: AnalysisSentiment
      industryChain?: AnalysisIndustryChain
      sources?: AnalysisSources
    }
  | { type: 'delta'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done' }

export interface AnalyzeOptions {
  code: string
  focus?: string
  signal?: AbortSignal
  onEvent: (e: AnalyzeEvent) => void
  /** 流结束且没有 error 时保存报告（可返回保存结果） */
  onDone?: (meta: { content: string; summary: string; close: number | null; levels: unknown }) => Promise<void> | void
}

/**
 * 发起一次 AI 分析并逐事件回调。
 * 返回完整正文（便于调用方保存）。
 */
export async function analyzeStockStream(opts: AnalyzeOptions): Promise<string> {
  const { code, focus = '', signal, onEvent, onDone } = opts
  const res = await fetch('/api/stock_analysis/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, focus }),
    signal,
  })
  if (!res.ok) {
    throw new Error(`AI 分析请求失败（HTTP ${res.status}）`)
  }
  if (!res.body) {
    throw new Error('浏览器不支持流式响应')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let meta: { summary: string; close: number | null; levels: unknown } = {
    summary: '',
    close: null,
    levels: null,
  }
  let errored = false

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      let ev: AnalyzeEvent
      try {
        ev = JSON.parse(line) as AnalyzeEvent
      } catch {
        continue
      }
      if (ev.type === 'delta') {
        content += ev.content
        onEvent(ev)
      } else if (ev.type === 'meta') {
        meta = { summary: ev.summary ?? '', close: ev.close ?? null, levels: ev.levels }
        onEvent(ev)
      } else if (ev.type === 'error') {
        errored = true
        onEvent(ev)
      } else if (ev.type === 'done') {
        onEvent(ev)
      }
    }
  }

  if (!errored && onDone) {
    await onDone({ content, ...meta })
  }
  return content
}

/** 报告是否已存在（同股票同一天）——在页面里用来二次确认 */
export function findTodayReport(reports: AnalysisReport[], code: string): AnalysisReport | undefined {
  const today = new Date()
  const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate(),
  ).padStart(2, '0')}`
  return reports.find(
    (r) => r.code === code && typeof r.createdTime === 'string' && r.createdTime.startsWith(ymd),
  )
}
