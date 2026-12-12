import { useCallback, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api, type HistoryPosition, type TradeDetail } from '@/lib/api'
import { QK, type HistoryQuery } from '@/lib/queryKeys'
import { fmtMoney, fmtVolume } from '@/lib/format'
import { cn } from '@/lib/cn'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Table, type Column } from '@/components/Table'
import { StockSearch } from '@/components/StockSearch'
import { Button, Badge } from '@/components/ui'
import { PageLoading } from '@/components/PageLoading'
import { KLineModal } from '@/components/KLineModal'
import { ScoreModal } from '@/components/ScoreModal'
import { PositionReviewModal } from '@/components/PositionReviewModal'
import type { HistoryScore } from '@/lib/api'
import { toast } from '@/components/Toast'
import { Sparkles } from 'lucide-react'

const PAGE_SIZE = 10

/**
 * 排序字段 → 后端列名。
 *
 * ⚠️ 后端虽然会做 camelToSnake，但有两个字段的列名与驼峰转换结果不一致：
 *   holdDays → hold_time   （不是 hold_days）
 *   count    → trade_count （不是 count）
 * 直接传 camelCase 会 500。这里与旧版 convertfiled 保持一致，直接给列名。
 */
const SORT_FIELD_MAP: Record<string, string> = {
  openTime: 'open_time',
  closeTime: 'close_time',
  holdDays: 'hold_time',
  profitRate: 'profit_rate',
  profit: 'profit',
  expend: 'expend',
  income: 'income',
  count: 'trade_count',
  score: 'score',
}

