import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, MessageSquare, ShieldAlert, TrendingUp } from 'lucide-react'
import { api, type AnalysisRisk, type AnalysisSentiment, type PriceLevel } from '@/lib/api'
import { EChart } from '@/components/EChart'
import { useChartTheme } from '@/lib/colors'
import { cn } from '@/lib/cn'
import { buildFinancialOption, buildPriceOption, buildSentimentOption } from '@/lib/reportChartOptions'

export interface ReportVisualsProps {
  code: string
  /** 报告生成时的关键价位（levelsJson 或 meta.levels） */
  levels?: Record<string, PriceLevel[]> | null
  risk?: AnalysisRisk | null
  sentiment?: AnalysisSentiment | null
}

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function tone(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v === 0) return 'text-muted'
  return v > 0 ? 'text-bull' : 'text-bear'
}

function ChartCard({
  title,
  icon,
  hint,
  className,
  children,
}: {
  title: string
  icon: React.ReactNode
  hint?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('rounded-input border border-border/60 bg-base/20 p-2.5', className)}>
      <div className="mb-1 flex items-center gap-1.5">
        {icon}
        <span className="text-[11.5px] font-medium text-secondary">{title}</span>
        {hint && <span className="ml-auto truncate text-[10px] text-muted">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

/**
 * AI 报告顶部可视化：近半年走势 + 关键价位、舆情多空环形图、排雷概览 KPI、财务趋势。
 */
export function ReportVisuals({ code, levels, risk, sentiment }: ReportVisualsProps) {
  const palette = useChartTheme()

  const levelsQuery = useQuery({
    queryKey: ['report-levels', code],
    queryFn: () => api.stockLevels(code, 130),
    enabled: !!code,
    staleTime: 5 * 60_000,
  })
  const fundQuery = useQuery({
    queryKey: ['stock-fundamentals', code],
    queryFn: () => api.stockFundamentals(code),
    enabled: !!code,
    staleTime: 10 * 60_000,
  })

  const hasPrice = (levelsQuery.data?.bars?.length ?? 0) > 1
  const financials = fundQuery.data?.financials ?? []
  const hasFin = financials.length > 0
  const hasSent = !!sentiment && (sentiment.total ?? 0) > 0
  const hasRisk = !!risk && (risk.windowDays ?? 0) > 0

  const priceOption = useMemo(
    () => buildPriceOption(levelsQuery.data, levels, palette),
    [levelsQuery.data, levels, palette],
  )
  const sentimentOption = useMemo(
    () => (sentiment ? buildSentimentOption(sentiment, palette) : {}),
    [sentiment, palette],
  )
  const finOption = useMemo(
    () => buildFinancialOption(financials, palette),
    [financials, palette],
  )

  if (!hasPrice && !hasFin && !hasSent && !hasRisk) {
    return null
  }

  return (
    <div className="mb-5 space-y-3">
      {(hasPrice || hasSent) && (
        <div className="grid gap-3 lg:grid-cols-3">
          {hasPrice && (
            <ChartCard
              title="近半年走势与关键价位"
              icon={<TrendingUp size={13} className="text-accent" />}
              hint="收盘 / MA20 / MA60 · 虚线为支撑压力"
              className={hasSent ? 'lg:col-span-2' : 'lg:col-span-3'}
            >
              <EChart option={priceOption} height={212} />
            </ChartCard>
          )}
          {hasSent && sentiment && (
            <ChartCard
              title="舆情多空比例"
              icon={<MessageSquare size={13} className="text-accent" />}
              hint={`${sentiment.total} 条`}
              className={hasPrice ? '' : 'lg:col-span-3'}
            >
              <div className="relative">
                <EChart option={sentimentOption} height={176} />
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <div className="num text-[20px] font-semibold leading-none text-foreground">
                    {sentiment.bullRatio}%
                  </div>
                  <div className="mt-1 text-[10.5px] text-muted">多空比 · {sentiment.label}</div>
                </div>
              </div>
              <div className="mt-1 flex items-center justify-center gap-3 text-[10.5px]">
                <span className="text-bull">看多 {sentiment.bullish}</span>
                <span className="text-muted">中性 {sentiment.neutral}</span>
                <span className="text-bear">看空 {sentiment.bearish}</span>
              </div>
              {(sentiment.platforms ?? []).length > 0 && (
                <div className="mt-1.5 flex flex-wrap justify-center gap-x-2 gap-y-0.5 text-[9.5px] text-muted">
                  {(sentiment.platforms ?? []).map((p) => (
                    <span key={p.key}>
                      {p.name.replace('股吧', '')} {p.available ? p.count : '—'}
                    </span>
                  ))}
                </div>
              )}
            </ChartCard>
          )}
        </div>
      )}

      {(hasRisk || hasFin) && (
        <div className="grid gap-3 lg:grid-cols-3">
          {hasRisk && risk && (
            <ChartCard
              title="排雷概览"
              icon={<ShieldAlert size={13} className="text-accent" />}
              hint={risk.broken ? '已破位' : '未破位'}
              className={hasFin ? '' : 'lg:col-span-3'}
            >
              <div className="grid grid-cols-2 gap-1.5">
                <RiskKpi label="半年涨跌" value={fmtPct(risk.halfYearChangePct)} tone={tone(risk.halfYearChangePct)} />
                <RiskKpi label="最大回撤" value={fmtPct(risk.maxDrawdownPct)} tone="text-bear" />
                <RiskKpi
                  label="±5% 波动次数"
                  value={`${risk.bigMoveDays ?? 0} 次`}
                  sub={`涨 ${risk.bigUpDays ?? 0} / 跌 ${risk.bigDownDays ?? 0} · 均振幅 ${risk.avgAmplitude == null ? '—' : `${Number(risk.avgAmplitude).toFixed(2)}%`}`}
                />
                <RiskKpi
                  label="总市值"
                  value={risk.totalMv == null ? '—' : `${Number(risk.totalMv).toFixed(1)} 亿`}
                  tone={risk.microCap ? 'text-warning' : undefined}
                  sub={risk.capClass ?? undefined}
                />
                <RiskKpi
                  label="价格破位"
                  value={risk.broken ? '已破位' : '未破位'}
                  tone={risk.broken ? 'text-bear' : 'text-bull'}
                  sub={risk.breakSignals?.length ? `${risk.breakSignals.length} 项信号` : '无破位信号'}
                />
                <RiskKpi
                  label="利空命中"
                  value={`${risk.negativeCount ?? 0} 条`}
                  tone={(risk.negativeCount ?? 0) > 0 ? 'text-warning' : 'text-bull'}
                  sub={`±5% 涨停约 ${risk.limitUpDays ?? 0} 天`}
                />
              </div>
            </ChartCard>
          )}
          {hasFin && (
            <ChartCard
              title="财务趋势（最近 4 期）"
              icon={<BarChart3 size={13} className="text-accent" />}
              hint="营收 / 归母净利 / 净利同比"
              className={hasRisk ? 'lg:col-span-2' : 'lg:col-span-3'}
            >
              <EChart option={finOption} height={184} />
            </ChartCard>
          )}
        </div>
      )}
    </div>
  )
}

function RiskKpi({
  label,
  value,
  tone: valueTone,
  sub,
}: {
  label: string
  value: string
  tone?: string
  sub?: string
}) {
  return (
    <div className="rounded-input bg-elevated/40 px-2 py-1.5">
      <div className="text-[9.5px] text-muted">{label}</div>
      <div className={cn('num mt-0.5 text-[13px] font-semibold leading-none', valueTone ?? 'text-foreground')}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[9px] text-muted">{sub}</div>}
    </div>
  )
}
