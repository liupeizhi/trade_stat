import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api, type HistoryPosition } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoney, fmtMoneyComma, profitColorClass } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Search } from 'lucide-react'
import { Card } from '@/components/ui'
import { KLineModal } from '@/components/KLineModal'
import { OperationRecordsDrawer } from '@/components/OperationRecordsDrawer'
import { cn } from '@/lib/cn'

/**
 * 个股分析：只看已经清过仓的股票。
 *
 * 上方下拉选择股票，下面三块：
 *  1. 概览：清仓次数 / 累计盈亏 / 持股总时长 / 交易次数
 *  2. 清仓记录：每一轮的起止日期、时长、收支、盈亏（行尾可看该轮操作记录 / K 线）
 */
export default function StockAnalysis() {
  const codeMap = useCodeMap()
  const [code, setCode] = useState('')
  /** 下拉搜索：输入代码或名称过滤，失焦自动收起 */
  const [query, setQuery] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  /** 查看某一轮清仓的 K 线（带买卖点） */
  const [klineTarget, setKlineTarget] = useState<HistoryPosition | null>(null)
  /** 查看某一轮清仓的操作记录 */
  const [recordsTarget, setRecordsTarget] = useState<HistoryPosition | null>(null)
  const pickerRef = useRef<HTMLDivElement>(null)

  // 已清仓股票清单：拉一次全部清仓记录，按代码去重（保留最近一次清仓时间用于排序）
  const clearedQuery = useQuery({
    queryKey: ['history-codes'],
    queryFn: () => api.historyPositions({ pageSize: 2000, pageNo: 1, field: 'closeTime', order: 'desc' }),
    staleTime: 5 * 60_000,
  })

  const clearedStocks = useMemo(() => {
    const seen = new Map<string, string>()
    for (const h of clearedQuery.data?.data ?? []) {
      if (!seen.has(h.code)) seen.set(h.code, h.closeTime ?? '')
    }
    return [...seen.entries()]
      .map(([c, closeTime]) => ({ code: c, closeTime }))
      .sort((a, b) => b.closeTime.localeCompare(a.closeTime))
  }, [clearedQuery.data])

  // 默认选中最近清仓的一只
  useEffect(() => {
    if (!code && clearedStocks.length) setCode(clearedStocks[0].code)
  }, [clearedStocks, code])

  const clearsQuery = useQuery({
    queryKey: ['stock-clears', code],
    queryFn: () => api.historyPositions({ code, pageSize: 200, pageNo: 1, field: 'closeTime', order: 'desc' }),
    enabled: !!code,
    staleTime: 60_000,
  })
  const clears: HistoryPosition[] = clearsQuery.data?.data ?? []

  // 只要总笔数：pageSize=1，避免为了一个数字拉几百行明细
  const tradesQuery = useQuery({
    queryKey: QK.tradeDetails({
      results: 1,
      page: 1,
      pageSize: 1,
      pageNo: 1,
      code,
      field: 'tradeTime',
      order: 'desc',
    }),
    queryFn: () =>
      api.tradeDetails({
        results: 1,
        page: 1,
        pageSize: 1,
        pageNo: 1,
        code,
        field: 'tradeTime',
        order: 'desc',
      }),
    enabled: !!code,
    staleTime: 60_000,
  })

  // 交易费用 / 佣金：来自 /profit/stock_stats（一次拉全量，缓存 60 秒）
  const statsQuery = useQuery({
    queryKey: QK.stockStats,
    queryFn: api.stockStats,
    enabled: !!code,
    staleTime: 60_000,
  })
  const stockStat = useMemo(
    () => (statsQuery.data ?? []).find((s) => s.code === code),
    [statsQuery.data, code],
  )

  const stats = useMemo(() => {
    const totalProfit = clears.reduce((s, c) => s + (c.profit ?? 0), 0)
    const holdDays = clears.reduce((s, c) => s + (c.holdDays ?? 0), 0)
    const tradeCount = Number(tradesQuery.data?.total ?? 0)
    return { clears: clears.length, totalProfit, holdDays, tradeCount }
  }, [clears, tradesQuery.data])

  const selectedName = code ? lookupName(codeMap, code) || code : ''

  // 输入防抖：服务端 suggest 支持拼音首字母（jlkj → 锦浪科技），本地只做兜底
  const [suggestKeyword, setSuggestKeyword] = useState('')
  useEffect(() => {
    const t = window.setTimeout(() => setSuggestKeyword(query.trim()), 200)
    return () => window.clearTimeout(t)
  }, [query])

  const suggestQuery = useQuery({
    queryKey: QK.suggestStocks(suggestKeyword, 50),
    queryFn: () => api.suggestStocks(suggestKeyword, 50),
    enabled: pickerOpen && suggestKeyword.length > 0,
    staleTime: 60_000,
  })

  const filteredStocks = useMemo(() => {
    const q = query.trim()
    if (!q) return clearedStocks
    const allowed = new Set(clearedStocks.map((s) => s.code))
    const seen = new Set<string>()
    const out: Array<{ code: string; closeTime: string }> = []
    // 1) 服务端匹配结果（支持拼音首字母），只保留已清仓的
    for (const r of suggestQuery.data ?? []) {
      if (allowed.has(r.code) && !seen.has(r.code)) {
        seen.add(r.code)
        out.push({ code: r.code, closeTime: '' })
      }
    }
    // 2) 本地兜底：代码 / 名称包含
    const lower = q.toLowerCase()
    for (const s of clearedStocks) {
      if (seen.has(s.code)) continue
      const name = (lookupName(codeMap, s.code) || '').toLowerCase()
      if (s.code.includes(q) || name.includes(lower)) {
        seen.add(s.code)
        out.push(s)
      }
    }
    return out
  }, [clearedStocks, query, suggestQuery.data, codeMap])

  const pickStock = (c: string) => {
    setCode(c)
    setQuery('')
    setPickerOpen(false)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-lg font-semibold">个股分析</h1>
        <div ref={pickerRef} className="relative w-[280px]">
          <div className="flex h-8 items-center gap-2 rounded-input border border-border bg-elevated px-2.5 transition-colors focus-within:border-accent">
            <Search size={13} className="shrink-0 text-muted" />
            <input
              type="search"
              name="stock-analysis-search"
              autoComplete="off"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="none"
              value={pickerOpen ? query : code ? `${lookupName(codeMap, code) || code} ${code}` : ''}
              onChange={(e) => {
                setQuery(e.target.value)
                setPickerOpen(true)
              }}
              onFocus={() => {
                setQuery('')
                setPickerOpen(true)
              }}
              onBlur={() => window.setTimeout(() => setPickerOpen(false), 160)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setPickerOpen(false)
                  ;(e.target as HTMLInputElement).blur()
                }
                if (e.key === 'Enter' && filteredStocks.length > 0) {
                  pickStock(filteredStocks[0].code)
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
              placeholder="输入代码或名称搜索已清仓股票"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted"
            />
          </div>

          {pickerOpen && (
            <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-card border border-border bg-surface shadow-xl">
              <div className="max-h-72 overflow-y-auto py-1">
                {filteredStocks.length === 0 ? (
                  <div className="px-3 py-2 text-[12px] text-muted">
                    {clearedStocks.length === 0 ? '暂无已清仓股票' : '无匹配标的'}
                  </div>
                ) : (
                  filteredStocks.map((s) => (
                    <button
                      key={s.code}
                      onMouseDown={() => {
                        pickStock(s.code)
                        ;(document.activeElement as HTMLElement | null)?.blur()
                      }}
                      className={cn(
                        'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-elevated',
                        code === s.code && 'bg-accent/10',
                      )}
                    >
                      <span className="num w-14 shrink-0 text-secondary">{s.code}</span>
                      <span className="truncate">{lookupName(codeMap, s.code) || s.code}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {!code ? (
        <Card className="flex h-40 items-center justify-center text-sm text-muted">
          还没有清仓过的股票
        </Card>
      ) : (
        <>
          {/* 概览 */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Metric label="清仓次数" value={`${stats.clears} 次`} />
            <Metric
              label="总盈亏"
              value={fmtMoneyComma(stats.totalProfit)}
              tone={stats.totalProfit}
            />
            <Metric label="持股总时长" value={`${stats.holdDays} 天`} />
            <Metric label="交易次数" value={`${stats.tradeCount} 次`} />
            <Metric label="总印花税" value={stockStat ? fmtMoneyComma(stockStat.tax) : '—'} />
            <Metric label="佣金费用" value={stockStat ? fmtMoneyComma(stockStat.commission) : '—'} />
          </div>

          {/* 清仓记录 */}
          <Card className="p-4" title={`${selectedName} 清仓记录`}>
            <div className="mt-1 overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border text-[12px] text-muted">
                    <th className="py-1.5 font-medium">序号</th>
                    <th className="py-1.5 font-medium">开仓时间</th>
                    <th className="py-1.5 font-medium">清仓时间</th>
                    <th className="py-1.5 text-right font-medium">时长</th>
                    <th className="py-1.5 text-right font-medium">总支出</th>
                    <th className="py-1.5 text-right font-medium">总收入</th>
                    <th className="py-1.5 text-right font-medium">盈亏</th>
                    <th className="py-1.5 text-right font-medium">收益率</th>
                    <th className="py-1.5 text-right font-medium">评分</th>
                    <th className="py-1.5 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {clearsQuery.isLoading && clears.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-sm text-muted">加载中…</td>
                    </tr>
                  ) : clears.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-sm text-muted">没有清仓记录</td>
                    </tr>
                  ) : (
                    clears.map((c, i) => (
                      <tr key={`${c.term ?? c.closeTime}-${i}`} className="border-b border-border/50 last:border-0">
                        <td className="num py-2 text-[13px] text-muted">{clears.length - i}</td>
                        <td className="num py-2 text-[13px]">{fmtDay(c.openTime)}</td>
                        <td className="num py-2 text-[13px]">{fmtDay(c.closeTime)}</td>
                        <td className="num py-2 text-right text-[13px]">{c.holdDays} 天</td>
                        <td className="num py-2 text-right text-[13px]">{fmtMoney(c.expend)}</td>
                        <td className="num py-2 text-right text-[13px]">{fmtMoney(c.income)}</td>
                        <td className={cn('num py-2 text-right text-[13px] font-medium', profitColorClass(c.profit))}>
                          {fmtMoney(c.profit)}
                        </td>
                        <td className={cn('num py-2 text-right text-[13px]', profitColorClass(c.profit))}>
                          {(c.profitRate * 100).toFixed(2)}%
                        </td>
                        <td className="num py-2 text-right text-[13px] text-secondary">
                          {c.score != null ? c.score.toFixed(1) : '—'}
                        </td>
                        <td className="py-2 text-right">
                          <div className="flex items-center justify-end gap-3">
                            <button
                              onClick={() => setRecordsTarget(c)}
                              className="whitespace-nowrap text-[12px] text-accent transition-colors hover:underline"
                            >
                              操作记录
                            </button>
                            <button
                              onClick={() => setKlineTarget(c)}
                              className="whitespace-nowrap text-[12px] text-accent transition-colors hover:underline"
                            >
                              查看K线
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>

        </>
      )}

      {/* 某一轮清仓的操作记录 */}
      {recordsTarget && (
        <OperationRecordsDrawer
          open
          code={recordsTarget.code}
          startTime={recordsTarget.openTime}
          endTime={recordsTarget.closeTime ?? undefined}
          onClose={() => setRecordsTarget(null)}
        />
      )}

      {/* 某一轮清仓的 K 线（含买卖点） */}
      {klineTarget && (
        <KLineModal
          code={klineTarget.code}
          name={lookupName(codeMap, klineTarget.code) || klineTarget.code}
          start={dayjs(klineTarget.openTime).format('YYYY-MM-DD')}
          end={dayjs(klineTarget.closeTime ?? undefined).format('YYYY-MM-DD')}
          pointsSource={{
            type: 'range',
            start: dayjs(klineTarget.openTime).format('YYYY-MM-DD'),
            end: dayjs(klineTarget.closeTime ?? undefined).format('YYYY-MM-DD'),
            term: dayjs(klineTarget.openTime).format('YYYY-MM-DD'),
          }}
          onClose={() => setKlineTarget(null)}
        />
      )}
    </div>
  )
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return (
    <div className="rounded-card border border-border bg-surface p-4">
      <div className="mb-1 text-[12px] text-muted">{label}</div>
      <div className={cn('num text-[18px] font-semibold', tone != null && profitColorClass(tone))}>
        {value}
      </div>
    </div>
  )
}

const fmtDay = (s: string | null | undefined) => (s ? dayjs(s).format('YYYY-MM-DD') : '—')
