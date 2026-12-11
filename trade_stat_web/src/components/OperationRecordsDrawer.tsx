import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtMoney, fmtVolume } from '@/lib/format'
import { lookupName, useCodeMap } from '@/lib/codeMap'
import { Drawer } from '@/components/Drawer'
import { Table, type Column } from '@/components/Table'
import { PageLoading } from '@/components/PageLoading'
import type { TradeDetail } from '@/lib/api'

export interface OperationRecordsDrawerProps {
  open: boolean
  code: string
  /** 只看这段时间内的成交（含端点，格式 YYYY-MM-DD HH:mm:ss）；用于某一轮清仓 */
  startTime?: string
  endTime?: string
  onClose: () => void
}

const PAGE_SIZE = 10

/**
 * 操作记录抽屉 —— 某只股票的历史买卖明细。
 *
 * 对应旧版：ProTable + 分页 + 排序，数据来自
 * GET /trade_details/raw_query?code=&pageNo=&pageSize=&sortOrder=&sortField=
 */
export function OperationRecordsDrawer({ open, code, startTime, endTime, onClose }: OperationRecordsDrawerProps) {
  const codeMap = useCodeMap()
  const [page, setPage] = useState(1)
  const [sortField, setSortField] = useState<string>('tradeTime')
  const [sortOrder, setSortOrder] = useState<'ascend' | 'descend' | null>('descend')

  const query = useMemo(
    () => ({
      results: PAGE_SIZE,
      page,
      pageSize: PAGE_SIZE,
      pageNo: page,
      code: code || undefined,
      startTime,
      endTime,
      field: sortField,
      order: sortOrder === 'ascend' ? 'asc' : sortOrder === 'descend' ? 'desc' : undefined,
    }),
    [code, startTime, endTime, page, sortField, sortOrder],
  )

  const { data, isLoading } = useQuery({
    queryKey: QK.tradeDetails(query),
    queryFn: () => api.tradeDetails(query),
    enabled: open && !!code,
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
          <span className={r.opt ? 'text-bull' : 'text-bear'}>{r.opt ? '买入' : '卖出'}</span>
        ),
        rowKey: (r) => r.id,
      },
      {
        key: 'price',
        title: '价格',
        numeric: true,
        sortable: true,
        render: (r) => <span className="num">{fmtMoney(r.price ?? 0)}</span>,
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
    ],
    [codeMap],
  )

  return (
    <Drawer open={open} title={startTime ? '操作记录（本期）' : '操作记录'} onClose={onClose} width={720}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 text-[12px] text-muted">
        <span>
          股票：<span className="num text-secondary">{code}</span>{' '}
          <span className="text-foreground">{lookupName(codeMap, code)}</span>
        </span>
        {startTime && (
          <span className="num">
            周期：{startTime} ~ {endTime ?? '—'}
          </span>
        )}
        <span>按时间倒序</span>
      </div>

      {isLoading && rows.length === 0 ? (
        <PageLoading />
      ) : (
        <Table
          columns={columns}
          data={rows}
          empty="该股票暂无操作记录"
          page={page}
          pageSize={PAGE_SIZE}
          total={data?.total ?? 0}
          onPageChange={setPage}
          sortField={sortField}
          sortOrder={sortOrder}
          onSortChange={(field, order) => {
            setSortField(field)
            setSortOrder(order)
            setPage(1)
          }}
        />
      )}
    </Drawer>
  )
}
