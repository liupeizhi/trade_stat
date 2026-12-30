import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ChevronsUpDown, Loader2, RefreshCw, Sparkles, Star, Trash2 } from 'lucide-react'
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

type SortKey = 'name' | 'price' | 'pct' | 'amount' | 'turnoverRate' | 'volRatio' | 'floatCap'
type SortState = { key: SortKey; order: 'asc' | 'desc' }

/** 自选股：列表 + 实时行情，可加自选/删自选/看 K 线/新标签打开 AI 分析 */
export default function Watchlist() {
  const codeMap = useCodeMap()
  const qc = useQueryClient()
  const [chart, setChart] = useState<{ code: string; name?: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [detail, setDetail] = useState<{ code: string; name: string } | null>(null)
  const [sort, setSort] = useState<SortState | null>(null)

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['watchlist'],
    queryFn: api.watchlist,
    refetchInterval: 20_000,
    staleTime: 10_000,
  })

  const rows = data?.list ?? []
  const [tab, setTab] = useState('全部')

  const industries = useMemo(() => {
    const counts = new Map<string, number>()
    rows.forEach((r) => {
      const ind = r.industry?.trim()
      if (ind) counts.set(ind, (counts.get(ind) ?? 0) + 1)
    })
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
  }, [rows])

  const activeTab = tab === '全部' || industries.some(([name]) => name === tab) ? tab : '全部'
  const visibleRows = useMemo(
    () => (activeTab === '全部' ? rows : rows.filter((r) => (r.industry?.trim() ?? '') === activeTab)),
    [rows, activeTab],
  )

  const sortedRows = useMemo(() => {
    if (!sort) return visibleRows
    const dir = sort.order === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      let av: number | string | null | undefined
      let bv: number | string | null | undefined
      if (sort.key === 'name') {
        av = a.name || lookupName(codeMap, a.code) || a.code
        bv = b.name || lookupName(codeMap, b.code) || b.code
      } else {
        av = a[sort.key]
        bv = b[sort.key]
      }
      const aEmpty = av == null || (typeof av === 'number' && !Number.isFinite(av))
      const bEmpty = bv == null || (typeof bv === 'number' && !Number.isFinite(bv))
      if (aEmpty && bEmpty) return 0
      if (aEmpty) return 1
      if (bEmpty) return -1
      if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv, 'zh-CN') * dir
      return ((av as number) - (bv as number)) * dir
    })
  }, [visibleRows, sort, codeMap])

  const toggleSort = (key: SortKey) => {
    setSort((prev) =>
      prev?.key === key
        ? { key, order: prev.order === 'desc' ? 'asc' : 'desc' }
        : { key, order: 'desc' },
    )
  }

  const addStock = async (code: string) => {
    if (!code) return
    setAdding(true)
    try {
      await api.addWatch(code, lookupName(codeMap, code))
      qc.invalidateQueries({ queryKey: ['watchlist'] })
      qc.invalidateQueries({ queryKey: ['watch-status', code] })
      qc.invalidateQueries({ queryKey: ['watch-events', code] })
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
      qc.invalidateQueries({ queryKey: ['watch-events', code] })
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
            共 <span className="num text-secondary">{visibleRows.length}</span> 只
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

      {!isLoading && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('全部')}
            className={cn(
              'inline-flex items-center gap-1 rounded-btn border px-2.5 py-1 text-[12px] transition-colors',
              activeTab === '全部'
                ? 'border-accent/40 bg-accent/15 text-accent'
                : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
            )}
          >
            全部
            <span className="num text-[10.5px] opacity-70">{rows.length}</span>
          </button>
          {industries.map(([name, count]) => (
            <button
              key={name}
              type="button"
              onClick={() => setTab(name)}
              className={cn(
                'inline-flex items-center gap-1 rounded-btn border px-2.5 py-1 text-[12px] transition-colors',
                activeTab === name
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
              )}
            >
              {name}
              <span className="num text-[10.5px] opacity-70">{count}</span>
            </button>
          ))}
        </div>
      )}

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
                  <SortableTh label="股票" sortKey="name" sort={sort} onSort={toggleSort} align="left" />
                  <SortableTh label="现价" sortKey="price" sort={sort} onSort={toggleSort} />
                  <SortableTh label="涨跌幅" sortKey="pct" sort={sort} onSort={toggleSort} />
                  <SortableTh label="成交额" sortKey="amount" sort={sort} onSort={toggleSort} />
                  <SortableTh label="换手率" sortKey="turnoverRate" sort={sort} onSort={toggleSort} />
                  <SortableTh label="量比" sortKey="volRatio" sort={sort} onSort={toggleSort} />
                  <th className="px-2 py-2 text-right font-normal">今日区间</th>
                  <SortableTh label="流通市值" sortKey="floatCap" sort={sort} onSort={toggleSort} />
                  <th className="px-3 py-2 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((w: WatchlistItem) => (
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

function SortableTh({
  label,
  sortKey,
  sort,
  onSort,
  align = 'right',
}: {
  label: string
  sortKey: SortKey
  sort: SortState | null
  onSort: (key: SortKey) => void
  align?: 'left' | 'right'
}) {
  const active = sort?.key === sortKey
  return (
    <th className={cn('px-2 py-2 font-normal', align === 'left' ? 'text-left' : 'text-right', align === 'left' && 'pl-3')}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          'inline-flex items-center gap-0.5 transition-colors hover:text-foreground',
          active ? 'text-foreground' : 'text-muted',
          align === 'left' ? 'flex-row' : 'flex-row-reverse',
        )}
        title="点击排序"
      >
        {label}
        {active ? (
          sort?.order === 'desc' ? <ArrowDown size={10} /> : <ArrowUp size={10} />
        ) : (
          <ChevronsUpDown size={10} className="opacity-40" />
        )}
      </button>
    </th>
  )
}
