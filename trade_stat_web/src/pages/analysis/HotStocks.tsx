import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowLeftRight, ArrowUp, ExternalLink, Flame, Loader2, RefreshCw } from 'lucide-react'
import { api, type HotStockCompareItem, type HotStockItem } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Card } from '@/components/ui'
import { StockChartModal } from '@/components/StockChartModal'
import { Modal } from '@/components/Modal'

function fmtPct(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function pctTone(v?: number | null): string {
  if (v == null || !Number.isFinite(v) || v === 0) return 'text-muted'
  return v > 0 ? 'text-bull' : 'text-bear'
}

function rankBadge(rank: number): string {
  if (rank === 1) return 'bg-warning/20 text-warning'
  if (rank === 2) return 'bg-muted/25 text-foreground'
  if (rank === 3) return 'bg-warning/10 text-warning/90'
  return 'text-muted'
}

/**
 * 人气热股：分平台展示各平台热股榜 Top 100（东财 / 同花顺 / 百度 / 财联社 / 腾讯自选股 / 新浪财经）。
 * 点击股票打开 K 线弹窗，可新标签打开 AI 分析。
 */
export default function HotStocks() {
  const [platform, setPlatform] = useState('eastmoney')
  const [forceTick, setForceTick] = useState(0)
  const [chart, setChart] = useState<{ code: string; name?: string } | null>(null)
  const [compareTarget, setCompareTarget] = useState<{ code: string; name?: string } | null>(null)

  const platformsQuery = useQuery({
    queryKey: ['hot-stock-platforms'],
    queryFn: api.hotStockPlatforms,
    staleTime: 60 * 60_000,
  })
  const platforms = platformsQuery.data ?? []
  const current = platforms.find((p) => p.key === platform)

  const { data, isLoading, isFetching, isError, error } = useQuery({
    queryKey: ['hot-stock', platform, forceTick],
    queryFn: () => api.hotStocks(platform, forceTick > 0),
    enabled: platforms.length > 0,
    staleTime: 45_000,
    retry: 1,
  })

  const items = data?.items ?? []
  const hasRankChg = useMemo(() => items.some((it) => it.rankChg != null && it.rankChg !== 0), [items])
  const heatLabel = data?.heatLabel || current?.heatLabel || '热度'

  const selectPlatform = (key: string) => {
    setPlatform(key)
    setForceTick(0)
  }

  const sourceText =
    data?.source === 'live'
      ? '实时抓取'
      : data?.source === 'cache'
        ? '缓存'
        : data?.source === 'snapshot'
          ? '历史快照兜底'
          : ''

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Flame size={18} className="text-bull" /> 人气热股
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            各平台热股榜 Top 100 · 行情每 60 秒缓存 · 每日 15:35 归档快照
          </div>
        </div>
        <button
          onClick={() => setForceTick((v) => v + 1)}
          disabled={isFetching}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
        >
          {isFetching ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} 刷新
        </button>
      </div>

      {/* 平台标签页 */}
      <div className="flex flex-wrap items-center gap-1.5">
        {platformsQuery.isLoading ? (
          <div className="py-1 text-[12px] text-muted">加载平台列表…</div>
        ) : (
          platforms.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => selectPlatform(p.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-btn border px-3 py-1.5 text-[12.5px] transition-colors',
                platform === p.key
                  ? 'border-accent/50 bg-accent/15 text-accent'
                  : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
              )}
              title={p.description}
            >
              {p.name}
            </button>
          ))
        )}
      </div>

      <Card className="p-0">
        {current && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2 text-[12px]">
            <span className="font-medium text-foreground">{current.name}</span>
            <span className="text-muted">{current.description}</span>
            {data && (
              <span className="ml-auto text-[11px] text-muted">
                {data.day}
                {data.updatedTime ? ` ${data.updatedTime}` : ''} · {sourceText} · 共{' '}
                <span className="num text-secondary">{items.length}</span> 只
              </span>
            )}
          </div>
        )}
        {data?.error && (
          <div className="border-b border-warning/25 bg-warning/10 px-3 py-1.5 text-[11.5px] text-warning">
            {data.error}
          </div>
        )}

        {isLoading || platformsQuery.isLoading ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted">
            <Loader2 size={16} className="mr-2 animate-spin" /> 正在抓取平台热股榜…
          </div>
        ) : isError ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-bear">
            <div>热股榜加载失败</div>
            <div className="text-[12px] text-muted">{error instanceof Error ? error.message : '请稍后重试'}</div>
          </div>
        ) : items.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-muted">
            <Flame size={26} className="text-muted/40" />
            <div>暂无热股数据</div>
            <div className="text-[12px]">可能是盘前接口重置，稍后点击刷新重试</div>
          </div>
        ) : (
          <div className="max-h-[calc(100vh-260px)] overflow-auto">
            <table className="w-full min-w-[980px] text-[12px]">
              <thead className="sticky top-0 z-10 bg-surface text-[11px] text-muted">
                <tr className="border-b border-border/60">
                  <th className="w-12 px-3 py-2 text-left font-normal">排名</th>
                  <th className="px-2 py-2 text-left font-normal">股票 / 题材</th>
                  <th className="px-2 py-2 text-right font-normal">现价</th>
                  <th className="px-2 py-2 text-right font-normal">涨跌幅</th>
                  <th className="px-2 py-2 text-right font-normal">{heatLabel}</th>
                  {hasRankChg && <th className="px-2 py-2 text-right font-normal">排名变化</th>}
                  <th className="px-2 py-2 text-left font-normal">所属板块 / 行业</th>
                  <th className="px-3 py-2 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <HotRow
                    key={`${it.code}-${it.rank}`}
                    item={it}
                    hasRankChg={hasRankChg}
                    onOpen={() => setChart({ code: it.code, name: it.name ?? undefined })}
                    onCompare={() => setCompareTarget({ code: it.code, name: it.name ?? undefined })}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {chart && <StockChartModal code={chart.code} name={chart.name} onClose={() => setChart(null)} />}
      {compareTarget && (
        <PlatformCompareModal
          code={compareTarget.code}
          name={compareTarget.name}
          currentPlatform={platform}
          onClose={() => setCompareTarget(null)}
          onSwitchPlatform={(key) => {
            selectPlatform(key)
            setCompareTarget(null)
          }}
        />
      )}
    </div>
  )
}

