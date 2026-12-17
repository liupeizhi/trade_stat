import { useEffect, useRef, useState } from 'react'
import { Loader2, MessageSquare, Send } from 'lucide-react'
import { MarkdownRenderer } from '@/lib/markdown/MarkdownRenderer'
import { chatWithReport, type ChatTurn } from '@/lib/stockAnalysisStream'

interface ReportChatProps {
  code: string
  name?: string
  reportContent: string
  /** 报告正文就绪（生成完成 / 查看历史报告）后才允许追问 */
  ready: boolean
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

const QUICK_QUESTIONS = [
  '这份报告的核心结论和主要风险是什么？',
  '公司在产业链上下游处于什么位置？市占率如何？',
  '关键支撑位和压力位在哪里？',
  '当前估值和财务状况怎么样？',
]

/**
 * AI 报告追问对话面板：右侧窄栏，基于当前报告内容多轮问答（流式）。
 * 由父组件通过 key 控制切换报告时重置会话。
 */
export function ReportChat({ code, name, reportContent, ready }: ReportChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  // 新消息 / 流式增量时自动滚到底
  useEffect(() => {
    const el = listRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages, sending])

  const send = async (preset?: string) => {
    const q = (preset ?? input).trim()
    if (!q || sending || !ready || !reportContent.trim()) return

    const history: ChatTurn[] = messages
      .filter((m) => m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }))
    setMessages((prev) => [...prev, { role: 'user', content: q }, { role: 'assistant', content: '' }])
    setInput('')
    setError(null)
    setSending(true)

    const controller = new AbortController()
    abortRef.current = controller
    try {
      await chatWithReport({
        code,
        name,
        reportContent,
        question: q,
        history,
        signal: controller.signal,
        onDelta: (piece) => {
          setMessages((prev) => {
            const copy = [...prev]
            const last = copy[copy.length - 1]
            if (last && last.role === 'assistant') {
              copy[copy.length - 1] = { ...last, content: last.content + piece }
            }
            return copy
          })
        },
      })
    } catch (e) {
      if (!controller.signal.aborted) {
        const msg = e instanceof Error ? e.message : '回答失败'
        setError(msg)
        setMessages((prev) => {
          const copy = [...prev]
          const last = copy[copy.length - 1]
          if (last && last.role === 'assistant' && !last.content.trim()) {
            copy.pop()
          }
          return copy
        })
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
      }
      setSending(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-2.5">
        <MessageSquare size={14} className="text-accent" />
        <span className="text-[12.5px] font-medium">报告追问</span>
        <span className="ml-auto text-[10px] text-muted">基于本报告回答</span>
      </div>

      <div
        ref={listRef}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-3 text-[12px] leading-relaxed"
      >
        {messages.length === 0 && (
          <div className="space-y-2 text-[11.5px] leading-relaxed text-muted">
            <div>可以针对报告细节直接提问，例如：</div>
            <div className="flex flex-col gap-1.5">
              {QUICK_QUESTIONS.map((q) => (
                <button
                  key={q}
                  onClick={() => send(q)}
                  disabled={!ready || sending}
                  className="rounded-input border border-border px-2 py-1.5 text-left text-[11.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {q}
                </button>
              ))}
            </div>
            {!ready && (
              <div className="text-[11px] text-warning">
                等待报告生成完成（或打开一份历史报告）后即可追问。
              </div>
            )}
          </div>
        )}

        {messages.map((m, idx) =>
          m.role === 'user' ? (
            <div
              key={idx}
              className="ml-6 whitespace-pre-wrap break-words rounded-input bg-accent/15 px-2.5 py-1.5 text-[12px] text-foreground"
            >
              {m.content}
            </div>
          ) : (
            <div
              key={idx}
              className="break-words rounded-input border border-border/60 bg-base/30 px-2.5 py-2 text-[12px]"
            >
              {m.content ? (
                <div className="report-chat-md [&_h1]:text-[13px] [&_h2]:text-[13px] [&_h3]:text-[12.5px] [&_table]:text-[10.5px]">
                  <MarkdownRenderer content={m.content} />
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
                  <Loader2 size={12} className="animate-spin" />
                  思考中…
                </div>
              )}
            </div>
          ),
        )}

        {error && (
          <div className="break-words rounded-input border border-danger/40 bg-danger/10 px-2.5 py-2 text-[11.5px] text-danger">
            {error}
          </div>
        )}
      </div>

      <div className="border-t border-border p-2.5">
        <textarea
          ref={taRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          rows={2}
          placeholder={ready ? '针对报告提问，Enter 发送，Shift+Enter 换行' : '报告生成完成后可追问…'}
          disabled={!ready}
          className="w-full resize-none rounded-input border border-border bg-elevated px-2.5 py-2 text-[12px] text-foreground outline-none transition-colors placeholder:text-muted focus:border-accent disabled:opacity-50"
        />
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted">回答基于报告内容，不构成投资建议</span>
          <button
            onClick={() => send()}
            disabled={!ready || sending || !input.trim()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-btn bg-accent px-2.5 text-[11.5px] font-medium text-white transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
            发送
          </button>
        </div>
      </div>
    </div>
  )
}
