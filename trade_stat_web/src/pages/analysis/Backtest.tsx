import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Play } from 'lucide-react'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { Button, Card, Select, Stat } from '@/components/ui'
import { toast } from '@/components/Toast'

interface BacktestResult {
  code?: string
  strategy?: string
  profitRate?: number
  totalProfit?: number
  winRate?: number
  maxDrawdown?: number
  sharpeRatio?: number
  tradeCount?: number
  avgHoldDays?: number
}

export default function Backtest() {
  const { data: strategies } = useQuery({
    queryKey: QK.backtestStrategies,
    queryFn: api.backtestStrategies,
  })

  const [strategy, setStrategy] = useState('')
  const [code, setCode] = useState('002275')
  const [start, setStart] = useState(dayjs().subtract(1, 'year').format('YYYY-MM-DD'))
  const [end, setEnd] = useState(dayjs().format('YYYY-MM-DD'))
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<BacktestResult | null>(null)

  const strategyOptions = useMemo(
    () => (strategies ?? []).map((s) => ({ value: s.name, label: s.name })),
    [strategies],
  )

  const run = async () => {
    if (!strategy) {
      toast('请选择策略', 'error')
      return
    }
    setRunning(true)
    try {
      const res = await fetch(
        `/api/backtest/run?code=${code}&strategy=${strategy}&startDate=${start}&endDate=${end}`,
      )
      const env = await res.json()
      if (env.code !== 0) {
        toast(env.message || '回测失败', 'error')
        return
      }
      setResult(env.data)
      toast('回测完成', 'success')
    } catch (e) {
      toast(`回测失败：${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">策略回测</h1>

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-muted">策略</label>
            <Select
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
              placeholder="选择策略"
              options={strategyOptions}
              className="w-[180px]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-muted">股票代码</label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="num h-8 w-[120px] rounded-input border border-border bg-elevated px-2.5 text-[13px] outline-none focus:border-accent"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-muted">开始日期</label>
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="num h-8 rounded-input border border-border bg-elevated px-2 text-[13px] outline-none focus:border-accent"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-muted">结束日期</label>
            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className="num h-8 rounded-input border border-border bg-elevated px-2 text-[13px] outline-none focus:border-accent"
            />
          </div>
          <Button variant="primary" onClick={run} disabled={running}>
            <Play size={12} />
            {running ? '回测中…' : '运行回测'}
          </Button>
        </div>

        {strategy && strategies && (
          <p className="mt-3 text-[12px] leading-relaxed text-muted">
            {strategies.find((s) => s.name === strategy)?.description}
          </p>
        )}
      </Card>

      {result ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card className="p-4">
            <Stat label="总收益率" value={result.profitRate != null ? `${(result.profitRate * 100).toFixed(2)}%` : '—'} />
          </Card>
          <Card className="p-4">
            <Stat label="总收益" value={result.totalProfit?.toFixed(2) ?? '—'} />
          </Card>
          <Card className="p-4">
            <Stat label="胜率" value={result.winRate != null ? `${(result.winRate * 100).toFixed(2)}%` : '—'} />
          </Card>
          <Card className="p-4">
            <Stat label="最大回撤" value={result.maxDrawdown?.toFixed(2) ?? '—'} />
          </Card>
          <Card className="p-4">
            <Stat label="夏普比率" value={result.sharpeRatio?.toFixed(2) ?? '—'} />
          </Card>
          <Card className="p-4">
            <Stat label="交易次数" value={result.tradeCount ?? '—'} />
          </Card>
        </div>
      ) : (
        <Card className="p-10 text-center text-sm text-muted">
          {strategies?.length
            ? '选择策略与区间后点击「运行回测」'
            : '暂无可用策略'}
        </Card>
      )}
    </div>
  )
}
