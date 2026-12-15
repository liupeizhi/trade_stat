import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, MessageSquare, RefreshCw, ThumbsDown, ThumbsUp } from 'lucide-react'
import { api, type AnalysisSentiment, type SentimentPost } from '@/lib/api'
import { Card } from '@/components/ui'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'

function fmtInt(v: number | string | null | undefined): string {
  if (v == null) return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`
  return Math.round(n).toLocaleString('zh-CN')
}

const SENTIMENT_LABEL: Record<string, { label: string; cls: string }> = {
  bull: { label: '看多', cls: 'bg-bull/15 text-bull' },
  bear: { label: '看空', cls: 'bg-bear/15 text-bear' },
  neutral: { label: '中性', cls: 'bg-elevated text-muted' },
}

function labelTone(label?: string): string {
  if (!label) return 'bg-elevated text-muted'
  if (label.includes('多')) return 'bg-bull/15 text-bull'
  if (label.includes('空')) return 'bg-bear/15 text-bear'
  return 'bg-elevated text-muted'
}

/**
 * 舆情分析：东方财富股吧 + 新浪股吧近期帖子标题，按关键词统计多空比例。
 * 数据来自 /stock_analysis/sentiment（服务端缓存 5 分钟）。
 */
export function SentimentPanel({ code }: { code: string }) {
  const qc = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['stock-sentiment', code],
    queryFn: () => api.stockSentiment(code),
    enabled: !!code,
    staleTime: 5 * 60_000,
  })

  const refresh = async () => {
    setRefreshing(true)
    try {
      const fresh = await api.stockSentiment(code, true)
      qc.setQueryData(['stock-sentiment', code], fresh)
      toast('舆情数据已刷新', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '刷新失败', 'error')
    } finally {
      setRefreshing(false)
    }
  }

  const s: AnalysisSentiment | undefined = data
  const samples: SentimentPost[] = s?.samples ?? []
  const bullKeywords = s?.keywords?.bullish ?? []
  const bearKeywords = s?.keywords?.bearish ?? []

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <MessageSquare size={14} className="text-accent" />
        <span className="text-[12.5px] font-medium">舆情分析</span>
        <span className="text-[11px] text-muted">东方财富股吧 + 新浪股吧 + 腾讯自选股</span>
        {s && s.total > 0 && (
          <>
            <span className={cn('rounded-full px-2 py-0.5 text-[10.5px] font-medium', labelTone(s.label))}>
              {s.label} · 多空比 {s.bullRatio}%
            </span>
            <span className="text-[11px] text-muted">
              共 <span className="num text-secondary">{s.total}</span> 条
            </span>
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          {s?.updatedAt && <span className="num text-[10.5px] text-muted">{s.updatedAt}</span>}
          <button
            onClick={refresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1 rounded-btn border border-border px-2 py-0.5 text-[11px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} /> 刷新
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex h-32 items-center justify-center text-[12px] text-muted">正在抓取股吧评论…</div>
      ) : isError ? (
        <div className="flex h-32 items-center justify-center text-[12px] text-bear">舆情数据加载失败</div>
      ) : !s || s.total === 0 ? (
        <div className="flex h-32 flex-col items-center justify-center gap-1 text-[12px] text-muted">
          <div>暂未抓取到股吧评论</div>
          <div className="text-[11px]">可能是接口受限或该股票暂无讨论，可点「刷新」重试</div>
        </div>
      ) : (
        <div className="p-3">
          {/* 多空总览 */}
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_300px]">
            <div>
              <div className="flex h-3 overflow-hidden rounded-full bg-elevated">
                <div className="bg-bull/80" style={{ width: `${s.bullPct}%` }} title={`看多 ${s.bullPct}%`} />
                <div className="bg-muted/50" style={{ width: `${s.neutralPct}%` }} title={`中性 ${s.neutralPct}%`} />
                <div className="bg-bear/80" style={{ width: `${s.bearPct}%` }} title={`看空 ${s.bearPct}%`} />
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-[11.5px]">
                <div className="rounded-input bg-bull/8 px-2 py-1.5 text-bull">
                  <div className="flex items-center gap-1 text-[10.5px]">
                    <ThumbsUp size={11} /> 看多
                  </div>
                  <div className="num mt-0.5 text-[16px] font-semibold leading-none">
                    {s.bullish}
                    <span className="ml-1 text-[10.5px] font-normal opacity-80">{s.bullPct}%</span>
                  </div>
                </div>
                <div className="rounded-input bg-elevated/60 px-2 py-1.5 text-muted">
                  <div className="text-[10.5px]">中性</div>
                  <div className="num mt-0.5 text-[16px] font-semibold leading-none text-foreground">
                    {s.neutral}
                    <span className="ml-1 text-[10.5px] font-normal text-muted">{s.neutralPct}%</span>
                  </div>
                </div>
                <div className="rounded-input bg-bear/8 px-2 py-1.5 text-bear">
                  <div className="flex items-center gap-1 text-[10.5px]">
                    <ThumbsDown size={11} /> 看空
                  </div>
                  <div className="num mt-0.5 text-[16px] font-semibold leading-none">
                    {s.bearish}
                    <span className="ml-1 text-[10.5px] font-normal opacity-80">{s.bearPct}%</span>
                  </div>
                </div>
              </div>
              <div className="mt-1.5 text-[10.5px] text-muted">
                多空比 = 看多 ÷（看多 + 看空）= <span className="num text-secondary">{s.bullRatio}%</span>（{s.label}）；
                中性帖不计入多空比
              </div>
            </div>

            {/* 平台拆分 */}
            <div className="space-y-1.5">
              {(s.platforms ?? []).map((p) => (
                <div key={p.key} className="rounded-input border border-border/60 bg-base/20 px-2.5 py-1.5 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="w-[86px] shrink-0 text-secondary">{p.name}</span>
                    {p.available ? (
                      <>
                        <span className="num text-muted">{p.count} 条</span>
                        <span className="ml-auto flex items-center gap-2">
                          <span className="num text-bull">多 {p.bullish ?? 0}</span>
                          <span className="num text-bear">空 {p.bearish ?? 0}</span>
                          <span className="num text-muted">{p.bullRatio ?? 50}%</span>
                        </span>
                      </>
                    ) : (
                      <span className="text-muted">{p.message ?? '暂无数据'}</span>
                    )}
                  </div>
                  {p.votesBull != null && (
                    <div className="mt-1 flex items-center gap-2 border-t border-border/40 pt-1 text-[10px] text-muted">
                      <span>官方多空投票{p.voteSection ? `（${p.voteSection}）` : ''}</span>
                      <span className="num text-bull">看多 {fmtInt(p.votesBull)}</span>
                      <span className="num text-bear">看空 {fmtInt(p.votesBear)}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* 关键词 */}
          {(bullKeywords.length > 0 || bearKeywords.length > 0) && (
            <div className="mt-3 space-y-1.5 border-t border-border/60 pt-2.5 text-[11px]">
              {bullKeywords.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-muted">高频看多词</span>
                  {bullKeywords.map((k) => (
                    <span key={k.word} className="rounded bg-bull/10 px-1.5 py-0.5 text-bull">
                      {k.word} <span className="num opacity-70">{k.count}</span>
                    </span>
                  ))}
                </div>
              )}
              {bearKeywords.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-muted">高频看空词</span>
                  {bearKeywords.map((k) => (
                    <span key={k.word} className="rounded bg-bear/10 px-1.5 py-0.5 text-bear">
                      {k.word} <span className="num opacity-70">{k.count}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 代表性帖子 */}
          {samples.length > 0 && (
            <div className="mt-3 border-t border-border/60 pt-2.5">
              <div className="mb-1.5 flex items-center gap-2 text-[11px] text-muted">
                <span>代表性评论</span>
                <span>多平台精选 · 按发布时间倒序 · {samples.length} 条</span>
              </div>
              <div className="space-y-1">
                {samples.map((post, idx) => {
                  const meta = SENTIMENT_LABEL[post.sentiment] ?? SENTIMENT_LABEL.neutral
                  return (
                    <div
                      key={`${post.platform}-${idx}`}
                      className="grid grid-cols-[40px_1fr_auto] items-center gap-2 rounded-md border border-border/30 bg-elevated/25 px-2 py-1.5 text-[11.5px]"
                    >
                      <span className={cn('rounded px-1 py-0.5 text-center text-[10px] font-medium', meta.cls)}>
                        {meta.label}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-foreground" title={post.title}>
                          {post.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted">
                          <span>{post.platformName}</span>
                          {post.author && <span>@{post.author}</span>}
                          <span className="num inline-flex items-center gap-1 text-muted">
                            <Clock size={9} />
                            发布时间 {post.time ?? '—'}
                          </span>
                        </div>
                      </div>
                      <div className="num text-right text-[10px] text-muted">
                        <div>阅 {fmtInt(post.clicks)}</div>
                        <div>评 {fmtInt(post.replies)}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
