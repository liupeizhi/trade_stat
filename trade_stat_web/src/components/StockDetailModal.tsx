import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoneyComma, profitColorClass } from '@/lib/format'
import { Modal } from '@/components/Modal'
import { cn } from '@/lib/cn'

/**
 * 点股票柱后弹出：该股的个股分析信息（清仓次数/总盈亏/持股时长/交易次数 + 清仓记录）。
 */
export function StockDetailModal({
  code,
  name,
  tradeCount,
  onClose,
}: {
  code: string
  name: string
  tradeCount?: number
  onClose: () => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['stock-detail-clears', code],
    queryFn: () => api.historyPositions({ code, pageSize: 200, pageNo: 1, field: 'closeTime', order: 'desc' }),
    staleTime: 60_000,
  })
  const clears = data?.data ?? []
  const totalProfit = clears.reduce((s, c) => s + (c.profit ?? 0), 0)
  const holdDays = clears.reduce((s, c) => s + (c.holdDays ?? 0), 0)

  const statsQuery = useQuery({
    queryKey: QK.stockStats,
    queryFn: api.stockStats,
    staleTime: 60_000,
  })
  const stat = (statsQuery.data ?? []).find((s) => s.code === code)

  return (
    <Modal
      onClose={onClose}
      ariaLabel={`${name} 个股分析`}
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[92vw] max-w-[1000px] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-baseline gap-2 text-sm font-medium">
          {name}
          <span className="num text-[12px] font-normal text-secondary">{code}</span>
          <span className="text-[12px] font-normal text-muted">个股分析</span>
        </div>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          ✕
        </button>
      </div>

      <div className="p-4">
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <MiniStat label="清仓次数" value={`${clears.length} 次`} />
          <MiniStat label="总盈亏" value={fmtMoneyComma(totalProfit)} tone={totalProfit} />
          <MiniStat label="持股总时长" value={`${holdDays} 天`} />
          <MiniStat label="交易次数" value={tradeCount != null ? `${tradeCount} 次` : '—'} />
          <MiniStat label="总印花税" value={stat ? fmtMoneyComma(stat.tax) : '—'} />
          <MiniStat label="佣金费用" value={stat ? fmtMoneyComma(stat.commission) : '—'} />
        </div>

        {isLoading && clears.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted">加载中…</div>
        ) : clears.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted">该股票暂无清仓记录</div>
        ) : (
          <div className="max-h-[52vh] overflow-y-auto">
            <table className="w-full text-left">
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-border text-[12px] text-muted">
                  <th className="py-1.5 font-medium">序号</th>
                  <th className="py-1.5 font-medium">开仓时间</th>
                  <th className="py-1.5 font-medium">清仓时间</th>
                  <th className="py-1.5 text-right font-medium">时长</th>
                  <th className="py-1.5 text-right font-medium">总支出</th>
                  <th className="py-1.5 text-right font-medium">总收入</th>
                  <th className="py-1.5 text-right font-medium">盈亏</th>
                  <th className="py-1.5 text-right font-medium">收益率</th>
                </tr>
              </thead>
              <tbody>
                {clears.map((c, i) => (
                  <tr key={`${c.term ?? c.closeTime}-${i}`} className="border-b border-border/50 last:border-0">
                    <td className="num py-2 text-[13px] text-muted">{clears.length - i}</td>
                    <td className="num py-2 text-[13px]">{dayjs(c.openTime).format('YYYY-MM-DD')}</td>
                    <td className="num py-2 text-[13px]">{dayjs(c.closeTime ?? undefined).format('YYYY-MM-DD')}</td>
                    <td className="num py-2 text-right text-[13px]">{c.holdDays} 天</td>
                    <td className="num py-2 text-right text-[13px]">{fmtMoneyComma(c.expend)}</td>
                    <td className="num py-2 text-right text-[13px]">{fmtMoneyComma(c.income)}</td>
                    <td className={cn('num py-2 text-right text-[13px] font-medium', profitColorClass(c.profit))}>
                      {fmtMoneyComma(c.profit)}
                    </td>
                    <td className={cn('num py-2 text-right text-[13px]', profitColorClass(c.profit))}>
                      {(c.profitRate * 100).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}

function MiniStat({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return (
    <div className="rounded-input border border-border bg-base/30 px-3 py-2">
      <div className="mb-0.5 text-[11.5px] text-muted">{label}</div>
      <div className={cn('num text-[15px] font-semibold', tone != null && profitColorClass(tone))}>{value}</div>
    </div>
  )
}

