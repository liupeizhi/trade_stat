import { useQuery } from '@tanstack/react-query'
import { Users } from 'lucide-react'
import { api, type ShareholderPeriod } from '@/lib/api'
import { Card } from '@/components/ui'
import { cn } from '@/lib/cn'

function fmtInt(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return Math.round(v).toLocaleString('zh-CN')
}

function fmtPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

/** 元 → 万元 */
function fmtWan(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return (v / 10000).toFixed(2)
}

function changeClass(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v === 0) return 'text-muted'
  // 户数增加 = 筹码分散（偏警示），户数减少 = 筹码集中
  return v > 0 ? 'text-warning' : 'text-bull'
}

export interface ShareholderPanelProps {
  code: string
}

/**
 * 股东人数（近 10 期）：户数、环比、户均持股与户均持股市值。
 * 数据与 AI 分析共用 /stock_analysis/fundamentals（服务端缓存 30 分钟）。
 */
export function ShareholderPanel({ code }: ShareholderPanelProps) {
  const { data, isLoading } = useQuery({
    queryKey: ['stock-fundamentals', code],
    queryFn: () => api.stockFundamentals(code),
    enabled: !!code,
    staleTime: 10 * 60_000,
  })

  const rows: ShareholderPeriod[] = data?.shareholders ?? []
  const latest = rows[0]
  const earliest = rows[rows.length - 1]
  const totalChange =
    latest?.holders != null && earliest?.holders != null && earliest.holders > 0
      ? (latest.holders / earliest.holders - 1) * 100
      : null
  const upPeriods = rows.filter((r) => (r.changeRatio ?? 0) > 0).length
  const downPeriods = rows.filter((r) => (r.changeRatio ?? 0) < 0).length

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <Users size={14} className="text-accent" />
        <span className="text-[12.5px] font-medium">股东人数</span>
        {latest && (
          <>
            <span className="num text-[12.5px] text-foreground">{fmtInt(latest.holders)}</span>
            <span className={cn('num text-[11.5px]', changeClass(latest.changeRatio))}>
              {fmtPct(latest.changeRatio)}
            </span>
            {latest.focus && (
              <span className="rounded-btn border border-border px-1.5 py-0.5 text-[10.5px] text-muted">
                {latest.focus}
              </span>
            )}
            <span className="num text-[10.5px] text-muted">{latest.period}</span>
          </>
        )}
        {rows.length > 1 && totalChange != null && (
          <span className="ml-auto text-[10.5px] text-muted">
            近 {rows.length} 期
            <span className={cn('num ml-1', changeClass(totalChange))}>{fmtPct(totalChange)}</span>
            <span className="ml-2">
              增加 <span className="num text-warning">{upPeriods}</span> 期 / 减少{' '}
              <span className="num text-bull">{downPeriods}</span> 期
            </span>
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="flex h-24 items-center justify-center text-[12px] text-muted">加载中…</div>
      ) : rows.length === 0 ? (
        <div className="px-3 py-8 text-center text-[12px] text-muted">暂无股东人数数据</div>
      ) : (
        <div className="max-h-[320px] overflow-auto">
          <table className="w-full text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="text-[10.5px] text-muted">
                <th className="px-3 py-1.5 text-left font-normal">统计期</th>
                <th className="px-2 py-1.5 text-right font-normal">股东户数</th>
                <th className="px-2 py-1.5 text-right font-normal">环比</th>
                <th className="px-2 py-1.5 text-right font-normal">户均持股</th>
                <th className="px-2 py-1.5 text-right font-normal">户均市值(万)</th>
                <th className="px-3 py-1.5 text-right font-normal">股价</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.period} className="border-t border-border/40">
                  <td className="num px-3 py-1.5 text-secondary">{r.period}</td>
                  <td className="num px-2 py-1.5 text-right text-foreground">{fmtInt(r.holders)}</td>
                  <td className={cn('num px-2 py-1.5 text-right', changeClass(r.changeRatio))}>
                    {fmtPct(r.changeRatio)}
                  </td>
                  <td className="num px-2 py-1.5 text-right text-secondary">{fmtInt(r.avgShares)}</td>
                  <td className="num px-2 py-1.5 text-right text-secondary">{fmtWan(r.avgAmount)}</td>
                  <td className="num px-3 py-1.5 text-right text-secondary">
                    {r.price != null ? r.price.toFixed(2) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted">
        股东户数增加通常意味着筹码分散，减少意味着集中；数据来源东方财富，报告期口径以公告为准。
      </div>
    </Card>
  )
}
