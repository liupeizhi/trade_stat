import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api, type HistoryPosition, type TradeDetail } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoney, fmtMoneyComma, profitColorClass } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Search } from 'lucide-react'
import { Card } from '@/components/ui'
import { KLineModal } from '@/components/KLineModal'
import { cn } from '@/lib/cn'

/**
 * 个股分析：只看已经清过仓的股票。
 *
 * 上方下拉选择股票，下面三块：
 *  1. 概览：清仓次数 / 累计盈亏 / 持股总时长 / 交易次数
 *  2. 清仓记录：每一轮的起止日期、时长、收支、盈亏
 *  3. 交易记录：该股全部成交明细
 */
export default function StockAnalysis() {
  const codeMap = useCodeMap()
  const [code, setCode] = useState('')
  /** 下拉搜索：输入代码或名称过滤，失焦自动收起 */
  const [query, setQuery] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  /** 查看某一轮清仓的 K 线（带买卖点） */
  const [klineTarget, setKlineTarget] = useState<HistoryPosition | null>(null)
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

  const tradesQuery = useQuery({
    queryKey: QK.tradeDetails({
      results: 500,
      page: 1,
      pageSize: 500,
      pageNo: 1,
      code,
      field: 'tradeTime',
      order: 'desc',
    }),
    queryFn: () =>
      api.tradeDetails({
        results: 500,
        page: 1,
        pageSize: 500,
        pageNo: 1,
        code,
        field: 'tradeTime',
        order: 'desc',
      }),
    enabled: !!code,
    staleTime: 60_000,
  })
  const trades: TradeDetail[] = tradesQuery.data?.data ?? []

  const stats = useMemo(() => {
    const totalProfit = clears.reduce((s, c) => s + (c.profit ?? 0), 0)
    const holdDays = clears.reduce((s, c) => s + (c.holdDays ?? 0), 0)
    const tradeCount = Number(tradesQuery.data?.total ?? trades.length)
    return { clears: clears.length, totalProfit, holdDays, tradeCount }
  }, [clears, tradesQuery.data, trades.length])

  const selectedName = code ? lookupName(codeMap, code) || code : ''

  const filteredStocks = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return clearedStocks
    return clearedStocks.filter((s) => {
      const name = (lookupName(codeMap, s.code) || '').toLowerCase()
      return s.code.includes(q) || name.includes(q)
    })
  }, [clearedStocks, query, codeMap])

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
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Metric label="清仓次数" value={`${stats.clears} 次`} />
            <Metric
              label="总盈亏"
              value={fmtMoneyComma(stats.totalProfit)}
              tone={stats.totalProfit}
            />
            <Metric label="持股总时长" value={`${stats.holdDays} 天`} />
            <Metric label="交易次数" value={`${stats.tradeCount} 次`} />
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
                          <button
                            onClick={() => setKlineTarget(c)}
                            className="whitespace-nowrap text-[12px] text-accent transition-colors hover:underline"
                          >
                            查看K线
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {/* 交易记录 */}
          <Card
            className="p-4"
            title={`${selectedName} 交易记录`}
            extra={<span className="text-[12px] text-muted">共 {stats.tradeCount} 笔（最新在前）</span>}
          >
            <div className="mt-1 max-h-[560px] overflow-auto">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-border text-[12px] text-muted">
                    <th className="py-1.5 font-medium">时间</th>
                    <th className="py-1.5 font-medium">方向</th>
                    <th className="py-1.5 text-right font-medium">价格</th>
                    <th className="py-1.5 text-right font-medium">数量</th>
                    <th className="py-1.5 text-right font-medium">成交额</th>
                    <th className="py-1.5 text-right font-medium">佣金</th>
                    <th className="py-1.5 text-right font-medium">税费</th>
                    <th className="py-1.5 text-right font-medium">过户费</th>
                    <th className="py-1.5 font-medium">周期</th>
                  </tr>
                </thead>
                <tbody>
                  {tradesQuery.isLoading && trades.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-sm text-muted">加载中…</td>
                    </tr>
                  ) : trades.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-sm text-muted">没有交易记录</td>
                    </tr>
                  ) : (
                    trades.map((t) => (
                      <tr key={t.id} className="border-b border-border/50 last:border-0">
                        <td className="num py-2 text-[13px]">{t.tradeTime}</td>
                        <td className={cn('py-2 text-[13px]', t.opt ? 'text-bull' : 'text-bear')}>
                          {t.opt ? '买入' : '卖出'}
                        </td>
                        <td className="num py-2 text-right text-[13px]">{t.price.toFixed(2)}</td>
                        <td className="num py-2 text-right text-[13px]">{t.vol}</td>
                        <td className="num py-2 text-right text-[13px]">{fmtMoney(t.price * t.vol)}</td>
                        <td className="num py-2 text-right text-[13px] text-secondary">{fmtFee(t.commission)}</td>
                        <td className="num py-2 text-right text-[13px] text-secondary">{fmtFee(t.tax)}</td>
                        <td className="num py-2 text-right text-[13px] text-secondary">{fmtFee(t.transFee)}</td>
                        <td className="num py-2 text-[12px] text-muted">{t.term ?? '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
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
const fmtFee = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2))
