import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Sparkles, Star, X } from 'lucide-react'
import { api, type TradePoint } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { markFirstBuyAsOpen, sliceSinceLastClear, POINT_LABEL, POINT_TONE } from '@/lib/tradePoints'
import { Modal } from '@/components/Modal'
import { KLineChart } from '@/components/KLineChart'
import { PageLoading } from '@/components/PageLoading'
import { toast } from '@/components/Toast'

/** 买卖点数据来源 */
export type PointsSource =
  /** 当前持仓周期：/trade_details/trade_points/current?code= */
  | { type: 'current' }
  /** 指定区间与期次：/trade_details/trade_points?code=&start=&end=&term= */
  | { type: 'range'; start: string; end: string; term: string }

export interface KLineModalProps {
  code: string
  name?: string
  /** K 线区间起点（YYYY-MM-DD） */
  start: string
  /** K 线区间终点（YYYY-MM-DD） */
  end: string
  /** 传入则显示买卖点标记，点标记弹出交易详情 */
  pointsSource?: PointsSource
  onClose: () => void
}

/** K 线图弹窗 —— 查看某只股票在某段区间的日K（可选叠加买卖点） */
export function KLineModal({ code, name, start, end, pointsSource, onClose }: KLineModalProps) {
  // K线区间前后各扩 20 天，与旧版行为一致
  const range = useMemo(() => {
    const s = dayjs(start).subtract(20, 'day').format('YYYY-MM-DD')
    const e = dayjs(end).add(20, 'day').format('YYYY-MM-DD')
    return { start: s, end: e }
  }, [start, end])

  const { data, isLoading } = useQuery({
    queryKey: QK.kline(code, range.start, range.end),
    queryFn: () => api.kline(code, range.start, range.end),
  })

  const { data: watchEvents } = useQuery({
    queryKey: ['watch-events', code],
    queryFn: () => api.watchlistEvents(code),
    staleTime: 30_000,
  })

  // 买卖点：按来源分别请求，并把首个买点标记为建仓（O）
  const { data: rawPoints } = useQuery({
    queryKey:
      pointsSource?.type === 'current'
        ? QK.currentPoints(code)
        : [
            'trade-points',
            code,
            pointsSource?.type === 'range' ? pointsSource.term : '',
            pointsSource?.type === 'range' ? pointsSource.start : '',
            pointsSource?.type === 'range' ? pointsSource.end : '',
          ],
    queryFn: async () => {
      if (!pointsSource) return []
      if (pointsSource.type === 'current') return api.currentTradePoints(code)
      return api.tradePoints(code, pointsSource.start, pointsSource.end, pointsSource.term)
    },
    enabled: !!pointsSource,
    staleTime: 30_000,
  })

  const points = useMemo(() => {
    if (!rawPoints?.length) return undefined
    // 当前持仓周期：先剔除已清仓的旧周期，再把首个买点标为建仓（O）
    const scoped = pointsSource?.type === 'current' ? sliceSinceLastClear(rawPoints) : rawPoints
    return scoped.length ? markFirstBuyAsOpen(scoped) : undefined
  }, [rawPoints, pointsSource])

  // 被点中的买卖点（用于展示当日成交明细）
  const [activePoint, setActivePoint] = useState<TradePoint | null>(null)

  const qc = useQueryClient()
  const [watchBusy, setWatchBusy] = useState(false)
  const { data: watched } = useQuery({
    queryKey: ['watch-status', code],
    queryFn: () => api.watchStatus(code),
    staleTime: 30_000,
  })
  const toggleWatch = async () => {
    setWatchBusy(true)
    try {
      if (watched) {
        await api.removeWatch(code)
        toast('已移出自选', 'success')
      } else {
        await api.addWatch(code, name)
        toast('已加入自选', 'success')
      }
      qc.invalidateQueries({ queryKey: ['watch-status', code] })
      qc.invalidateQueries({ queryKey: ['watch-events', code] })
      qc.invalidateQueries({ queryKey: ['watchlist'] })
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作失败', 'error')
    } finally {
      setWatchBusy(false)
    }
  }

  return (
    <>
      <Modal
        onClose={onClose}
        panelClassName="w-[92vw] max-w-[1200px] rounded-dialog border border-border bg-surface p-0"
        overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="text-sm font-medium">
            {name ?? code} <span className="num text-secondary">{code}</span>
            <span className="ml-2 text-[12px] text-muted">
              {range.start} ~ {range.end}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {pointsSource && (
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <span className={cn('inline-flex items-center gap-1', POINT_TONE.O)}>
                  <i className="inline-block h-2 w-2 rounded-full bg-warning" />建仓
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block h-2 w-2 rounded-full bg-bull" />买
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block h-2 w-2 rounded-full bg-bear" />卖
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block h-2 w-2 rounded-full bg-accent" />T
                </span>
                <span className="ml-1">（点标记看明细）</span>
              </div>
            )}
            <button
              onClick={toggleWatch}
              disabled={watchBusy}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-btn border px-2 text-[11.5px] transition-colors disabled:opacity-50',
                watched
                  ? 'border-warning/40 bg-warning/10 text-warning'
                  : 'border-border text-secondary hover:bg-elevated hover:text-foreground',
              )}
              title={watched ? '点击移出自选' : '加入自选'}
            >
              <Star size={12} className={watched ? 'fill-warning' : ''} />
              {watched ? '已自选' : '加自选'}
            </button>
            <button
              onClick={() =>
                window.open(`/analysis/ai?code=${encodeURIComponent(code)}`, '_blank', 'noopener,noreferrer')
              }
              className="inline-flex h-7 items-center gap-1 rounded-btn border border-accent/40 bg-accent/10 px-2 text-[11.5px] text-accent transition-colors hover:bg-accent/20"
              title="在新标签页打开该股的 AI 分析"
            >
              <Sparkles size={12} /> AI 分析
            </button>
            <button
              onClick={onClose}
              className="rounded px-2 py-1 text-[13px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
            >
              关闭
            </button>
          </div>
        </div>
        <div className="p-3">
          {isLoading && !data ? (
            <PageLoading />
          ) : data && data.length ? (
            <KLineChart
              data={data}
              points={points}
              watchEvents={watchEvents}
              height={520}
              onPointClick={(p) => setActivePoint(p)}
            />
          ) : (
            <div className="flex h-64 items-center justify-center text-sm text-muted">
              该区间没有行情数据
            </div>
          )}
        </div>
      </Modal>

      {/* 买卖点明细弹窗（对应旧版「交易详情」） */}
      {activePoint && (
        <TradePointDetailModal point={activePoint} onClose={() => setActivePoint(null)} />
      )}
    </>
  )
}

