import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { EChartsOption } from 'echarts'
import { ChevronDown, ChevronUp, RefreshCw, Users } from 'lucide-react'
import { api, type ShareholderPeriod } from '@/lib/api'
import { useChartTheme } from '@/lib/colors'
import { Card } from '@/components/ui'
import { EChart } from '@/components/EChart'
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
 * 股东人数：柱状图（股东户数）+ 折线（股价），覆盖东财能查到的全部统计期。
 * 数据与 AI 分析共用 /stock_analysis/fundamentals（服务端缓存 30 分钟）。
 */
export function ShareholderPanel({ code }: ShareholderPanelProps) {
  const palette = useChartTheme()
  const qc = useQueryClient()
  const [showTable, setShowTable] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['stock-fundamentals', code],
    queryFn: () => api.stockFundamentals(code),
    enabled: !!code,
    staleTime: 10 * 60_000,
  })

  const rows: ShareholderPeriod[] = data?.shareholders ?? []
  const latest = rows[0]
  // 图表按时间升序
  const asc = useMemo(() => [...rows].reverse(), [rows])
  const earliest = rows[rows.length - 1]
  const totalChange =
    latest?.holders != null && earliest?.holders != null && earliest.holders > 0
      ? (latest.holders / earliest.holders - 1) * 100
      : null
  const upPeriods = rows.filter((r) => (r.changeRatio ?? 0) > 0).length
  const downPeriods = rows.filter((r) => (r.changeRatio ?? 0) < 0).length

  const option = useMemo<EChartsOption>(() => {
    const dates = asc.map((r) => r.period)
    const holders = asc.map((r) => r.holders)
    const prices = asc.map((r) => r.price)
    return {
      animation: false,
      backgroundColor: 'transparent',
      legend: {
        data: ['股东户数', '股价'],
        top: 0,
        right: 8,
        itemWidth: 10,
        itemHeight: 8,
        textStyle: { color: palette.text, fontSize: 10.5 },
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
        backgroundColor: palette.axis,
        borderColor: palette.axis,
        textStyle: { color: '#fff', fontSize: 11 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? (params as Array<Record<string, unknown>>) : []
          if (!list.length) return ''
          const idx = Number(list[0].dataIndex)
          const r = asc[idx]
          if (!r) return ''
          return [
            `<div style="font-size:11px;opacity:.75">${r.period}</div>`,
            `<div>股东户数 <b>${fmtInt(r.holders)}</b></div>`,
            `<div>环比 <span style="color:${(r.changeRatio ?? 0) > 0 ? '#F79009' : '#12B76A'}">${fmtPct(r.changeRatio)}</span></div>`,
            `<div>股价 <b>${r.price != null ? r.price.toFixed(2) : '—'}</b></div>`,
            `<div style="opacity:.75">户均持股 ${fmtInt(r.avgShares)} 股 · 户均市值 ${fmtWan(r.avgAmount)} 万</div>`,
          ].join('')
        },
      },
      grid: { left: 54, right: 54, top: 26, bottom: 40 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: palette.axis } },
        axisTick: { show: false },
        axisLabel: {
          color: palette.text,
          fontSize: 10,
          formatter: (v: string) => v.slice(0, 7),
        },
        splitLine: { show: false },
      },
      yAxis: [
        {
          type: 'value',
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: palette.text,
            fontSize: 10,
            formatter: (v: number) => (Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(0)}万` : String(v)),
          },
          splitLine: { lineStyle: { color: palette.splitLine } },
        },
        {
          type: 'value',
          scale: true,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: palette.text, fontSize: 10 },
          splitLine: { show: false },
        },
      ],
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        {
          type: 'slider',
          start: 0,
          end: 100,
          bottom: 4,
          height: 14,
          backgroundColor: 'transparent',
          borderColor: palette.axis,
          fillerColor: 'rgba(59,130,246,0.12)',
          handleStyle: { color: palette.accent },
          textStyle: { color: palette.text, fontSize: 9 },
        },
      ],
      series: [
        {
          name: '股东户数',
          type: 'bar',
          data: holders,
          barMaxWidth: 12,
          itemStyle: { color: palette.series[0], opacity: 0.7 },
        },
        {
          name: '股价',
          type: 'line',
          yAxisIndex: 1,
          data: prices,
          showSymbol: false,
          lineStyle: { width: 1.3, color: palette.series[2] },
          itemStyle: { color: palette.series[2] },
        },
      ],
    }
  }, [asc, palette])

  const range = earliest && latest ? `${earliest.period} ~ ${latest.period}` : ''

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
        {rows.length > 1 && (
          <span className="ml-auto flex items-center gap-3 text-[10.5px] text-muted">
            <span className="num">共 {rows.length} 期 · {range}</span>
            {totalChange != null && (
              <span>
                区间
                <span className={cn('num ml-1', changeClass(totalChange))}>{fmtPct(totalChange)}</span>
              </span>
            )}
            <span>
              增加 <span className="num text-warning">{upPeriods}</span> 期 / 减少{' '}
              <span className="num text-bull">{downPeriods}</span> 期
            </span>
            <button
              onClick={async () => {
                setRefreshing(true)
                try {
                  const fresh = await api.stockFundamentals(code, true)
                  qc.setQueryData(['stock-fundamentals', code], fresh)
                } finally {
                  setRefreshing(false)
                }
              }}
              title="重新抓取股东户数"
              className="inline-flex items-center gap-0.5 rounded-btn border border-border px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-foreground"
            >
              <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
              刷新
            </button>
            <button
              onClick={() => setShowTable((v) => !v)}
              className="inline-flex items-center gap-0.5 rounded-btn border border-border px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-foreground"
            >
              {showTable ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              明细
            </button>
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="flex h-24 items-center justify-center text-[12px] text-muted">加载中…</div>
      ) : isError ? (
        <div className="px-3 py-8 text-center text-[12px] text-muted">
          股东人数数据获取失败，稍后重试
        </div>
      ) : rows.length === 0 ? (
        <div className="px-3 py-8 text-center text-[12px] leading-relaxed text-muted">
          东方财富未收录该标的的股东户数
          <div className="mt-0.5 text-[11px]">ETF / 指数 / 部分新股不披露股东户数，个股通常按 10 日或定期披露</div>
          <button
            onClick={async () => {
              setRefreshing(true)
              try {
                const fresh = await api.stockFundamentals(code, true)
                qc.setQueryData(['stock-fundamentals', code], fresh)
              } finally {
                setRefreshing(false)
              }
            }}
            className="mt-2 inline-flex items-center gap-1 rounded-btn border border-border px-2 py-1 text-[11px] transition-colors hover:bg-elevated hover:text-foreground"
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
            重新抓取
          </button>
        </div>
      ) : (
        <>
          <div className="px-1 pt-1">
            <EChart option={option} height={240} />
          </div>

          {showTable && (
            <div className="max-h-[320px] overflow-auto border-t border-border/60">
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
        </>
      )}

      <div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted">
        柱状：股东户数（左轴）｜折线：股价（右轴）；户数增加通常意味着筹码分散，减少意味着集中。数据来源东方财富，口径以公告为准。
      </div>
    </Card>
  )
}
