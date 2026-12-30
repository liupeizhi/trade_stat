import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CandlestickChart, Loader2, Play, ShieldAlert, Sparkles } from 'lucide-react'
import type { EChartsOption } from 'echarts'
import { api, type ChanlunBar, type ChanlunLevel, type ChanlunResult } from '@/lib/api'
import { useChartTheme } from '@/lib/colors'
import { cn } from '@/lib/cn'
import { Card } from '@/components/ui'
import { EChart } from '@/components/EChart'
import { StockSearch } from '@/components/StockSearch'

const VERDICT_STYLE: Record<string, string> = {
  买入候选: 'border-bull/50 bg-bull/10 text-bull',
  持有: 'border-warning/50 bg-warning/10 text-warning',
  '持有(警惕)': 'border-warning/50 bg-warning/10 text-warning',
  卖出减仓: 'border-bear/50 bg-bear/10 text-bear',
  '卖出/减仓': 'border-bear/50 bg-bear/10 text-bear',
  '等待观察': 'border-accent/40 bg-accent/10 text-accent',
  '等待观察(弱势)': 'border-accent/40 bg-accent/10 text-accent',
  '等待观察(反抽)': 'border-accent/40 bg-accent/10 text-accent',
}

const POS_LABEL: Record<string, string> = {
  above_zs: '中枢上方',
  in_zs: '中枢区间内',
  below_zs: '中枢下方',
}

function verdictClass(action: string): string {
  if (VERDICT_STYLE[action]) return VERDICT_STYLE[action]
  if (action.includes('买') || action.includes('持有')) return 'border-bull/50 bg-bull/10 text-bull'
  if (action.includes('卖')) return 'border-bear/50 bg-bear/10 text-bear'
  return 'border-accent/40 bg-accent/10 text-accent'
}

/** 缠论解股：确定性引擎计算笔/线段/中枢/买卖点/背驰 + 操作判定 */
export default function Chanlun() {
  const [searchParams] = useSearchParams()
  const codeParam = (searchParams.get('code') ?? '').trim()
  const [symbol, setSymbol] = useState(codeParam)

  useEffect(() => {
    if (codeParam && symbol !== codeParam) setSymbol(codeParam)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codeParam])

  const { data, isLoading, isError, error, isFetching, refetch } = useQuery({
    queryKey: ['chanlun', symbol],
    queryFn: () => api.chanlunAnalyze(symbol),
    enabled: /^\d{6}$/.test(symbol),
    staleTime: 5 * 60_000,
    retry: 1,
  })

  const runAnalyze = () => {
    if (!/^\d{6}$/.test(symbol)) return
    void refetch()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <CandlestickChart size={18} className="text-accent" /> 缠论解股
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            自动画笔 / 线段 / 中枢 / 三类买卖点 / 背驰 · 日-周近似缠论 · 规则信号，不荐股
          </div>
        </div>
        <div className="w-[260px]">
          <StockSearch
            value={symbol}
            onChange={(c) => setSymbol(c)}
            types="GP-A,GP-A-KCB,GP-B,ETF"
            placeholder="输入代码、名称或拼音首字母"
          />
        </div>
        <button
          onClick={runAnalyze}
          disabled={!/^\d{6}$/.test(symbol) || isFetching}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-accent/40 bg-accent/15 px-3 text-[12.5px] font-medium text-accent transition-colors hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isFetching ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          开始解股
        </button>
      </div>

      {!symbol || !/^\d{6}$/.test(symbol) ? (
        <Card className="flex h-48 flex-col items-center justify-center gap-2 text-sm text-muted">
          <CandlestickChart size={26} className="text-muted/50" />
          <div>选择一只股票，开始缠论结构解股</div>
          <div className="text-[12px]">基于日K（前复权）与周线近似：自动画出笔、线段、中枢、买卖点，并给出失效价位</div>
        </Card>
      ) : isLoading ? (
        <Card className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-muted">
          <Loader2 size={20} className="animate-spin text-accent" />
          <div>正在计算缠论结构…</div>
        </Card>
      ) : isError ? (
        <Card className="flex h-56 flex-col items-center justify-center gap-2 text-sm">
          <div className="text-bear">缠论分析失败</div>
          <div className="text-[12px] text-muted">{error instanceof Error ? error.message : '请稍后重试'}</div>
        </Card>
      ) : data ? (
        <ChanlunResultView data={data} />
      ) : null}
    </div>
  )
}

