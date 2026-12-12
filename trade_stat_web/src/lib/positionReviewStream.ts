/**
 * 清仓交易 AI 复盘流式客户端（NDJSON）。
 *
 * 协议与后端 PositionReviewController 一致：
 *   {"type":"meta", ...} / {"type":"delta","content":"..."} / {"type":"error"} / {"type":"done"}
 */
export interface ReviewMeta {
  code: string
  name: string
  term: string
  profit: number | null
  profitRate: number | null
  /** 最大持仓市值（收益率分母） */
  peakMarketValue?: number | null
  holdDays: number | null
  tradeCount: number | null
  totalScore: number | null
}

export type ReviewEvent =
  | ({ type: 'meta' } & ReviewMeta)
  | { type: 'delta'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done' }

export interface StreamReviewOptions {
  code: string
  term: string
  signal?: AbortSignal
  onEvent: (e: ReviewEvent) => void
}

/** 发起一次清仓复盘，逐事件回调；返回完整正文 */
export async function streamPositionReview(opts: StreamReviewOptions): Promise<string> {
  const { code, term, signal, onEvent } = opts
  const res = await fetch('/api/position/review/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, term }),
    signal,
  })
  if (!res.ok) {
    throw new Error(`AI 复盘请求失败（HTTP ${res.status}）`)
  }
  if (!res.body) {
    throw new Error('浏览器不支持流式响应')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      let ev: ReviewEvent
      try {
        ev = JSON.parse(line) as ReviewEvent
      } catch {
        continue
      }
      if (ev.type === 'delta') {
        content += ev.content
      }
      onEvent(ev)
    }
  }
  return content
}
