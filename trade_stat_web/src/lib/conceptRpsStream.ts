/** 概念 RPS 轮动 AI 分析（NDJSON 流）。 */
export type RpsEvent =
  | { type: 'meta'; summary?: string }
  | { type: 'delta'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done' }

export async function streamRpsAnalyze(opts: {
  days: number
  focus?: string
  signal?: AbortSignal
  kind?: 'concept' | 'industry'
  onEvent: (e: RpsEvent) => void
}): Promise<void> {
  const path = opts.kind === 'industry' ? '/api/industry_analysis/rps/analyze' : '/api/concept_analysis/rps/analyze'
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ days: opts.days, focus: opts.focus ?? '' }),
    signal: opts.signal,
  })
  if (!res.ok) throw new Error(`AI 轮动分析失败（HTTP ${res.status}）`)
  if (!res.body) throw new Error('浏览器不支持流式响应')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      let ev: RpsEvent
      try {
        ev = JSON.parse(line) as RpsEvent
      } catch {
        continue
      }
      opts.onEvent(ev)
      if (ev.type === 'error') return
    }
  }
}
