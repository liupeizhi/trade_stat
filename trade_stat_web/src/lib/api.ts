/**
 * 后端 API 客户端 — 全项目统一入口
 *
 * 后端是 Spring Boot，响应信封固定为：
 *   { code: 0, message: null, data: T, total?: string|number, pageNo?: number }
 *
 * 本模块负责：解包信封 / 超时控制 / 错误提示 / 分页 total 归一化。
 * 业务代码拿到的直接是 data 本体。
 */
import { toast } from '@/components/Toast'

const BASE = '/api'

/** 后端统一响应信封 */
export interface ApiEnvelope<T> {
  code: number
  message: string | null
  data: T
  /** ⚠️ PageResponse.total 是 String，实际返回 "4517" 而非数字 */
  total?: string | number
  pageNo?: number
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/**
 * 把浏览器 fetch 抛出的裸网络错误翻译成可操作的提示。
 * Chrome "Failed to fetch" / Safari "network error" / "Load failed" 文案不同。
 */
export function friendlyNetworkError(message: string | undefined | null): string {
  if (!message) return '网络连接异常'
  if (/failed to fetch|network error|load failed|networkerror/i.test(message)) {
    return '网络连接中断，请检查后端服务是否可用'
  }
  return message
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
/** 同步计算型接口（持仓计算等）合法耗时远超轮询类接口，放宽超时 */
const COMPUTE_REQUEST_TIMEOUT_MS = 300_000

export interface RequestOptions extends RequestInit {
  /** 为 true 时不弹错误 toast（由调用方自行汇总提示） */
  quiet?: boolean
  /** 请求超时毫秒数；null 关闭 */
  timeoutMs?: number | null
}

/** 请求并返回原始信封 */
async function requestEnvelope<T>(path: string, init?: RequestOptions): Promise<ApiEnvelope<T>> {
  const { quiet, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, ...fetchInit } = init ?? {}
  const isFormData = fetchInit.body instanceof FormData
  const headers: Record<string, string> = {}
  if (!isFormData) headers['Content-Type'] = 'application/json'
  // 合并调用方传入的 headers（而非整体覆盖）
  Object.assign(headers, fetchInit.headers as Record<string, string> | undefined)

  // 自带 signal 的调用方自行控制中止；其余走默认超时
  const ctl = timeoutMs == null || fetchInit.signal ? undefined : new AbortController()
  const timeoutSeconds = Math.round((timeoutMs ?? 0) / 1000)
  const timer =
    ctl && timeoutMs != null ? window.setTimeout(() => ctl.abort(), timeoutMs) : undefined

  let res: Response
  try {
    res = await fetch(`${BASE}/${path.replace(/^\//, '')}`, {
      ...fetchInit,
      headers,
      ...(ctl ? { signal: ctl.signal } : {}),
    })
  } catch (err) {
    if (ctl && err instanceof DOMException && err.name === 'AbortError') {
      const msg = `请求超时（${timeoutSeconds}s）· ${path.split('?')[0]}`
      if (!quiet) toast(msg, 'error')
      throw new ApiError(msg, 0)
    }
    const msg = friendlyNetworkError(err instanceof Error ? err.message : String(err))
    if (!quiet) toast(msg, 'error')
    throw new ApiError(msg, 0)
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
  }

  if (!res.ok) {
    const msg = `请求失败（${res.status}）· ${path.split('?')[0]}`
    if (!quiet) toast(msg, 'error')
    throw new ApiError(msg, res.status)
  }

  let env: ApiEnvelope<T>
  try {
    env = (await res.json()) as ApiEnvelope<T>
  } catch {
    const msg = `响应解析失败 · ${path.split('?')[0]}`
    if (!quiet) toast(msg, 'error')
    throw new ApiError(msg, res.status)
  }

  // code !== 0 视为业务失败（如 GlobalExceptionHandler 返回 code=5 服务器内部错误）
  if (env.code !== 0) {
    const msg = env.message || `业务错误（code=${env.code}）`
    if (!quiet) toast(msg, 'error')
    throw new ApiError(msg, res.status)
  }

  return env
}

/** 请求并解包 data */
export async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const env = await requestEnvelope<T>(path, init)
  return env.data
}

/** 分页接口：额外返回归一化为数字的 total */
export async function requestPaged<T>(
  path: string,
  init?: RequestOptions,
): Promise<{ data: T[]; total: number }> {
  const env = await requestEnvelope<T[]>(path, init)
  return { data: env.data ?? [], total: Number(env.total ?? 0) }
}

// ===== 类型定义 =====

export interface TradeDetail {
  id: string
  userId: string | null
  tradeTime: string
  /** true=买入 false=卖出 */
  opt: boolean
  price: number
  code: string
  vol: number
  /** 买入可能为 null（无印花税） */
  commission: number | null
  tax: number | null
  day: string
  month: string
  year: string
  brokerId: string | null
  createdTime: string | null
  updatedTime: string | null
  transFee: number | null
  term: string | null
  rowKey: string | null
}

export interface StockInfo {
  id: number
  code: string
  name: string
  spelling: string
  market: string
  type: string
}

export interface Position {
  id: string
  code: string
  vol: number
  cost: number
  price: number
  createdTime: string | null
  updatedTime: string | null
  lastClearTime: string | null
  /** 累计保本价（全历史 (买入−卖出)/股数，含以前卖出/清仓的盈亏） */
  currentCost?: number
  /**
   * 当期成本（本轮建仓的保本价）：
   * (上一次清仓之后的买入额 + 费用 − 卖出额) / 当前股数。
   * 不含以前清仓轮次的盈亏，但**包含本轮中途卖出的已实现盈亏**
   * （002298 首次建仓至今未清仓，中途卖亏的 57 万摊到剩下 4,707 股 → 123.84）。
   * 当前盈亏/盈亏比例/回本涨幅都用它。
   */
  termCost?: number | null
  /** 该期建仓时间 */
  buildPositionTime?: string | null
  name?: string | null
}

export interface HistoryPosition {
  code: string
  /** 持仓周期标识（= 建仓日），评分接口需要 */
  term?: string | null
  name?: string | null
  openTime: string
  closeTime: string | null
  holdDays: number
  expend: number
  income: number
  count: number
  profit: number
  profitRate: number
  /** 交易评分（v2 口径），未评分为 null */
  score?: number | null
  details?: TradeDetail[]
}

export interface DashboardData {
  totalProfit: number
  currentProfit: number
  historyProfit: number
  marketValue: number
  tradeCount: number
  capitalFlow: number
  weekProfit: number
  weekTradeCount: number
  weekCapitalFlow: number
  monthProfit: number
  monthTradeCount: number
  monthCapitalFlow: number
  winRate?: number
  /** 各股票资金流水 { code|'其他': 金额 } */
  capitalFlows: Record<string, number>
  /** 各股票利润 { code: 利润 } */
  profitRanks: Record<string, number>
  /** 各股票交易次数 ⚠️ 后端值为字符串（如 "424"） */
  tradeCounts: Record<string, string>
  /** 各股票持股时长（天） { code: 天数 } */
  holdTimes: Record<string, number>
}

export interface ProfitDayStat {
  expend: number
  income: number
  price: number
  profit: number
  dayProfit: number
  dayProfitRate: number
  sumProfit: number
  profitRate: number
  cost: number
  vol: number
  /** 持仓明细接口会带这三个字段 */
  day?: string | null
  code?: string | null
  date?: string | null
}

/** 盈亏分析页：单只股票综合统计 */
export interface StockStat {
  code: string
  /** 累计盈亏 */
  profit: number
  /** 成交笔数 */
  tradeCount: number
  /** 交易流水（买入额 + 卖出额） */
  turnover: number
  /** 累计持股天数 */
  holdDays: number
  /** 佣金合计 */
  commission: number
  /** 印花税合计（仅卖出） */
  tax: number
  /** 交易费用合计（佣金 + 印花税 + 过户费） */
  fees: number
}

/** AI 个股分析：单个价位 */
export interface PriceLevel {
  price: number
  label: string
  type: string
}

export interface LevelBar {
  date: string
  open: number | null
  high: number | null
  low: number | null
  close: number | null
  /** 昨日收盘（用于首根 K 线算涨跌幅） */
  lastClose?: number | null
  /** 成交量（股） */
  volume: number | null
  /** 成交额（元） */
  amount?: number | null
  /** 换手率（%） */
  turnoverRate?: number | null
}

export interface StockLevels {
  levels: Record<string, PriceLevel[]>
  close: number | null
  summary: string
  dates: string[]
  /** 与 dates 对齐的 OHLCV */
  bars: LevelBar[]
  /** 带状指标序列（boll / keltner_s / keltner_m / keltner_l / atr） */
  series: Record<string, Record<string, Array<number | null>>>
  ma: Record<string, Array<number | null>>
}

export interface ScheduledTaskInfo {
  key: string
  name: string
  cron: string
  description: string
  running: boolean
  lastStart?: string | null
  lastEnd?: string | null
  lastStatus?: string | null
  lastMessage?: string | null
  lastDurationMs?: number | string | null
}

export interface ActiveAiTask {
  id: string
  type: 'stock' | 'review'
  code: string
  name?: string | null
  startAt: string
  elapsedMs: number
}

export interface AiTaskLogInfo {
  id: string
  type: 'stock' | 'review' | 'rotation'
  typeLabel: string
  code: string
  name?: string | null
  term?: string | null
  status: 'RUNNING' | 'SUCCESS' | 'FAILED'
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | string | null
  message?: string | null
  reportId?: string | null
  chars?: number | string | null
  promptTokens?: number | string | null
  completionTokens?: number | string | null
  totalTokens?: number | string | null
}

export interface TaskRunLogInfo {
  id: number
  taskKey: string
  startedAt: string
  finishedAt?: string | null
  status: 'RUNNING' | 'SUCCESS' | 'FAILED'
  message?: string | null
  durationMs?: number | string | null
}

export interface Paged<T> {
  list: T[]
  total: number
  page: number
  pageSize: number
}

export interface AiTokenSummary {
  cnt?: number | string | null
  promptTokens?: number | string | null
  completionTokens?: number | string | null
  totalTokens?: number | string | null
}

export interface AiTasksPayload extends Paged<AiTaskLogInfo> {
  summary?: AiTokenSummary
}

export interface SystemTasksPayload {
  scheduled: ScheduledTaskInfo[]
  activeAi: ActiveAiTask[]
}

export interface MarketIndex {
  code: string
  name: string
  price: number
  pct: number
  amount: number
}

export interface MarketStockRow {
  code: string
  name: string
  close?: number | null
  pct?: number | null
  amount?: number | null
  turnoverRate?: number | null
  volRatio?: number | null
}

export interface MarketRankItem {
  code: string
  name: string
  count?: number | null
  avgPct?: number | null
  amount?: number | null
  leader?: { code?: string | null; name?: string | null; pct?: number | null } | null
}

export interface MarketRadarItem {
  key: string
  label: string
  value: number
}

export interface MarketEmotionTermConfig {
  key: string
  label: string
  weight: number
  low: number
  high: number
}

export interface MarketEmotionDimConfig {
  label: string
  weight: number
  terms: MarketEmotionTermConfig[]
}

export interface MarketEmotionConfig {
  dimensions: Record<string, MarketEmotionDimConfig>
  thresholds: { strong: number; warm: number; neutral: number; cold: number }
}

export interface MarketEmotionDimension {
  key: string
  label: string
  value: number
  weight: number
  terms: Array<MarketEmotionTermConfig & { raw?: number | null; score?: number | null }>
}

export interface MarketTrendDetailRow {
  code: string
  name: string
  price?: number | null
  pct?: number | null
  amount?: number | null
  turnoverRate?: number | null
  volRatio?: number | null
  value?: number | null
}

export interface MarketTrendDetail {
  metric: string
  title: string
  day: string
  indicatorLabel: string
  total: number
  rows: MarketTrendDetailRow[]
}

export interface MarketBreadthSide {
  stocks: number
  value: number
  ratio: number
}

export interface MarketBreadthWeight {
  covered: number
  total: number
  up: MarketBreadthSide
  flat: MarketBreadthSide
  down: MarketBreadthSide
}

export interface MarketNetValueChange {
  covered: number
  upIncrease: number
  downDecrease: number
  net: number
  upStocks: number
  downStocks: number
  flatStocks: number
  prevTotal: number
  currentTotal: number
  ratio: number
}

export interface MarketDashboardData {
  date: string
  time?: string
  realtime?: boolean
  empty?: boolean
  message?: string
  availableDates?: string[]
  indices?: MarketIndex[]
  breadth?: {
    total: number
    up: number
    down: number
    flat: number
    upPct: number
    downPct: number
    avgPct: number
    medianPct: number
    strongUp: number
    strongDown: number
  }
  distribution?: Array<{ label: string; count: number }>
  amount?: { total: number; avg: number }
  capBreadth?: MarketBreadthWeight
  holderBreadth?: MarketBreadthWeight
  netMarketValue?: MarketNetValueChange
  limit?: {
    up: number
    down: number
    broken: number
    maxBoards: number
    sealRate: number
    tiers: Array<{
      boards: number
      label: string
      count: number
      stocks?: Array<{ code: string; name: string; pct: number | null; sealFund: number | null }>
    }>
    upCodes?: string[]
    downCodes?: string[]
    total?: number
  }
  trend?: {
    ready: boolean
    counted: number
    full?: number
    thin?: number
    aboveMa5: number
    aboveMa20: number
    aboveMa60: number
    aboveMa5Pct: number
    aboveMa20Pct: number
    aboveMa60Pct: number
    newHigh: number
    newLow: number
  }
  activity?: {
    avgTurnover: number | null
    highTurnover: number
    avgVolRatio: number | null
    highVolPct: number
    counted: number
  }
  emotion?: {
    score: number
    label: string
    radar: MarketRadarItem[]
    dimensions?: MarketEmotionDimension[]
  }
  emotionMetrics?: Record<string, number>
  radar?: MarketRadarItem[]
  conceptRank?: { day?: string; leading: MarketRankItem[]; lagging: MarketRankItem[] }
  industryRank?: { leading: MarketRankItem[]; lagging: MarketRankItem[] }
  topGainers?: MarketStockRow[]
  topLosers?: MarketStockRow[]
  turnoverLeaders?: MarketStockRow[]
  activeLeaders?: MarketStockRow[]
  monitor?: Array<MarketStockRow & { price?: number | null; tag?: string | null }>
}

export interface ChanlunBar {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume?: number | null
  amount?: number | null
}

export interface ChanlunBi {
  i: number
  dir: 'UP' | 'DOWN' | string
  sure: boolean
  b: string
  e: string
  bv: number
  ev: number
}

export interface ChanlunSeg {
  i: number
  dir: 'UP' | 'DOWN' | string
  sure: boolean
  b: string
  e: string
  zs_n: number
}

export interface ChanlunZs {
  b: string
  e: string
  sure: boolean
  zg: number
  zd: number
  gg: number
  dd: number
  bi_n: number
}

export interface ChanlunBsp {
  d: string
  bs: 'B' | 'S'
  type: string
  px: number
  sure: boolean
}

export interface ChanlunLevel {
  bi: ChanlunBi[]
  seg: ChanlunSeg[]
  zs: ChanlunZs[]
  bsp: ChanlunBsp[]
  pos_vs_last_zs?: string | null
}

export interface ChanlunVerdict {
  action: string
  for_holder: string
  for_watcher: string
  stop_px?: number | null
  watch?: string[]
}

export interface ChanlunInvalidation {
  bsp: ChanlunBsp
  invalidation: { rule: string; px: number | null } | null
}

export interface ChanlunEngineResult {
  contract: string
  meta: {
    symbol: string
    asof: string
    bars_day: number
    engine: string
    config_hash: string
    stance: string
  }
  day: ChanlunLevel
  week: ChanlunLevel
  ma: {
    values: Record<string, number | null>
    state: { long: boolean; entangled: boolean } | null
  }
  signals: {
    fresh_bsp: ChanlunBsp[]
    week_day_confluence: Array<{ week: ChanlunBsp; day: ChanlunBsp }>
    actionable_date?: string
  }
  verdict: ChanlunVerdict
  invalidations: ChanlunInvalidation[]
  summary: {
    day: string
    week: string
    signal: string
    ma?: string
    verdict: string
  }
  caveats: string[]
}

export interface ChanlunResult {
  code: string
  name: string
  symbol: string
  asof?: string | null
  bars: ChanlunBar[]
  result: ChanlunEngineResult
  totalBars: number
}

export interface DashboardLayoutItem {
  i: string
  w: number
}

export interface ScreenerPreset {
  id: string
  name: string
  description: string
  rules: Record<string, unknown>
  ruleSummary: string[]
}

export interface ScreenerRow {
  code: string
  name: string
  price?: number | null
  pct?: number | null
  turnoverRate?: number | null
  volRatio?: number | null
  amount?: number | null
  totalMv?: number | null
  floatMv?: number | null
  ma20?: number | null
  ma60?: number | null
  ma20Dev?: number | null
  gain20?: number | null
  gain60?: number | null
  vol5Change?: number | null
  upDownVolRatio?: number | null
  ma20State?: string | null
  breakoutPullback?: boolean
  coreStrategy?: boolean
  amountRatio?: number | null
  high20Ratio?: number | null
  specialBoard?: boolean
  limitTrade?: boolean
  dragonCapture?: boolean
  dragonBreakoutDaysAgo?: number | null
  dragonBreakoutType?: string | null
  dragonPullbackDays?: number | null
  dragonSectorRank?: number | null
  hotConcepts?: string | null
  newHigh120?: boolean
  breakoutDaysAgo?: number | null
  breakoutPct?: number | null
  breakoutVolRatio?: number | null
  breakoutRetrace?: number | null
  pullbackVolRatio?: number | null
  newHigh60?: boolean
  broken?: boolean
  industry?: string | null
  tags?: string[]
  aiPicked?: boolean
  aiReason?: string
}

export interface ScreenerResult {
  day: string
  query?: string | null
  presetId?: string
  presetName?: string
  explain?: string | null
  rules: Record<string, unknown>
  ruleSummary: string[]
  universe: number
  matched: number
  limit: number
  sortBy: string
  rows: ScreenerRow[]
  aiSummary?: string | null
  aiPickedCount?: number
  aiReviewError?: string | null
}

export interface DataSourceInfo {
  key: string
  name: string
  category: '免费' | '需 Key' | string
  keyRequired: boolean
  description: string
  capabilities: string
  enabled: boolean
  hasKey: boolean
  apiKeyMasked: string
  updatedTime?: string | null
}

export interface DataSourceTestResult {
  key: string
  ok: boolean
  message: string
  latencyMs: number
}

export interface WatchlistItem {
  code: string
  name?: string | null
  /** 是否持有过（历史清仓/清仓自动加入） */
  everHeld?: boolean
  /** 所属行业（同花顺二级行业） */
  industry?: string | null
  createdTime?: string | null
  price?: number | null
  pct?: number | null
  volume?: number | null
  amount?: number | null
  turnoverRate?: number | null
  volRatio?: number | null
  high?: number | null
  low?: number | null
  open?: number | null
  preClose?: number | null
  marketCap?: number | null
  floatCap?: number | null
}

export interface WatchlistEvent {
  code: string
  type: 'ADD' | 'REMOVE' | string
  label: string
  date: string
  time: string
}

export interface WatchlistPayload {
  list: WatchlistItem[]
  time: string
}

export interface HotStockPlatform {
  key: string
  name: string
  description: string
  heatLabel: string
}

export interface HotStockItem {
  rank: number
  code: string
  name?: string | null
  price?: number | null
  pct?: number | null
  heatText?: string | null
  rankChg?: number | null
  industry?: string | null
  concepts?: string | null
  tag?: string | null
  extra?: string | null
}

export interface HotStockResult {
  platform: string
  name: string
  description: string
  heatLabel: string
  day: string
  updatedTime?: string | null
  source: 'live' | 'cache' | 'snapshot'
  count: number
  error?: string
  items: HotStockItem[]
}

export interface HotStockCompareItem {
  key: string
  name: string
  description: string
  heatLabel: string
  day?: string | null
  updatedTime?: string | null
  source?: string
  total: number
  listed: boolean
  rank?: number | null
  price?: number | null
  pct?: number | null
  heatText?: string | null
  rankChg?: number | null
  industry?: string | null
  concepts?: string | null
  tag?: string | null
  error?: string
}

export interface HotStockCompareResult {
  code: string
  name?: string | null
  platforms: HotStockCompareItem[]
}

export interface ConceptOverviewItem {
  code: string
  name: string
  pct: number | null
  amount: number | null
  mainInflow: number | null
  upCount: number | null
  downCount: number | null
  flatCount: number | null
  count: number | null
  upRate: number | null
  leaderName?: string | null
  leaderCode?: string | null
  leaderPct: number | null
  heatScore: number
  riskScore: number
  leaderScore: number
}

export interface ConceptRpsResult {
  dates: string[]
  columns: Record<string, Array<[string, number]>>
  conceptCount: number
}

export type IndustryOverviewItem = ConceptOverviewItem

export interface IndustryOverview {
  time: string
  date?: string
  total: number
  breadth: { up: number; down: number; flat: number }
  industries: IndustryOverviewItem[]
  availableDates?: string[]
  fallbackFrom?: string | null
}

export interface IndustryRpsResult {
  dates: string[]
  columns: Record<string, Array<[string, number]>>
  industryCount: number
}

export interface ConceptOverview {
  time: string
  date?: string
  total: number
  breadth: { up: number; down: number; flat: number }
  concepts: ConceptOverviewItem[]
  availableDates?: string[]
  /** 请求日期无快照时，实际展示的最近交易日 */
  fallbackFrom?: string | null
}

export interface ConceptStock {
  code: string
  name: string
  price: number
  pct: number
  volume: number
  amount: number
  turnoverRate: number
  pe: number
  volRatio: number
  marketCap: number
  floatCap: number
}

export interface ConceptStocksResult {
  code: string
  sort: string
  page: number
  pageSize: number
  total: number
  stocks: ConceptStock[]
}

export interface LimitLadderStock {
  code: string
  name?: string | null
  price?: number | null
  changePct?: number | null
  boards?: number | null
  status?: 'limit_up' | 'broken' | 'failed' | 'limit_down' | 'recovery' | null
  industry?: string | null
  boardType?: string | null
  sealFund?: number | null
  firstSealTime?: string | null
  lastSealTime?: string | null
  brokenTimes?: number | null
  ztDays?: number | null
  ztCount?: number | null
  limitStatDays?: number | null
}

export interface LimitLadderTier {
  boards: number
  label: string
  count: number
  stocks: LimitLadderStock[]
}

export interface LimitLadderResult {
  date: string
  latestDate: string
  direction: 'up' | 'down'
  counts: { up: number; down: number }
  tiers: LimitLadderTier[]
  brokenCount: number
  failedCount: number
  total: number
}

export interface CorporateAction {
  code: string
  /** 除权除息日 yyyy-MM-dd */
  exDate: string
  cashDivPer10?: number | null
  bonusRatioPer10?: number | null
  planProfile?: string | null
  reportDate?: string | null
}

export interface ShareholderPeriod {
  period: string
  holders: number | null
  change: number | null
  changeRatio: number | null
  avgShares: number | null
  avgAmount: number | null
  price: number | null
  focus?: string | null
  noticeDate?: string | null
}

export interface FundamentalFinancial {
  period: string
  revenue: number | null
  revenueYoy: number | null
  netProfit: number | null
  netProfitYoy: number | null
  grossMargin: number | null
  netMargin: number | null
  roe: number | null
  debtRatio: number | null
  eps: number | null
  cashPerShare: number | null
}

export interface StockProfile {
  name?: string
  industry?: string
  region?: string
  concepts?: string
  totalMv?: number
  floatMv?: number
  pe?: number
  pb?: number
  roe?: number
}

export interface PositionReviewReport {
  id: string
  code: string
  term?: string | null
  openTime?: string | null
  closeTime?: string | null
  content: string
  /** 最大持仓市值（收益率分母） */
  peakMarketValue?: number | null
  /** 收益率 = 最终收益 ÷ 最大持仓市值 */
  profitRate?: number | null
  createdTime?: string | null
  updatedTime?: string | null
}

export interface StockFundamentals {
  profile: StockProfile
  financials: FundamentalFinancial[]
  announcements: Array<{ date: string; title: string; column?: string | null }>
  news: Array<{ date: string; title: string; content?: string | null }>
  shareholders: ShareholderPeriod[]
}

export interface AiProviderSetting {
  provider: string
  baseUrl: string
  model: string
  active: boolean
  hasKey: boolean
  apiKeyMasked: string
  updatedTime?: string | null
}

export interface AiSettingsPayload {
  list: AiProviderSetting[]
  active: { provider: string; baseUrl: string; model: string; hasKey: boolean }
}

export interface AiTestResult {
  ok: boolean
  provider?: string
  baseUrl?: string
  model?: string
  status?: number | null
  latencyMs?: number | null
  message: string
  reply?: string | null
}

export interface AnalysisRisk {
  windowDays?: number
  startDate?: string
  endDate?: string
  bigMoveThreshold?: number
  bigMoveDays?: number
  bigUpDays?: number
  bigDownDays?: number
  maxUpPct?: number | null
  maxDownPct?: number | null
  avgAmplitude?: number | null
  highOpenDays?: number
  lowOpenDays?: number
  flatOpenDays?: number
  highOpenHighCloseDays?: number
  highOpenLowCloseDays?: number
  lowOpenHighCloseDays?: number
  lowOpenLowCloseDays?: number
  maxDrawdownPct?: number | null
  drawdownFromHighPct?: number | null
  reboundFromLowPct?: number | null
  halfYearChangePct?: number | null
  recent5Pct?: number | null
  recent20Pct?: number | null
  recent60Pct?: number | null
  limitUpDays?: number
  limitDownDays?: number
  maxConsecutiveLimitUp?: number
  close?: number | null
  ma20?: number | null
  ma60?: number | null
  belowMa20?: boolean
  belowMa60?: boolean
  prev20Low?: number | null
  prev60Low?: number | null
  broke20Low?: boolean
  broke60Low?: boolean
  broken?: boolean
  breakSignals?: string[]
  totalMv?: number | null
  floatMv?: number | null
  capClass?: string | null
  microCap?: boolean
  concepts?: string | null
  avgTurnover5?: number | null
  avgTurnover20?: number | null
  negativeCount?: number
  negativeAnnouncements?: string[]
  negativeNews?: string[]
}

export interface SentimentPost {
  platform: string
  platformName: string
  title: string
  author?: string | null
  time?: string | null
  clicks?: number | string | null
  replies?: number | string | null
  sentiment: 'bull' | 'bear' | 'neutral' | string
  url?: string | null
}

export interface SentimentPlatform {
  key: string
  name: string
  available: boolean
  count: number
  bullish?: number
  bearish?: number
  neutral?: number
  bullRatio?: number
  clicks?: number | string | null
  votesBull?: number | string | null
  votesBear?: number | string | null
  voteSection?: string | null
  message?: string | null
}

export interface AnalysisSentiment {
  code: string
  updatedAt?: string
  total: number
  bullish: number
  bearish: number
  neutral: number
  bullPct: number
  bearPct: number
  neutralPct: number
  bullRatio: number
  label: string
  platforms?: SentimentPlatform[]
  keywords?: {
    bullish?: Array<{ word: string; count: number }>
    bearish?: Array<{ word: string; count: number }>
  }
  samples?: SentimentPost[]
  posts?: SentimentPost[]
  message?: string | null
}

export interface AnalysisReport {
  id: string
  code: string
  name?: string | null
  focus?: string | null
  content: string
  summary?: string | null
  closePrice?: number | null
  levelsJson?: string | null
  riskJson?: string | null
  sentimentJson?: string | null
  industryChainJson?: string | null
  createdTime?: string | null
}

export interface IndustryChainPeer {
  code: string
  name?: string | null
  totalMv?: number | null
  floatMv?: number | null
  mvSharePct?: number | null
  revenue?: number | null
  revenueYoy?: number | null
  revenueSharePct?: number | null
  period?: string | null
  isTarget?: boolean
}

export interface AnalysisIndustryChain {
  available: boolean
  code?: string | null
  message?: string | null
  dataDay?: string | null
  methodNote?: string | null
  industry?: { code: string; name: string; peerCount: number } | null
  valuation?: {
    totalMv?: number | null
    floatMv?: number | null
    industryTotalMv?: number | null
    rankInIndustry?: number | null
    rankedCount?: number | null
    sharePct?: number | null
  } | null
  revenue?: {
    period?: string | null
    companyRevenue?: number | null
    companyRevenueYoy?: number | null
    sampleCount?: number | null
    sampleTotalRevenue?: number | null
    sharePct?: number | null
    rankInSample?: number | null
  } | null
  peers?: IndustryChainPeer[]
}

export interface TradeScoreStats {
  /** 以下字段仅在查询单笔评分时有值；get_stats 返回聚合统计时为 null */
  tradeId: string | null
  code: string | null
  tradeTime: string | null
  opt: number | null
  totalScore: number | null
  dimensionScores: Record<string, number> | null
  scoreDescription: string | null
  profitRate: number | null
  holdDays: number | null
  /** 聚合统计字段 */
  avgScore: number | null
  highScore: number | null
  lowScore: number | null
  scoreCount: number | null
  scoreDistribution: Record<string, number> | null
}

export interface StockQuotation {
  id: string
  day: string
  high: number
  low: number
  open: number
  close: number
  code: string
  lastClose: number | null
  offsetValue: number | null
  offsetRate: number | null
  turnoverRate: number | null
  turnover: number | null
  turnoverValue: number | null
}

/** 单只股票当日分时（分钟线） */
export interface IntradayQuote {
  code: string
  /** 昨收 */
  preClose: number
  /** 是否取到了真实分时 */
  available: boolean
  /** 数据所属交易日 yyyy-MM-dd（未开盘时是上一个交易日） */
  day: string
  /** 数据源（东财/新浪） */
  source: string
  /** 时间 HH:mm */
  times: string[]
  /** 与 times 对应的价格 */
  prices: number[]
  /** 与 times 对应的成交量（手） */
  volumes: number[]
}

export interface TradePoint {
  day: string
  vol: number
  price: number
  /** B=买 S=卖 T=做T C=清仓 */
  name: string
  tradeDetails: TradeDetail[]
}

/**
 * 历史清仓交易的评分（对应后端 HistoryScoreVO）。
 *
 * 六维：超额收益 25 / 收益率 20 / 风险控制 20 / 执行质量 15 / 绝对盈亏 10 / 成本磨损 10
 */
export interface HistoryScore {
  code: string
  term: string
  name?: string | null
  profit: number
  holdDays: number
  avgMarketValue: number
  peakMarketValue: number
  returnRate: number
  benchmarkRate: number | null
  excessReturn: number | null
  maxDrawdown: number
  feeTotal: number
  feeRatio: number
  tradesPerMonth: number
  tradeCount: number
  buyPercentile: number
  sellPercentile: number
  profitPercentile: number
  dimensionScores: Record<string, number>
  totalScore: number
  scoreDescription: string
}

/** 当前持仓的当日分时盈亏（对应后端 IntradayProfitVO） */
export interface IntradayProfit {
  day: string
  today: boolean
  status: 'PRE_OPEN' | 'TRADING' | 'BREAK' | 'CLOSED' | 'NO_DATA'
  times: string[]
  profits: number[]
  dayProfit: number
  currentProfit: number
  currentMarketValue: number
  prevCloseProfit: number
  updatedAt: string
  /** 各持仓最新价（code → 价格），表格/饼图复用这份快照 */
  prices: Record<string, number>
  /** 每只股票的当日盈亏（含当天清仓的股票） */
  todayProfits: Record<string, number>
  /** 每只股票的当日盈亏比例（0.0123 = +1.23%） */
  todayProfitRates: Record<string, number>
  /** 每只股票的昨收价（算当日涨跌幅用） */
  prevCloses: Record<string, number>
  missing: string[]
  positionCount: number
}

/** 交易计算进度（对应后端 ComputeProgress） */
export interface ComputeProgress {
  taskId: string | null
  mode: 'ALL' | 'FROM' | null
  startDay: string | null
  status: 'IDLE' | 'RUNNING' | 'SUCCESS' | 'FAILED'
  phase: string | null
  totalCodes: number
  doneCodes: number
  percent: number
  currentCode: string | null
  startTime: number
  endTime: number
  costMs: number
  positionDayRows: number
  historyRows: number
  tradeUpdates: number
  message: string | null
  error: string | null
  logs: string[]
}

export interface BacktestStrategy {
  name: string
  description: string
  params: Array<{
    name: string
    description: string
    defaultValue: string
    type: string
    options: string[] | null
  }>
}

// ===== API 方法 =====

/**
 * 排序字段名映射。
 *
 * ⚠️ 后端 raw_query 的 field 参数直接拼进 SQL 的 ORDER BY，传 camelCase 会报
 *    「服务器内部错误」（列不存在）。必须转成数据库列名。
 */
const SORT_FIELD_MAP: Record<string, string> = {
  tradeTime: 'trade_time',
  transFee: 'trans_fee',
  createdTime: 'created_time',
  updatedTime: 'updated_time',
  code: 'code',
  opt: 'opt',
  price: 'price',
  vol: 'vol',
  commission: 'commission',
  tax: 'tax',
}

function toSortField(field: string | undefined): string | undefined {
  if (!field) return undefined
  return SORT_FIELD_MAP[field] ?? field
}

export const api = {
  // 仪表盘
  dashboard: () => request<DashboardData>('dashboard'),

  /** 单只股票的实时最新价（买卖表单选中股票后回显） */
  realtimePrice: (code: string) =>
    request<number>(`quota/price/latest/${encodeURIComponent(code)}`, {
      quiet: true,
      timeoutMs: 15_000,
    }),

  // 股票信息
  stockInfo: () => request<StockInfo[]>('stockInfo'),
  historyStocks: () => request<StockInfo[]>('historyStocks'),
  /**
   * 标的搜索（服务端分层匹配：代码前缀 > 拼音首字母前缀 > 名称前缀 > 包含）
   * @param q     关键字
   * @param limit 返回上限，默认 20
   * @param types 类型过滤，如 "GP-A,GP-A-KCB,ETF"；不传则不过滤
   */
  suggestStocks: (q: string, limit = 20, types?: string) => {
    const qs = new URLSearchParams({ q, limit: String(limit) })
    if (types) qs.append('types', types)
    return request<StockInfo[]>(`suggestStocks?${qs.toString()}`, { quiet: true })
  },

  // 持仓
  currentPositions: () => request<Position[]>('position/current_positions'),
  computeTodayProfit: () =>
    request<{
      day: string
      status: string
      dayProfit: number
      currentProfit: number
      currentMarketValue: number
      positionCount: number
      updatedAt?: string | null
      computedAt?: string
    }>('position/compute_today', { method: 'POST' }),

  historyPositions: (params: {
    pageSize: number
    pageNo: number
    order?: string
    field?: string
    code?: string
  }) => {
    // ⚠️ 该接口的 field/order 走 query params，body 只放 code
    //    （与旧版前端一致；field 用 camelCase，后端自行映射）
    const qs = new URLSearchParams({
      pageSize: String(params.pageSize),
      pageNo: String(params.pageNo),
    })
    if (params.order) qs.append('order', params.order)
    if (params.field) qs.append('field', params.field)
    return requestPaged<HistoryPosition>(`position/stock_history_positions?${qs.toString()}`, {
      method: 'POST',
      body: JSON.stringify({ code: params.code }),
    })
  },

  dayPosition: (day: string) =>
    request<Record<string, unknown> | null>('position/day_position', {
      method: 'POST',
      body: JSON.stringify({ day }),
    }),

  computePosition: (start: string) =>
    request<null>(`position/compute?start=${start}`, {
      timeoutMs: COMPUTE_REQUEST_TIMEOUT_MS,
    }),

  // 新增交易记录（买入/卖出）
  createTrade: (payload: {
    code: string
    tradeTime: string
    vol: number
    price: number
    commission?: number
    tax?: number
    opt: boolean
  }) =>
    request<number>('trade_details', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // 交易明细
  tradeDetails: (params: {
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
  }) => {
    const qs = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        qs.append(k, k === 'field' ? (toSortField(String(v)) ?? String(v)) : String(v))
      }
    })
    return requestPaged<TradeDetail>(`trade_details/raw_query?${qs.toString()}`)
  },

  tradePoints: (code: string, start: string, end: string, term: string) =>
    request<TradePoint[]>(
      `trade_details/trade_points?code=${code}&start=${start}&end=${end}&term=${term}`,
    ),

  currentTradePoints: (code: string) =>
    request<TradePoint[]>(`trade_details/trade_points/current?code=${code}`),

  /**
   * 上传交易记录。
   * 不再指定券商：后端 AutoDetectParser 按表头自动识别列，
   * 并校验文件是否包含必要列（成交日期/成交时间/证券代码/操作/成交数量/成交价格/手续费/印花税）。
   */
  uploadRecords: (file: File) => {
    const form = new FormData()
    form.append('recordFile', file)
    return request<TradeDetail[]>('trade_details/upload_records', {
      method: 'POST',
      body: form,
      timeoutMs: 120_000,
    })
  },

  // 盈亏
  // ⚠️ 两个接口结构不同：
  //    profit/stats  → { 日期: 单个统计对象 }
  //    profit/history→ { 日期: 该日各持仓的数组 }
  profitStats: (period: string) => request<Record<string, ProfitDayStat>>(`profit/stats?period=${period}`),
  profitHistory: (start: string, end: string) =>
    request<Record<string, ProfitDayStat[]>>(`profit/history?start=${start}&end=${end}`),
  /** 每只股票的综合统计（盈亏分析页） */
  stockStats: () => request<StockStat[]>('profit/stock_stats'),
  /** 盈亏日历：按 日/月/年 聚合，返回 { 周期key: 盈亏 } */
  profitCalendar: (unit: 'day' | 'month' | 'year', start: string, end: string) =>
    request<Record<string, number>>(
      `profit/calendar?unit=${unit}&start=${start}&end=${end}`,
    ),

  // 评分
  tradeScoreStats: () => request<TradeScoreStats>('trade_score/get_stats'),

  // 批量评分（异步任务）
  scoreAsync: (mode: 'all' | 'missing' | 'recent', days?: number) => {
    const qs = new URLSearchParams({ mode })
    if (days) qs.append('days', String(days))
    return request<ComputeProgress>(`position/score/async?${qs.toString()}`, {
      method: 'POST',
      quiet: true,
      timeoutMs: 30_000,
    })
  },
  scoreProgress: () =>
    request<ComputeProgress>('position/score/progress', { quiet: true, timeoutMs: 10_000 }),
  /** 单笔重算并写库 */
  recalculateScore: (code: string, term: string) =>
    request<HistoryScore>(
      `position/score/recalculate?code=${encodeURIComponent(code)}&term=${encodeURIComponent(term)}`,
      { method: 'POST', timeoutMs: 30_000 },
    ),

  // 历史清仓交易评分
  historyScore: (code: string, term: string) =>
    request<HistoryScore>(
      `position/history_score?code=${encodeURIComponent(code)}&term=${encodeURIComponent(term)}`,
    ),

  // 当前持仓当日分时盈亏
  intradayProfit: () =>
    request<IntradayProfit>('position/intraday_profit', { quiet: true, timeoutMs: 30_000 }),
  /** 已归档的分时盈亏交易日（倒序） */
  intradayProfitDays: (limit = 120) => request<string[]>(`position/intraday_profit/days?limit=${limit}`),
  /** 某个交易日已归档的分时盈亏曲线 */
  intradayProfitHistory: (day: string) =>
    request<{
      day: string
      times: string[]
      profits: number[]
      marketValues: number[]
      currentProfits: number[]
    }>(`position/intraday_profit/history?day=${encodeURIComponent(day)}`),

  // 交易计算（异步任务）
  /** 提交计算任务：mode=all 全量（/position/computeAll）；mode=from 从 startDay 起（/position/compute?start=） */
  computeAsync: (mode: 'all' | 'from', startDay?: string) => {
    const qs = new URLSearchParams({ mode })
    if (startDay) qs.append('startDay', startDay)
    return request<ComputeProgress>(`position/compute/async?${qs.toString()}`, {
      method: 'POST',
      quiet: true,
      timeoutMs: 30_000,
    })
  },
  /** 查询计算进度 */
  computeProgress: () =>
    request<ComputeProgress>('position/compute/progress', { quiet: true, timeoutMs: 10_000 }),

  // 回测
  backtestStrategies: () => request<BacktestStrategy[]>('backtest/strategies'),

  // 系统任务管理
  systemTasks: () => request<SystemTasksPayload>('system/tasks'),
  taskRuns: (taskKey: string | null, page: number, pageSize: number) => {
    const q = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
    if (taskKey) q.set('taskKey', taskKey)
    return request<Paged<TaskRunLogInfo>>(`system/task_runs?${q.toString()}`)
  },
  aiTasks: (params: { type?: string | null; status?: string | null; page: number; pageSize: number }) => {
    const q = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) })
    if (params.type) q.set('type', params.type)
    if (params.status) q.set('status', params.status)
    return request<AiTasksPayload>(`system/ai_tasks?${q.toString()}`)
  },
  runSystemTask: (key: string) =>
    request<boolean>(`system/tasks/${encodeURIComponent(key)}/run`, { method: 'POST' }),
  aiTaskContent: (type: string, id: string) =>
    request<{ type: string; id: string; content: string }>(
      `system/ai_tasks/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
    ),

  // 市场看板
  marketDashboard: (date?: string | null, refresh = false) => {
    const q = new URLSearchParams()
    if (date) q.set('date', date)
    if (refresh) q.set('refresh', '1')
    const qs = q.toString()
    return request<MarketDashboardData>(`market_dashboard${qs ? `?${qs}` : ''}`)
  },
  marketDashboardDates: (limit = 120) => request<string[]>(`market_dashboard/dates?limit=${limit}`),
  marketDashboardLayout: () => request<DashboardLayoutItem[]>('market_dashboard/layout'),
  saveMarketDashboardLayout: (layout: DashboardLayoutItem[]) =>
    request<boolean>('market_dashboard/layout', { method: 'POST', body: JSON.stringify({ layout }) }),
  resetMarketDashboardLayout: () =>
    request<boolean>('market_dashboard/layout/reset', { method: 'POST' }),
  marketDashboardTrendDetail: (metric: string, day?: string | null, limit = 200) => {
    const q = new URLSearchParams({ metric, limit: String(limit) })
    if (day) q.set('day', day)
    return request<MarketTrendDetail>(`market_dashboard/trend_detail?${q.toString()}`)
  },
  marketDashboardEmotionConfig: () => request<MarketEmotionConfig>('market_dashboard/emotion_config'),
  saveMarketDashboardEmotionConfig: (config: MarketEmotionConfig) =>
    request<MarketDashboardData['emotion']>('market_dashboard/emotion_config', {
      method: 'POST',
      body: JSON.stringify({ config }),
    }),
  marketDashboardIndustryStocks: (code: string) =>
    request<Array<MarketStockRow & { price?: number | null }>>(
      `market_dashboard/industry_stocks?code=${encodeURIComponent(code)}`,
    ),

  // 选股器
  screenerPresets: () => request<ScreenerPreset[]>('screener/presets'),
  saveScreenerPresetOrder: (order: string[]) =>
    request<string[]>('screener/preset_order', {
      method: 'POST',
      body: JSON.stringify({ order }),
    }),
  screenerRun: (payload: {
    presetId?: string
    query?: string
    rules?: Record<string, unknown>
    aiReview?: boolean
  }) =>
    request<ScreenerResult>('screener/run', {
      method: 'POST',
      body: JSON.stringify(payload),
      // 全市场特征计算 + 自然语言解析/候选股 AI 复核可能较慢，避免 30 秒默认超时
      timeoutMs: 300_000,
    }),

  // 数据源管理
  dataSources: () => request<DataSourceInfo[]>('data_sources'),
  saveDataSource: (key: string, payload: { enabled?: boolean; apiKey?: string }) =>
    request<boolean>(`data_sources/${encodeURIComponent(key)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  testDataSource: (key: string) =>
    request<DataSourceTestResult>(`data_sources/${encodeURIComponent(key)}/test`, { method: 'POST' }),

  // 缠论解股
  chanlunAnalyze: (code: string) =>
    request<ChanlunResult>(`chanlun/analyze?code=${encodeURIComponent(code)}`, { timeoutMs: 60_000 }),

  // 人气热股
  hotStockPlatforms: () => request<HotStockPlatform[]>('hot_stock/platforms'),
  hotStocks: (platform: string, refresh = false) =>
    request<HotStockResult>(
      `hot_stock?platform=${encodeURIComponent(platform)}${refresh ? '&refresh=1' : ''}`,
      { timeoutMs: 30_000 },
    ),
  hotStockCompare: (code: string) =>
    request<HotStockCompareResult>(`hot_stock/compare?code=${encodeURIComponent(code)}`, {
      timeoutMs: 30_000,
    }),

  // 自选股
  watchlist: () => request<WatchlistPayload>('watchlist'),
  watchStatus: (code: string) => request<boolean>(`watchlist/status?code=${encodeURIComponent(code)}`),
  watchlistEvents: (code: string) =>
    request<WatchlistEvent[]>(`watchlist/events?code=${encodeURIComponent(code)}`),
  addWatch: (code: string, name?: string | null) =>
    request<boolean>('watchlist', { method: 'POST', body: JSON.stringify({ code, name }) }),
  removeWatch: (code: string) =>
    request<boolean>(`watchlist/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  // 概念分析
  conceptOverview: (date?: string | null, refresh = false) => {
    const q = new URLSearchParams()
    if (date) q.set('date', date)
    if (refresh) q.set('refresh', '1')
    const qs = q.toString()
    return request<ConceptOverview>(`concept_analysis/overview${qs ? `?${qs}` : ''}`)
  },
  conceptDates: (limit = 120) => request<string[]>(`concept_analysis/dates?limit=${limit}`),
  conceptRps: (days = 12) => request<ConceptRpsResult>(`concept_analysis/rps?days=${days}`),
  conceptStocks: (code: string, sort: 'pct' | 'amount' | 'turnover' = 'pct', page = 1, pageSize = 30) => {
    const q = new URLSearchParams({ code, sort, page: String(page), pageSize: String(pageSize) })
    return request<ConceptStocksResult>(`concept_analysis/stocks?${q.toString()}`)
  },

  // 行业分析
  industryOverview: (date?: string | null, refresh = false) => {
    const q = new URLSearchParams()
    if (date) q.set('date', date)
    if (refresh) q.set('refresh', '1')
    const qs = q.toString()
    return request<IndustryOverview>(`industry_analysis/overview${qs ? `?${qs}` : ''}`)
  },
  industryDates: (limit = 120) => request<string[]>(`industry_analysis/dates?limit=${limit}`),
  industryRps: (days = 12) => request<IndustryRpsResult>(`industry_analysis/rps?days=${days}`),
  industryStocks: (code: string, sort: 'pct' | 'amount' | 'turnover' = 'pct', page = 1, pageSize = 30) => {
    const q = new URLSearchParams({ code, sort, page: String(page), pageSize: String(pageSize) })
    return request<ConceptStocksResult>(`industry_analysis/stocks?${q.toString()}`)
  },

  // 连板梯队
  limitLadder: (date?: string | null, direction: 'up' | 'down' = 'up') => {
    const q = new URLSearchParams()
    if (date) q.set('date', date)
    q.set('direction', direction)
    return request<LimitLadderResult>(`limit_ladder?${q.toString()}`)
  },

  // 分红送转 / 除权事件
  corporateActions: (code: string, days = 180) =>
    request<CorporateAction[]>(
      `stock_analysis/corporate_actions?code=${encodeURIComponent(code)}&days=${days}`,
    ),

  // 清仓交易 AI 复盘
  positionReview: (code: string, openTime: string) =>
    request<PositionReviewReport | null>(
      `position/review?code=${encodeURIComponent(code)}&openTime=${encodeURIComponent(openTime)}`,
    ),

  // AI 分析外部数据（基本面 / 财务 / 公告 / 新闻 / 股东人数）
  stockFundamentals: (code: string, refresh = false) =>
    request<StockFundamentals>(
      `stock_analysis/fundamentals?code=${encodeURIComponent(code)}${refresh ? '&refresh=1' : ''}`,
    ),

  // AI 设置
  aiSettings: () => request<AiSettingsPayload>('ai/settings'),
  saveAiSetting: (payload: { provider: string; baseUrl: string; apiKey: string; model: string }) =>
    request<boolean>('ai/settings', { method: 'POST', body: JSON.stringify(payload) }),
  setActiveAi: (provider: string) =>
    request<boolean>('ai/settings/active', {
      method: 'POST',
      body: JSON.stringify({ provider }),
    }),
  testAiSetting: (payload: { provider: string; baseUrl: string; apiKey: string; model: string }) =>
    request<AiTestResult>('ai/settings/test', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 60_000,
    }),

  // AI 个股分析
  stockLevels: (code: string, days = 120) =>
    request<StockLevels>(`stock_analysis/levels?code=${encodeURIComponent(code)}&days=${days}`),
  analysisReports: (limit = 100) => request<AnalysisReport[]>(`stock_analysis/reports?limit=${limit}`),
  stockSentiment: (code: string, refresh = false) =>
    request<AnalysisSentiment>(`stock_analysis/sentiment?code=${encodeURIComponent(code)}${refresh ? '&refresh=1' : ''}`),
  saveAnalysisReport: (payload: Partial<AnalysisReport>) =>
    request<AnalysisReport>('stock_analysis/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteAnalysisReport: (id: string) =>
    request<boolean>(`stock_analysis/reports/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // 行情
  /** 区间内的交易日（盈亏日历用来标记休市） */
  tradeDays: (start: string, end: string) =>
    request<string[]>(`quota/trade_days?start=${start}&end=${end}`),
  /** 当日分时（分钟线） */
  intradayQuote: (code: string) => request<IntradayQuote>(`quota/intraday/${code}`),
  /** 已归档分时的交易日（倒序） */
  intradayArchiveDays: (code: string) => request<string[]>(`quota/intraday/archive/days/${code}`),
  /** 某个归档日的分时 */
  intradayArchive: (code: string, day: string) =>
    request<IntradayQuote>(`quota/intraday/archive/${code}?day=${encodeURIComponent(day)}`),
  /** 手动归档某天分时（day 默认今天，code 可选） */
  archiveIntraday: (day?: string, code?: string) => {
    const q = new URLSearchParams()
    if (day) q.set('day', day)
    if (code) q.set('code', code)
    const qs = q.toString()
    return request<{ day: string; codes: number; archivedCodes: number; rows: number; skipped: number }>(
      `quota/intraday/archive${qs ? `?${qs}` : ''}`,
      { method: 'POST' },
    )
  },
  /** 最近 N 个交易日的分时（升序），用于 5 日连续走势 */
  intradayDays: (code: string, days = 5) =>
    request<IntradayQuote[]>(`quota/intraday/days/${code}?days=${days}`),
  kline: (code: string, start: string, end: string) =>
    request<StockQuotation[]>(`quota/kline/day?code=${code}&start=${start}&end=${end}`),
}