function ChanlunResultView({ data }: { data: ChanlunResult }) {
  const { result } = data
  const { verdict, day, week, summary, invalidations, signals, caveats, ma } = result
  const fresh = signals?.fresh_bsp ?? []
  const lastZs = day.zs?.length ? day.zs[day.zs.length - 1] : null
  const lastBi = day.bi?.length ? day.bi[day.bi.length - 1] : null

  return (
    <div className="flex flex-col gap-4">
      {/* 操作判定 */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold">{data.name || data.code}</span>
          <span className="num text-[12px] text-muted">{data.code}</span>
          <span className="num text-[11px] text-muted">{data.symbol}</span>
          {data.asof && <span className="num text-[11px] text-muted">· 截至 {data.asof}</span>}
          <span className="text-[11px] text-muted">· 共 {data.totalBars} 根日K</span>
          <span
            className={cn(
              'ml-auto inline-flex items-center gap-1 rounded-btn border px-2.5 py-1 text-[12.5px] font-semibold',
              verdictClass(verdict.action),
            )}
          >
            {verdict.action}
          </span>
        </div>
        <div className="mt-3 rounded-input border border-border bg-base/30 px-3 py-2.5 text-[12.5px] leading-relaxed text-secondary">
          {summary.verdict}
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
          <div className="rounded-input border border-border/70 bg-elevated/30 px-3 py-2">
            <div className="text-[11px] text-muted">持仓者</div>
            <div className="mt-0.5 text-[12.5px] leading-relaxed text-foreground">{verdict.for_holder}</div>
          </div>
          <div className="rounded-input border border-border/70 bg-elevated/30 px-3 py-2">
            <div className="text-[11px] text-muted">空仓者</div>
            <div className="mt-0.5 text-[12.5px] leading-relaxed text-foreground">{verdict.for_watcher}</div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 lg:grid-cols-2">
          {verdict.watch && verdict.watch.length > 0 && (
            <div className="rounded-input border border-warning/25 bg-warning/5 px-3 py-2">
              <div className="text-[11px] font-medium text-warning">观察条件</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-secondary">
                {verdict.watch.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          {invalidations && invalidations.length > 0 && (
            <div className="rounded-input border border-bear/25 bg-bear/5 px-3 py-2">
              <div className="text-[11px] font-medium text-bear">失效条件</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-secondary">
                {invalidations.map((iv, i) => (
                  <li key={i}>
                    {iv.bsp.d} {iv.bsp.bs === 'B' ? '买' : '卖'}
                    {iv.bsp.type}：{iv.invalidation?.rule ?? '—'}
                    {iv.invalidation?.px != null && (
                      <span className="num ml-1 font-medium text-foreground">¥{iv.invalidation.px}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {signals?.actionable_date && (
          <div className="mt-2 text-[11px] text-muted">{signals.actionable_date}</div>
        )}
      </Card>

      {/* 摘要 + 指标 */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <Card className="p-3 xl:col-span-2">
          <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium">
            <Sparkles size={13} className="text-accent" /> 结构摘要
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <SummaryBlock label="日线结构" text={summary.day} />
            <SummaryBlock label="周线结构" text={summary.week} />
            <SummaryBlock label="均线系统" text={summary.ma ?? '—'} />
            <SummaryBlock label="信号" text={summary.signal} />
          </div>
        </Card>
        <Card className="p-3">
          <div className="mb-2 text-[12.5px] font-medium">关键结构</div>
          <div className="grid grid-cols-2 gap-2 text-[12px]">
            <KeyValue
              label="最近中枢"
              value={lastZs ? `${lastZs.zd} ~ ${lastZs.zg}` : '—'}
              sub={lastZs ? `${lastZs.b} ~ ${lastZs.e}` : undefined}
            />
            <KeyValue
              label="现价位置"
              value={day.pos_vs_last_zs ? POS_LABEL[day.pos_vs_last_zs] ?? day.pos_vs_last_zs : '—'}
              sub={lastZs ? `ZG ${lastZs.zg} / ZD ${lastZs.zd}` : undefined}
            />
            <KeyValue
              label="最近一笔"
              value={lastBi ? `${lastBi.dir === 'UP' ? '向上' : '向下'} ${lastBi.bv} → ${lastBi.ev}` : '—'}
              sub={lastBi ? `${lastBi.b} → ${lastBi.e}${lastBi.sure ? '' : ' · 未确认'}` : undefined}
            />
            <KeyValue
              label="新鲜买卖点"
              value={fresh.length ? `${fresh.length} 个候选` : '无'}
              sub={fresh.map((b) => `${b.d.slice(5)} ${b.bs}${b.type}`).join(' / ') || undefined}
            />
          </div>
          {ma?.values && (
            <div className="mt-2 grid grid-cols-4 gap-1.5 text-[11px]">
              {[5, 10, 20, 60].map((n) => (
                <div key={n} className="rounded bg-elevated/50 px-1.5 py-1 text-center">
                  <div className="text-[10px] text-muted">MA{n}</div>
                  <div className="num text-foreground">
                    {ma.values[`ma${n}`] == null ? '—' : Number(ma.values[`ma${n}`]).toFixed(2)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* K 线结构图 */}
      <Card className="p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2 px-1">
          <span className="text-[12.5px] font-medium">缠论结构图（日线 · 最近 {data.bars.length} 根K）</span>
          <span className="text-[11px] text-muted">
            <span className="text-[#F79009]">━</span> 笔 · <span className="text-accent">□</span> 中枢 ·{' '}
            <span className="text-bull">B</span> 买点 / <span className="text-bear">S</span> 卖点（? 表示未确认）
          </span>
        </div>
        <ChanlunChart bars={data.bars} level={day} />
      </Card>

      {/* 周日结构 & 口径 */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card className="p-3">
          <div className="mb-2 text-[12.5px] font-medium">周线结构背景</div>
          <div className="space-y-1.5 text-[12px] text-secondary">
            <div>{summary.week}</div>
            {week.zs?.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {week.zs.slice(-3).map((z, i) => (
                  <span key={`${z.b}-${i}`} className="rounded bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                    周中枢 [{z.zd}, {z.zg}]
                  </span>
                ))}
              </div>
            )}
            {signals.week_day_confluence?.length > 0 && (
              <div className="text-[11.5px] text-warning">
                周-日同向共振 {signals.week_day_confluence.length} 处
              </div>
            )}
          </div>
        </Card>
        <Card className="p-3">
          <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium">
            <ShieldAlert size={13} className="text-warning" /> 口径与边界
          </div>
          <ul className="list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-muted">
            {(caveats ?? []).map((c, i) => (
              <li key={i}>{c}</li>
            ))}
            <li>本页面仅展示确定性缠论结构与规则判定，不构成任何投资建议。</li>
          </ul>
        </Card>
      </div>
    </div>
  )
}

function SummaryBlock({ label, text }: { label: string; text?: string }) {
  return (
    <div className="rounded-input border border-border/60 bg-elevated/25 px-2.5 py-2">
      <div className="text-[10.5px] text-muted">{label}</div>
      <div className="mt-0.5 text-[12px] leading-relaxed text-secondary">{text || '—'}</div>
    </div>
  )
}

function KeyValue({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-input border border-border/60 bg-elevated/25 px-2.5 py-2">
      <div className="text-[10.5px] text-muted">{label}</div>
      <div className="num mt-0.5 text-[12px] font-medium text-foreground">{value}</div>
      {sub && <div className="mt-0.5 truncate text-[10px] text-muted" title={sub}>{sub}</div>}
    </div>
  )
}

/** 日K + 均线 + 笔 + 中枢 + 买卖点 */
function ChanlunChart({ bars, level }: { bars: ChanlunBar[]; level: ChanlunLevel }) {
  const palette = useChartTheme()
  const option = useMemo<EChartsOption>(() => {
    const dates = bars.map((b) => b.date)
    const dateSet = new Set(dates)
    const candles = bars.map((b) => [b.open, b.close, b.low, b.high])
    const volumes = bars.map((b, i) => [i, b.volume ?? 0, b.close >= b.open ? 1 : -1])

    const calcMa = (n: number) => {
      const out: Array<number | null> = []
      for (let i = 0; i < bars.length; i++) {
        if (i < n - 1) {
          out.push(null)
          continue
        }
        let sum = 0
        for (let j = 0; j < n; j++) sum += bars[i - j].close
        out.push(Number((sum / n).toFixed(2)))
      }
      return out
    }

    // 笔：把每笔起止点按日期映射到 K 线序列，connectNulls 连成折线
    const biMap = new Map<string, number>()
    ;(level.bi ?? []).forEach((bi) => {
      if (dateSet.has(bi.b)) biMap.set(bi.b, bi.bv)
      if (dateSet.has(bi.e)) biMap.set(bi.e, bi.ev)
    })
    const biData = dates.map((d) => (biMap.has(d) ? biMap.get(d)! : null))

    const maColors = [palette.series[0], palette.series[1], palette.series[2], palette.series[5]]
    const mas = [5, 10, 20, 60]

    // 中枢区间（markArea）
    const zsAreas: Array<Array<Record<string, unknown>>> = []
    ;(level.zs ?? []).forEach((z) => {
      if (!dateSet.has(z.b) || !dateSet.has(z.e)) return
      zsAreas.push([
        { xAxis: z.b, yAxis: z.zd, itemStyle: { color: 'rgba(59,130,246,0.10)', borderColor: palette.accent, borderWidth: 1 } },
        { xAxis: z.e, yAxis: z.zg },
      ])
    })

    // 买卖点标记
    const bspData = (level.bsp ?? [])
      .filter((b) => dateSet.has(b.d))
      .map((b) => ({
        name: `${b.bs}${b.type}`,
        value: [b.d, b.px],
        symbol: b.bs === 'B' ? 'triangle' : 'diamond',
        symbolSize: 10,
        itemStyle: { color: b.bs === 'B' ? palette.up : palette.down, borderColor: '#fff', borderWidth: 1 },
        label: {
          show: true,
          position: (b.bs === 'B' ? 'bottom' : 'top') as 'bottom' | 'top',
          distance: 4,
          formatter: `${b.bs}${b.type}${b.sure ? '' : '?'}`,
          color: b.bs === 'B' ? palette.up : palette.down,
          fontSize: 10,
          fontWeight: 'bold' as const,
        },
      }))

    return {
      animation: false,
      backgroundColor: 'transparent',
      legend: {
        top: 0,
        left: 8,
        itemWidth: 12,
        itemHeight: 6,
        textStyle: { color: palette.text, fontSize: 10 },
        data: [...mas.map((n) => `MA${n}`), '笔'],
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
        backgroundColor: palette.axis,
        borderColor: palette.axis,
        textStyle: { color: palette.text, fontSize: 11 },
      },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [
        { left: 58, right: 18, top: 30, height: '58%' },
        { left: 58, right: 18, top: '74%', height: '14%' },
      ],
      xAxis: [
        {
          type: 'category',
          data: dates,
          boundaryGap: true,
          axisLine: { lineStyle: { color: palette.axis } },
          axisLabel: { color: palette.text, fontSize: 10 },
          axisTick: { show: false },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: dates,
          boundaryGap: true,
          axisLine: { lineStyle: { color: palette.axis } },
          axisLabel: { show: false },
          axisTick: { show: false },
        },
      ],
      yAxis: [
        {
          scale: true,
          splitLine: { lineStyle: { color: palette.splitLine } },
          axisLabel: { color: palette.text, fontSize: 10 },
        },
        {
          gridIndex: 1,
          splitLine: { show: false },
          axisLabel: { show: false },
        },
      ],
      dataZoom: [
        { type: 'inside', xAxisIndex: [0, 1], start: 35, end: 100 },
        { type: 'slider', xAxisIndex: [0, 1], bottom: 2, height: 14, borderColor: palette.axis, textStyle: { color: palette.text, fontSize: 9 }, start: 35, end: 100 },
      ],
      series: [
        {
          name: '日K',
          type: 'candlestick',
          data: candles,
          itemStyle: {
            color: palette.up,
            color0: palette.down,
            borderColor: palette.up,
            borderColor0: palette.down,
          },
          markArea: zsAreas.length
            ? {
                silent: true,
                label: { show: false },
                data: zsAreas as never,
              }
            : undefined,
        },
        ...mas.map((n, idx) => ({
          name: `MA${n}`,
          type: 'line' as const,
          data: calcMa(n),
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1, color: maColors[idx], opacity: 0.75 },
          itemStyle: { color: maColors[idx] },
        })),
        {
          name: '笔',
          type: 'line' as const,
          data: biData,
          connectNulls: true,
          showSymbol: true,
          symbol: 'circle',
          symbolSize: 4,
          lineStyle: { width: 1.8, color: '#F79009' },
          itemStyle: { color: '#F79009' },
          z: 5,
        },
        {
          name: '买卖点',
          type: 'scatter' as const,
          data: bspData,
          z: 10,
        },
        {
          name: '成交量',
          type: 'bar' as const,
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: volumes.map((v) => ({
            value: [v[0], v[1]],
            itemStyle: { color: v[2] >= 0 ? palette.up : palette.down, opacity: 0.55 },
          })),
        },
      ],
    }
  }, [bars, level, palette])

  if (!bars.length) {
    return <div className="flex h-64 items-center justify-center text-sm text-muted">暂无K线数据</div>
  }
  return <EChart option={option} height={560} />
}