/** 单日买卖点明细 —— 文案格式与旧版一致 */
function TradePointDetailModal({ point, onClose }: { point: TradePoint; onClose: () => void }) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="交易详情"
      // 必须高于 K 线弹窗（z-50）
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm"
      panelClassName="w-[520px] max-w-[92vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="text-sm font-medium">
          交易详情
          <span className="ml-2 text-[12px] font-normal text-muted">{point.day}</span>
          <span className={cn('ml-2 text-[12px] font-normal', POINT_TONE[point.name] ?? 'text-muted')}>
            {POINT_LABEL[point.name] ?? point.name}
          </span>
        </div>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          <X size={15} />
        </button>
      </div>

      <div className="p-4">
        <ul className="divide-y divide-border rounded-input border border-border">
          {point.tradeDetails.map((d) => (
            <li key={d.id} className="px-3 py-2 text-[13px] leading-relaxed">
              <span className="num text-secondary">【{d.tradeTime}】</span>
              以
              <span className="num font-medium">【{(d.price ?? 0).toFixed(2)}】</span>
              价格
              <span className={cn('font-medium', d.opt ? 'text-bull' : 'text-bear')}>
                【{d.opt ? '买入' : '卖出'}】
              </span>
              <span className="num font-medium">【{d.vol}】</span>
              股
            </li>
          ))}
          <li className="px-3 py-2 text-[13px] leading-relaxed">
            当前持仓
            <span className="num font-semibold text-accent">【{point.vol}】</span>
            股
          </li>
        </ul>
      </div>

      <div className="flex justify-end border-t border-border px-4 py-2.5">
        <button
          onClick={onClose}
          className="rounded-btn bg-accent px-3 py-1.5 text-[13px] font-medium text-white transition-colors hover:bg-accent/90"
        >
          确定
        </button>
      </div>
    </Modal>
  )
}
