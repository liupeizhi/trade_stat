import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, RefreshCw, Sparkles, Star, Trash2 } from 'lucide-react'
import { api, type WatchlistItem } from '@/lib/api'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { StockSearch } from '@/components/StockSearch'
import { StockChartModal } from '@/components/StockChartModal'
import { StockDetailModal } from '@/components/StockDetailModal'

function fmtAmount(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(0)} 万`
  return v.toFixed(0)
}

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

/** 自选股：列表 + 实时行情，可加自选/删自选/看 K 线/新标签打开 AI 分析 */
export default function Watchlist() {
  const codeMap = useCodeMap()
  const qc = useQueryClient()
  const [chart, setChart] = useState<{ code: string; name?: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [detail, setDetail] = useState<{ code: string; name: string } | null>(null)

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['watchlist'],
    queryFn: api.watchlist,
    refetchInterval: 20_000,
    staleTime: 10_000,
  })

  const rows = data?.list ?? []

  const addStock = async (code: string) => {
    if (!code) return
    setAdding(true)
    try {
      await api.addWatch(code, lookupName(codeMap, code))
      qc.invalidateQueries({ queryKey: ['watchlist'] })
      qc.invalidateQueries({ queryKey: ['watch-status', code] })
      toast('已加入自选', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '加入失败', 'error')
    } finally {
      setAdding(false)
    }
  }

  const removeStock = async (code: string) => {
    try {
      await api.removeWatch(code)
      qc.invalidateQueries({ queryKey: ['watchlist'] })
      qc.invalidateQueries({ queryKey: ['watch-status', code] })
      toast('已移出自选', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '移出失败', 'error')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Star size={18} className="text-warning" /> 自选股
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            共 <span className="num text-secondary">{rows.length}</span> 只
            {data?.time && <span className="ml-2">· 行情 {data.time}</span>}
            <span className="ml-2">· 每 20 秒刷新</span>
          </div>
        </div>
        <div className="w-[260px]">
          <StockSearch
            value=""
            onChange={(code) => addStock(code)}
            types="GP-A,GP-A-KCB,GP-B,ETF"
            placeholder="搜索股票，选中即加入自选"
          />
        </div>
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
        >
          {isFetching ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} 刷新
        </button>
      </div>

      <Card className="p-0">
        {isLoading ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted">
            <Loader2 size={16} className="mr-2 animate-spin" /> 加载中…
          </div>
        ) : rows.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-muted">
            <Star size={26} className="text-muted/50" />
            <div>还没有自选股</div>
            <div className="text-[12px]">用上方搜索框添加，或在行情弹窗里点「加自选」</div>
          </div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[11.5px]">
              <thead className="bg-surface">
                <tr className="text-[10.5px] text-muted">
                  <th className="px-3 py-2 text-left font-normal">股票</th>
                  <th className="px-2 py-2 text-right font-normal">现价</th>
                  <th className="px-2 py-2 text-right font-normal">涨跌幅</th>
                  <th className="px-2 py-2 text-right font-normal">成交额</th>
                  <th className="px-2 py-2 text-right font-normal">换手率</th>
                  <th className="px-2 py-2 text-right font-normal">量比</th>
                  <th className="px-2 py-2 text-right font-normal">今日区间</th>
                  <th className="px-3 py-2 text-right font-normal">流通市值</th>
                  <th className="px-3 py-2 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((w: WatchlistItem) => (
                  <tr key={w.code} className="border-t border-border/40 hover:bg-elevated/20">
                    <td className="px-3 py-2">
                      <button
                        onClick={() => setChart({ code: w.code, name: w.name ?? undefined })}
                        className="text-left text-foreground hover:text-accent hover:underline"
                      >
                        {w.name || lookupName(codeMap, w.code) || w.code}
                      </button>
                      <span className="num ml-1.5 text-[10px] text-muted">{w.code}</span>
                      {w.everHeld && (
                        <span className="ml-1.5 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] text-warning" title="历史清仓或清仓时自动加入自选">
                          持有过
                        </span>
                      )}
                    </td>
                    <td className={cn('num px-2 py-2 text-right', (w.pct ?? 0) > 0 ? 'text-bull' : (w.pct ?? 0) < 0 ? 'text-bear' : 'text-foreground')}>
                      {w.price != null ? w.price.toFixed(2) : '—'}
                    </td>
                    <td className={cn('num px-2 py-2 text-right', (w.pct ?? 0) > 0 ? 'text-bull' : (w.pct ?? 0) < 0 ? 'text-bear' : 'text-muted')}>
                      {fmtPct(w.pct)}
                    </td>
                    <td className="num px-2 py-2 text-right text-secondary">{fmtAmount(w.amount)}</td>
                    <td className="num px-2 py-2 text-right text-secondary">
                      {w.turnoverRate != null ? `${w.turnoverRate.toFixed(2)}%` : '—'}
                    </td>
                    <td className="num px-2 py-2 text-right text-secondary">
                      {w.volRatio != null ? w.volRatio.toFixed(2) : '—'}
                    </td>
                    <td className="num px-2 py-2 text-right text-[10.5px] text-muted">
                      {w.low != null && w.high != null ? `${w.low.toFixed(2)} ~ ${w.high.toFixed(2)}` : '—'}
                    </td>
                    <td className="num px-3 py-2 text-right text-secondary">
                      {w.floatCap != null && w.floatCap > 0 ? `${(w.floatCap / 1e8).toFixed(1)} 亿` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-2.5">
                        {w.everHeld && (
                          <button
                            onClick={() => setDetail({ code: w.code, name: w.name || lookupName(codeMap, w.code) || w.code })}
                            className="text-[11.5px] text-accent hover:underline"
                            title="查看持有历史"
                          >
                            持有历史
                          </button>
                        )}
                        <button
                          onClick={() => setChart({ code: w.code, name: w.name ?? undefined })}
                          className="text-[11.5px] text-accent hover:underline"
                        >
                          K线
                        </button>
                        <button
                          onClick={() =>
                            window.open(`/analysis/ai?code=${encodeURIComponent(w.code)}`, '_blank', 'noopener,noreferrer')
                          }
                          className="inline-flex items-center gap-0.5 text-[11.5px] text-accent hover:underline"
                          title="在新标签页打开 AI 分析"
                        >
                          <Sparkles size={10} /> AI 分析
                        </button>
                        <button
                          onClick={() => removeStock(w.code)}
                          className="text-muted/60 transition-colors hover:text-danger"
                          title="移出自选"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {adding && <div className="text-[11px] text-muted">正在加入自选…</div>}

      {chart && <StockChartModal code={chart.code} name={chart.name} onClose={() => setChart(null)} />}
      {detail && (
        <StockDetailModal
          code={detail.code}
          name={detail.name}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  )
}
