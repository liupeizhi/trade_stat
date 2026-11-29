/**
 * 共享查询 hooks —— 统一 TanStack Query 的 staleTime 与错误处理
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'

export function useDashboard() {
  return useQuery({
    queryKey: QK.dashboard,
    queryFn: api.dashboard,
    staleTime: 5_000,
  })
}

export function useStockInfo() {
  return useQuery({
    queryKey: QK.stockInfo,
    queryFn: api.stockInfo,
    staleTime: 60 * 60 * 1000,
    // 全量股票表较大且变动极少，长时间缓存
    gcTime: 30 * 60 * 1000,
  })
}

export function useHistoryStocks() {
  return useQuery({
    queryKey: QK.historyStocks,
    queryFn: api.historyStocks,
    staleTime: 60 * 60 * 1000,
  })
}

export function useCurrentPositions(): UseQueryResult<Awaited<ReturnType<typeof api.currentPositions>>, Error> {
  return useQuery({
    queryKey: QK.currentPositions,
    queryFn: api.currentPositions,
    staleTime: 10_000,
  })
}

export function useTradeScoreStats() {
  return useQuery({
    queryKey: QK.scoreStats,
    queryFn: api.tradeScoreStats,
    staleTime: 30_000,
  })
}

export function useBacktestStrategies() {
  return useQuery({
    queryKey: QK.backtestStrategies,
    queryFn: api.backtestStrategies,
    staleTime: 60 * 1000,
  })
}

export function useProfitStats(period: string) {
  return useQuery({
    queryKey: QK.profitStats(period),
    queryFn: () => api.profitStats(period),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })
}
