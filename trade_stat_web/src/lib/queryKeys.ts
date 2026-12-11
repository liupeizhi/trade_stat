/**
 * 集中管理所有 React Query key。
 * 新增查询只需在此加一行，所有消费方自动引用。
 */

export interface TradeQuery {
  results: number
  page: number
  pageSize: number
  pageNo: number
  code?: string
  opt?: string
  clear?: string
  startTime?: string
  endTime?: string
  order?: string
  field?: string
}

export interface HistoryQuery {
  pageSize: number
  pageNo: number
  order?: string
  field?: string
  code?: string
}

export const QK = {
  dashboard:        ['dashboard'] as const,
  stockInfo:        ['stock-info'] as const,
  historyStocks:    ['history-stocks'] as const,
  suggestStocks:    (q: string, limit: number, types?: string) =>
                      ['suggest-stocks', q, limit, types ?? ''] as const,

  currentPositions: ['position-current'] as const,
  historyPositions: (q: HistoryQuery) => ['position-history', q] as const,
  dayPosition:      (day: string) => ['position-day', day] as const,

  tradeDetails:     (q: TradeQuery) => ['trade-details', q] as const,
  tradePoints:      (code: string, start?: string) => ['trade-points', code, start ?? ''] as const,
  currentPoints:    (code: string) => ['current-points', code] as const,

  profitStats:      (period: string) => ['profit-stats', period] as const,
  profitHistory:    (start: string, end: string) => ['profit-history', start, end] as const,
  profitCalendar:   (unit: string, key: string) => ['profit-calendar', unit, key] as const,
  stockStats:       ['stock-stats'] as const,
  tradeDays:        (start: string, end: string) => ['trade-days', start, end] as const,

  scoreStats:       ['score-stats'] as const,

  computeProgress: ['compute-progress'] as const,
  intradayProfit: ['intraday-profit'] as const,
  intradayQuote:    (code: string) => ['intraday-quote', code] as const,
  intradayDays:     (code: string, days: number) => ['intraday-days', code, days] as const,
  scoreProgress: ['score-progress'] as const,

  backtestStrategies: ['backtest-strategies'] as const,
  backtestResult:   (code: string, strategy: string, start: string, end: string) =>
    ['backtest-result', code, strategy, start, end] as const,

  kline:            (code: string, start: string, end: string) =>
    ['kline', code, start, end] as const,
} as const