/** 展开行：该笔持仓的全部成交明细 */
function ExpandedDetails({ details }: { details?: TradeDetail[] }) {
  if (!details?.length) {
    return <div className="px-4 py-3 text-[12px] text-muted">暂无成交明细</div>
  }
  return (
    <div className="px-4 py-3">
      {/* 铺满整行：外层单元格已经是最宽的，内层用 w-full 让列自动分配剩余空间 */}
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-border text-[11.5px] text-muted">
            <th className="w-[22%] py-1.5 pr-4 font-medium">操作时间</th>
            <th className="w-[12%] py-1.5 pr-4 font-medium">操作方向</th>
            <th className="w-[16%] py-1.5 pr-4 text-right font-medium">数量</th>
            <th className="w-[16%] py-1.5 pr-4 text-right font-medium">价格</th>
            <th className="w-[17%] py-1.5 pr-4 text-right font-medium">佣金</th>
            <th className="w-[17%] py-1.5 text-right font-medium">税费</th>
          </tr>
        </thead>
        <tbody>
          {details.map((d) => (
            <tr key={d.id} className="border-b border-border/40 last:border-0">
              <td className="num py-1.5 pr-4 text-[12.5px] text-secondary">{d.tradeTime}</td>
              <td className="py-1.5 pr-4 text-[12.5px]">
                <span className={d.opt ? 'text-bull' : 'text-bear'}>
                  {d.opt ? '买入' : '卖出'}
                </span>
              </td>
              <td className="num py-1.5 pr-4 text-right text-[12.5px]">{fmtVolume(d.vol)}</td>
              <td className="num py-1.5 pr-4 text-right text-[12.5px]">{fmtMoney(d.price ?? 0)}</td>
              <td className="num py-1.5 pr-4 text-right text-[12.5px]">
                {fmtMoney(d.commission ?? 0)}
              </td>
              <td className="num py-1.5 text-right text-[12.5px]">{fmtMoney(d.tax ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 最终收益 / 收益率用 Tag 呈现（旧版：>0 红，<=0 绿） */
function ProfitTag({ value, suffix }: { value: number | null | undefined; suffix?: string }) {
  const v = value ?? 0
  return (
    <Badge tone={v > 0 ? 'bull' : 'bear'} className="num">
      {v.toFixed(2)}
      {suffix}
    </Badge>
  )
}

export default function History() {
  const codeMap = useCodeMap()

  // 股票筛选：选中即生效（不再需要点「查询」）
  const [code, setCode] = useState('')

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [sortField, setSortField] = useState('closeTime')
  const [sortOrder, setSortOrder] = useState<'ascend' | 'descend' | null>('descend')

  const [klineTarget, setKlineTarget] = useState<HistoryPosition | null>(null)
  const [reviewTarget, setReviewTarget] = useState<HistoryPosition | null>(null)
  const [scoreTarget, setScoreTarget] = useState<{ data: HistoryScore; name: string } | null>(null)
  /** 正在评分的行（code+term），用于按钮 loading 态 */
  const [scoringKey, setScoringKey] = useState<string | null>(null)

  const query = useMemo<HistoryQuery>(
    () => ({
      pageSize,
      pageNo: page,
      order: sortOrder === 'ascend' ? 'asc' : sortOrder === 'descend' ? 'desc' : undefined,
      field: SORT_FIELD_MAP[sortField] ?? sortField,
      code: code || undefined,
    }),
    [pageSize, page, sortOrder, sortField, code],
  )

  const qc = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: QK.historyPositions(query),
    queryFn: () => api.historyPositions(query),
    placeholderData: (prev) => prev,
  })

  const rows = useMemo(() => data?.data ?? [], [data])

  /**
   * 查看评分：改为调后端 `/position/history_score`。
   *
   * 新版口径需要持仓期内逐日数据（平均市值、最大浮亏）、当日行情（买卖分位）、
   * 费用（按 term 聚合成交）和沪深300 基准，前端算不了。
   */
  const openScore = useCallback(
    async (r: HistoryPosition) => {
      const term = r.term ?? ''
      if (!term) {
        toast('这笔记录缺少持仓周期，无法评分', 'error')
        return
      }
      const key = r.code + term
      setScoringKey(key)
      try {
        const data = await api.historyScore(r.code, term)
        if (!data) {
          toast('评分失败：未找到该笔记录', 'error')
          return
        }
        setScoreTarget({ data, name: lookupName(codeMap, r.code) })
      } catch (e) {
        toast((e as Error).message || '评分失败', 'error')
      } finally {
        setScoringKey(null)
      }
    },
    [codeMap],
  )

  const columns: Column<HistoryPosition>[] = useMemo(
    () => [
      {
        key: 'name',
        title: '股票名称',
        width: 120,
        fixed: 'left',
        render: (r) => <span className="whitespace-nowrap font-medium">{lookupName(codeMap, r.code)}</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'code',
        title: '股票代码',
        width: 110,
        fixed: 'left',
        render: (r) => <span className="num whitespace-nowrap text-secondary">{r.code}</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'openTime',
        title: '开仓时间',
        width: 175,
        sortable: true,
        render: (r) => <span className="num whitespace-nowrap">{r.openTime}</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'closeTime',
        title: '清仓时间',
        width: 175,
        sortable: true,
        render: (r) => <span className="num whitespace-nowrap">{r.closeTime ?? '—'}</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'holdDays',
        title: '持仓天数',
        width: 100,
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{r.holdDays}天</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'expend',
        title: '总支出',
        width: 140,
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtMoney(r.expend)}</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'income',
        title: '总收入',
        width: 140,
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtMoney(r.income)}</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'score',
        title: '评分',
        width: 90,
        numeric: true,
        sortable: true,
        render: (r) => {
          const v = r.score
          if (v == null) {
            return <span className="text-[12px] text-muted">待评分</span>
          }
          return (
            <span
              className={cn(
                'num whitespace-nowrap font-medium',
                v >= 80 ? 'text-bull' : v >= 60 ? 'text-warning' : 'text-bear',
              )}
            >
              {v.toFixed(1)}
            </span>
          )
        },
        rowKey: (r) => r.code,
      },
      {
        key: 'count',
        title: '操作次数',
        width: 100,
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{r.count}</span>,
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'profit',
        title: '最终收益',
        width: 130,
        sortable: true,
        render: (r) => (
          <span className="whitespace-nowrap">
            <ProfitTag value={r.profit} />
          </span>
        ),
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'profitRate',
        title: '最终收益率',
        width: 130,
        sortable: true,
        render: (r) => (
          <span className="whitespace-nowrap">
            <ProfitTag value={r.profitRate != null ? r.profitRate * 100 : null} suffix="%" />
          </span>
        ),
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
      {
        key: 'action',
        title: '操作',
        width: 250,
        fixed: 'right',
        render: (r) => (
          <div className="flex items-center gap-3 whitespace-nowrap">
            <button
              onClick={() => setKlineTarget(r)}
              className="text-[12px] text-accent transition-colors hover:underline"
            >
              查看K线图
            </button>
            <button
              onClick={() => openScore(r)}
              disabled={scoringKey === `${r.code}${r.term ?? ''}`}
              className="text-[12px] text-accent transition-colors hover:underline disabled:opacity-50"
            >
              {scoringKey === `${r.code}${r.term ?? ''}` ? '评分中…' : '查看评分'}
            </button>
            <button
              onClick={() => setReviewTarget(r)}
              disabled={!r.term}
              title={r.term ? '让 AI 复盘这笔交易的入场/出场/风险控制' : '缺少持仓周期，无法复盘'}
              className="inline-flex items-center gap-0.5 text-[12px] text-accent transition-colors hover:underline disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Sparkles size={11} />
              AI 评价
            </button>
          </div>
        ),
        rowKey: (r) => `${r.code}${r.openTime}`,
      },
    ],
    [codeMap, openScore, scoringKey],
  )

  /** 选中股票即应用筛选 */
  const handleCodeChange = (v: string) => {
    setCode(v)
    setPage(1)
  }

  const clearStock = () => {
    setCode('')
    setPage(1)
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 工具栏：选择股票即应用筛选 */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-lg font-semibold">历史持仓记录</h1>
        <span className="text-[12px] text-secondary">选择股票：</span>
        <StockSearch value={code} onChange={handleCodeChange} types="GP-A,GP-A-KCB,GP-B,ETF" />
        {code && <Button onClick={clearStock}>清除</Button>}
      </div>

      {code && (
        <div className="text-[12px] text-muted">
          已筛选：<span className="num text-secondary">{code}</span>{' '}
          {lookupName(codeMap, code)}
          {' · '}
          <button onClick={clearStock} className="text-accent hover:underline">
            清除筛选
          </button>
        </div>
      )}

      <div className="rounded-card border border-border bg-surface">
        {isLoading && rows.length === 0 ? (
          <PageLoading />
        ) : (
          <Table
            columns={columns}
            data={rows}
            loading={isLoading}
            page={page}
            pageSize={pageSize}
            total={data?.total ?? 0}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s)
              setPage(1)
            }}
            sortField={sortField}
            sortOrder={sortOrder}
            onSortChange={(field, order) => {
              setSortField(field)
              setSortOrder(order)
              setPage(1)
            }}
            minWidth={1600}
            expandable={{
              width: 44,
              expandedRowRender: (r) => <ExpandedDetails details={r.details} />,
            }}
          />
        )}
      </div>

      {/* K 线弹窗：区间 = 开仓日 ~ 清仓日 */}
      {klineTarget && (
        <KLineModal
          code={klineTarget.code}
          name={lookupName(codeMap, klineTarget.code)}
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

      {/* 单笔清仓 AI 复盘 */}
      {reviewTarget && (
        <PositionReviewModal
          row={reviewTarget}
          name={lookupName(codeMap, reviewTarget.code)}
          onClose={() => setReviewTarget(null)}
        />
      )}

      {/* 评分弹窗 */}
      {scoreTarget && (
        <ScoreModal
          data={scoreTarget.data}
          name={scoreTarget.name}
          onUpdated={(next) => {
            setScoreTarget((prev) => (prev ? { ...prev, data: next } : prev))
            qc.invalidateQueries({ queryKey: ['history-positions'] })
          }}
          onClose={() => setScoreTarget(null)}
        />
      )}
    </div>
  )
}
