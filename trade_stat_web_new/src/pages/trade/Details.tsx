import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { api } from '@/lib/api'
import { QK, type TradeQuery } from '@/lib/queryKeys'
import { fmtMoney, fmtVolume } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Table, type Column } from '@/components/Table'
import { StockSearch } from '@/components/StockSearch'
import { Button, Select } from '@/components/ui'
import { PageLoading } from '@/components/PageLoading'
import type { TradeDetail } from '@/lib/api'

const DEFAULT_PAGE_SIZE = 10

export default function TradeDetails() {
  const codeMap = useCodeMap()
  const [code, setCode] = useState('')
  const [opt, setOpt] = useState('')
  const [clear, setClear] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [sortField, setSortField] = useState<string | undefined>('tradeTime')
  const [sortOrder, setSortOrder] = useState<'ascend' | 'descend' | null>('descend')

  const query = useMemo<TradeQuery>(
    () => ({
      results: pageSize,
      page,
      pageSize,
      pageNo: page,
      code: code || undefined,
      opt: opt || undefined,
      clear: clear || undefined,
      // 后端 startTime/endTime 是 Date，需要完整时间串
      startTime: startDate ? `${startDate} 00:00:00` : undefined,
      endTime: endDate ? `${endDate} 23:59:59` : undefined,
      field: sortField,
      order: sortOrder === 'ascend' ? 'asc' : sortOrder === 'descend' ? 'desc' : undefined,
    }),
    [code, opt, clear, startDate, endDate, page, pageSize, sortField, sortOrder],
  )

  const { data, isLoading } = useQuery({
    queryKey: QK.tradeDetails(query),
    queryFn: () => api.tradeDetails(query),
    placeholderData: (prev) => prev,
  })

  const rows = data?.data ?? []

  const columns: Column<TradeDetail>[] = useMemo(
    () => [
      {
        key: 'name',
        title: '股票名称',
        render: (r) => lookupName(codeMap, r.code),
        rowKey: (r) => r.id,
      },
      {
        key: 'code',
        title: '股票代码',
        render: (r) => <span className="num text-secondary">{r.code}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'tradeTime',
        title: '交易时间',
        sortable: true,
        render: (r) => <span className="num">{r.tradeTime}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'opt',
        title: '操作',
        sortable: true,
        render: (r) => (
          <span className={r.opt ? 'text-bull' : 'text-bear'}>
            {r.opt ? '买入' : '卖出'}
          </span>
        ),
        rowKey: (r) => r.id,
      },
      {
        key: 'price',
        title: '价格',
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{r.price.toFixed(2)}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'vol',
        title: '交易量(股)',
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtVolume(r.vol)}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'commission',
        title: '佣金',
        numeric: true,
        sortable: true,
        // ⚠️ 买入可能没有印花税，DB 里 commission/tax/transFee 存的是 NULL，
        //    必须兜底成 0，直接 .toFixed() 会让整页崩掉。
        render: (r) => <span className="num">{fmtMoney(r.commission ?? 0)}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'tax',
        title: '交易税',
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtMoney(r.tax ?? 0)}</span>,
        rowKey: (r) => r.id,
      },
      {
        key: 'transFee',
        title: '过户费',
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtMoney(r.transFee ?? 0)}</span>,
        rowKey: (r) => r.id,
      },
    ],
    [codeMap],
  )

  const reset = () => {
    setCode('')
    setOpt('')
    setClear('')
    setStartDate('')
    setEndDate('')
    setPage(1)
  }

  const hasFilter = !!(code || opt || clear || startDate || endDate)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="mr-auto text-lg font-semibold">交易记录</h1>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-muted">股票</label>
          <StockSearch
            value={code}
            onChange={(v) => {
              setCode(v)
              setPage(1)
            }}
            types="GP-A,GP-A-KCB,GP-B,ETF"
          />
        </div>

        {/* 时间范围 */}
        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-muted">交易时间</label>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={startDate}
              max={endDate || undefined}
              onChange={(e) => {
                setStartDate(e.target.value)
                setPage(1)
              }}
              className="num h-8 rounded-input border border-border bg-elevated px-2 text-[13px] text-foreground outline-none transition-colors focus:border-accent [&::-webkit-calendar-picker-indicator]:opacity-60 [&::-webkit-calendar-picker-indicator]:invert"
            />
            <span className="text-[12px] text-muted">~</span>
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => {
                setEndDate(e.target.value)
                setPage(1)
              }}
              className="num h-8 rounded-input border border-border bg-elevated px-2 text-[13px] text-foreground outline-none transition-colors focus:border-accent [&::-webkit-calendar-picker-indicator]:opacity-60 [&::-webkit-calendar-picker-indicator]:invert"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-muted">操作方向</label>
          <Select
            value={opt}
            onChange={(e) => {
              setOpt(e.target.value)
              setPage(1)
            }}
            options={[
              { value: '', label: '全部' },
              { value: '1', label: '买入' },
              { value: '0', label: '卖出' },
            ]}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-muted">是否清仓</label>
          <Select
            value={clear}
            onChange={(e) => {
              setClear(e.target.value)
              setPage(1)
            }}
            options={[
              { value: '', label: '全部' },
              { value: '1', label: '是' },
              { value: '0', label: '否' },
            ]}
          />
        </div>

        <Button onClick={reset} disabled={!hasFilter}>
          <RotateCcw size={12} />
          重置
        </Button>
      </div>

      {/* 当前筛选提示 */}
      {hasFilter && (
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
          <span>当前筛选：</span>
          {code && (
            <span className="rounded border border-border bg-elevated px-1.5 py-0.5">
              股票 <span className="num text-secondary">{code}</span>
            </span>
          )}
          {(startDate || endDate) && (
            <span className="rounded border border-border bg-elevated px-1.5 py-0.5">
              时间 <span className="num text-secondary">{startDate || '不限'} ~ {endDate || '不限'}</span>
            </span>
          )}
          {opt && (
            <span className="rounded border border-border bg-elevated px-1.5 py-0.5">
              {opt === '1' ? '买入' : '卖出'}
            </span>
          )}
          {clear && (
            <span className="rounded border border-border bg-elevated px-1.5 py-0.5">
              {clear === '1' ? '已清仓' : '未清仓'}
            </span>
          )}
          <span className="text-secondary">共 {data?.total ?? 0} 条</span>
        </div>
      )}

      <div className="relative rounded-card border border-border bg-surface">
        {isLoading && rows.length === 0 ? (
          <PageLoading />
        ) : (
          <Table
            columns={columns}
            data={rows}
            loading={isLoading}
            virtualized={rows.length > 100}
            maxHeight={680}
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
          />
        )}
      </div>
    </div>
  )
}