function HotRow({
  item,
  hasRankChg,
  onOpen,
  onCompare,
}: {
  item: HotStockItem
  hasRankChg: boolean
  onOpen: () => void
  onCompare: () => void
}) {
  const tags = [item.concepts, item.tag].filter((x): x is string => !!x && x.trim().length > 0)
  return (
    <tr
      onClick={onOpen}
      className="cursor-pointer border-b border-border/30 last:border-b-0 hover:bg-elevated/40"
    >
      <td className="px-3 py-2">
        <span className={cn('num inline-flex h-5 min-w-6 items-center justify-center rounded px-1 text-[11px] font-semibold', rankBadge(item.rank))}>
          {item.rank}
        </span>
      </td>
      <td className="px-2 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">{item.name || item.code}</span>
          <span className="num text-[10px] text-muted">{item.code}</span>
        </div>
        {tags.length > 0 && (
          <div className="mt-1 flex max-w-[420px] flex-wrap gap-1">
            {item.concepts && (
              <span className="rounded bg-accent/10 px-1.5 py-px text-[10px] text-accent" title={item.concepts}>
                {item.concepts}
              </span>
            )}
            {item.tag && (
              <span className="rounded bg-elevated px-1.5 py-px text-[10px] text-secondary" title={item.tag}>
                {item.tag}
              </span>
            )}
          </div>
        )}
      </td>
      <td className="num px-2 py-2 text-right text-secondary">
        {item.price == null ? '—' : Number(item.price).toFixed(2)}
      </td>
      <td className={cn('num px-2 py-2 text-right font-medium', pctTone(item.pct))}>{fmtPct(item.pct)}</td>
      <td className="num px-2 py-2 text-right text-foreground">{item.heatText ?? '—'}</td>
      {hasRankChg && (
        <td className="num px-2 py-2 text-right">
          {item.rankChg == null || item.rankChg === 0 ? (
            <span className="text-muted">—</span>
          ) : (
            <span className={cn('inline-flex items-center gap-0.5', item.rankChg > 0 ? 'text-bull' : 'text-bear')}>
              {item.rankChg > 0 ? <ArrowUp size={10} /> : <ArrowDown size={10} />}
              {Math.abs(item.rankChg)}
            </span>
          )}
        </td>
      )}
      <td className="max-w-[160px] truncate px-2 py-2 text-[11px] text-muted" title={item.industry ?? ''}>
        {item.industry ?? '—'}
      </td>
      <td className="px-3 py-2 text-right">
        <div className="flex items-center justify-end gap-2.5">
          <button
            onClick={(e) => {
              e.stopPropagation()
              onCompare()
            }}
            className="inline-flex items-center gap-0.5 text-[11.5px] text-accent hover:underline"
            title="查看该股票在其他平台的排名"
          >
            <ArrowLeftRight size={10} /> 平台对比
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              onOpen()
            }}
            className="text-[11.5px] text-accent hover:underline"
          >
            K线
          </button>
          <a
            href={`/analysis/ai?code=${encodeURIComponent(item.code)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-0.5 text-[11.5px] text-accent hover:underline"
            title="在新标签页打开 AI 分析"
          >
            AI 分析 <ExternalLink size={10} />
          </a>
        </div>
      </td>
    </tr>
  )
}

function PlatformCompareModal({
  code,
  name,
  currentPlatform,
  onClose,
  onSwitchPlatform,
}: {
  code: string
  name?: string
  currentPlatform: string
  onClose: () => void
  onSwitchPlatform: (key: string) => void
}) {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['hot-stock-compare', code],
    queryFn: () => api.hotStockCompare(code),
    staleTime: 45_000,
  })
  const rows = data?.platforms ?? []
  const displayName = data?.name || name || code

  return (
    <Modal
      onClose={onClose}
      ariaLabel={`${displayName} 平台排名对比`}
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[92vw] max-w-[860px] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-baseline gap-2 text-sm font-medium">
          <span>{displayName}</span>
          <span className="num text-[12px] font-normal text-secondary">{code}</span>
          <span className="text-[12px] font-normal text-muted">各平台排名对比</span>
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
        {isLoading ? (
          <div className="flex h-40 items-center justify-center gap-2 text-sm text-muted">
            <Loader2 size={16} className="animate-spin" /> 正在汇总各平台排名…
          </div>
        ) : isError ? (
          <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-bear">
            <div>平台对比加载失败</div>
            <div className="text-[12px] text-muted">{error instanceof Error ? error.message : '请稍后重试'}</div>
          </div>
        ) : (
          <div className="max-h-[60vh] overflow-auto rounded-input border border-border">
            <table className="w-full min-w-[680px] text-[12px]">
              <thead className="sticky top-0 bg-surface text-[11px] text-muted">
                <tr className="border-b border-border/60">
                  <th className="px-3 py-2 text-left font-normal">平台</th>
                  <th className="px-2 py-2 text-center font-normal">排名</th>
                  <th className="px-2 py-2 text-right font-normal">现价</th>
                  <th className="px-2 py-2 text-right font-normal">涨跌幅</th>
                  <th className="px-2 py-2 text-right font-normal">热度指标</th>
                  <th className="px-2 py-2 text-left font-normal">备注</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <CompareRow
                    key={r.key}
                    row={r}
                    current={r.key === currentPlatform}
                    onSwitch={() => onSwitchPlatform(r.key)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-2 text-[11px] text-muted">
          排名口径以各平台公开榜单为准；未出现在某平台 Top 100 中显示「未上榜」，点击平台名可切换到对应榜单。
        </div>
      </div>
    </Modal>
  )
}

function CompareRow({
  row,
  current,
  onSwitch,
}: {
  row: HotStockCompareItem
  current: boolean
  onSwitch: () => void
}) {
  const top3 = row.rank != null && row.rank <= 3
  return (
    <tr className={cn('border-b border-border/40 last:border-b-0', current && 'bg-accent/5')}>
      <td className="px-3 py-2">
        <button type="button" onClick={onSwitch} className="inline-flex items-center gap-1.5 text-left hover:text-accent">
          <span className="font-medium text-foreground">{row.name}</span>
          {current && <span className="rounded bg-accent/15 px-1 py-px text-[10px] text-accent">当前平台</span>}
        </button>
        <div className="mt-0.5 max-w-[220px] truncate text-[10.5px] text-muted" title={row.description}>
          {row.description}
        </div>
      </td>
      <td className="px-2 py-2 text-center">
        {row.listed && row.rank != null ? (
          <span
            className={cn(
              'num inline-flex items-center rounded px-1.5 py-0.5 text-[11.5px] font-semibold',
              top3 ? 'bg-warning/15 text-warning' : 'bg-elevated text-foreground',
            )}
          >
            #{row.rank}
            <span className="ml-1 text-[10px] font-normal text-muted">/ {row.total}</span>
          </span>
        ) : (
          <span className="text-[11.5px] text-muted">未上榜</span>
        )}
      </td>
      <td className="num px-2 py-2 text-right text-secondary">
        {row.listed && row.price != null ? Number(row.price).toFixed(2) : '—'}
      </td>
      <td className={cn('num px-2 py-2 text-right font-medium', pctTone(row.listed ? row.pct : null))}>
        {row.listed ? fmtPct(row.pct) : '—'}
      </td>
      <td className="num px-2 py-2 text-right text-secondary">
        {row.listed ? (row.heatText ?? '—') : '—'}
        {row.listed && row.heatText != null && (
          <span className="ml-1 text-[10px] text-muted">{row.heatLabel}</span>
        )}
      </td>
      <td className="max-w-[180px] truncate px-2 py-2 text-[11px] text-muted" title={row.error || row.tag || row.industry || ''}>
        {row.error ? row.error : row.listed ? (row.tag || row.industry || '—') : '—'}
      </td>
    </tr>
  )
}
