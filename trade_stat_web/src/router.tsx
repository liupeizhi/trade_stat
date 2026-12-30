import { lazy, Suspense } from 'react'
import { createBrowserRouter } from 'react-router-dom'
import { Layout } from '@/components/Layout'
import { PageLoading } from '@/components/PageLoading'
import { RouteError } from '@/components/RouteError'

// 页面全部 lazy 加载，避免首屏打包所有页面（echarts / framer-motion 等重库）
const Dashboard = lazy(() => import('@/pages/analysis/Dashboard'))
const Score = lazy(() => import('@/pages/analysis/Score'))
const Backtest = lazy(() => import('@/pages/analysis/Backtest'))
const ProfitAnalysis = lazy(() => import('@/pages/analysis/ProfitAnalysis'))
const StockAnalysis = lazy(() => import('@/pages/analysis/StockAnalysis'))
const AiAnalysis = lazy(() => import('@/pages/analysis/AiAnalysis'))
const ChanlunPage = lazy(() => import('@/pages/analysis/Chanlun'))
const LimitLadderPage = lazy(() => import('@/pages/analysis/LimitLadder'))
const ConceptAnalysisPage = lazy(() => import('@/pages/analysis/ConceptAnalysis'))
const IndustryAnalysisPage = lazy(() => import('@/pages/analysis/IndustryAnalysis'))
const MarketDashboardPage = lazy(() => import('@/pages/analysis/MarketDashboard'))
const StockScreenerPage = lazy(() => import('@/pages/analysis/StockScreener'))
const HotStocksPage = lazy(() => import('@/pages/analysis/HotStocks'))
const WatchlistPage = lazy(() => import('@/pages/Watchlist'))
const DataSourcesPage = lazy(() => import('@/pages/settings/DataSources'))
const Current = lazy(() => import('@/pages/position/Current'))
const History = lazy(() => import('@/pages/position/History'))
const ProfitCalendar = lazy(() => import('@/pages/position/ProfitCalendar'))
const TradeDetails = lazy(() => import('@/pages/trade/Details'))
const TradeUpload = lazy(() => import('@/pages/trade/Upload'))
const Compute = lazy(() => import('@/pages/settings/Compute'))
const ScoreSettings = lazy(() => import('@/pages/settings/Score'))
const FeeSettingsPage = lazy(() => import('@/pages/settings/FeeSettings'))
const AiSettingsPage = lazy(() => import('@/pages/settings/AiSettings'))
const TasksPage = lazy(() => import('@/pages/settings/Tasks'))
const NotFound = lazy(() => import('@/pages/NotFound'))

function withSuspense(node: React.ReactNode) {
  return <Suspense fallback={<PageLoading />}>{node}</Suspense>
}

/**
 * 路由表 —— 路径与旧版 (UmiJS config/routes.js) 完全一致，不做改动，
 * 保证书签、外部脚本、后端跳转继续可用。
 */
export const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: withSuspense(<Dashboard />) },
      { path: 'analysis/dashboard', element: withSuspense(<Dashboard />) },
      { path: 'analysis/market', element: withSuspense(<MarketDashboardPage />) },
      { path: 'analysis/screener', element: withSuspense(<StockScreenerPage />) },
      { path: 'analysis/score', element: withSuspense(<Score />) },
      { path: 'analysis/backtest', element: withSuspense(<Backtest />) },
      { path: 'analysis/profit', element: withSuspense(<ProfitAnalysis />) },
      { path: 'analysis/stock', element: withSuspense(<StockAnalysis />) },
      { path: 'analysis/ai', element: withSuspense(<AiAnalysis />) },
      { path: 'analysis/chanlun', element: withSuspense(<ChanlunPage />) },
      { path: 'analysis/limit-ladder', element: withSuspense(<LimitLadderPage />) },
      { path: 'analysis/concept', element: withSuspense(<ConceptAnalysisPage />) },
      { path: 'analysis/industry', element: withSuspense(<IndustryAnalysisPage />) },
      { path: 'analysis/hot-stocks', element: withSuspense(<HotStocksPage />) },
      { path: 'position/current', element: withSuspense(<Current />) },
      { path: 'watchlist', element: withSuspense(<WatchlistPage />) },
      { path: 'position/history', element: withSuspense(<History />) },
      { path: 'position/calendar', element: withSuspense(<ProfitCalendar />) },
      { path: 'trade/details', element: withSuspense(<TradeDetails />) },
      { path: 'trade/upload', element: withSuspense(<TradeUpload />) },
      { path: 'settings/compute', element: withSuspense(<Compute />) },
      { path: 'settings/score', element: withSuspense(<ScoreSettings />) },
      { path: 'settings/fee', element: withSuspense(<FeeSettingsPage />) },
      { path: 'settings/ai', element: withSuspense(<AiSettingsPage />) },
      { path: 'settings/tasks', element: withSuspense(<TasksPage />) },
      { path: 'settings/sources', element: withSuspense(<DataSourcesPage />) },
      { path: '*', element: withSuspense(<NotFound />) },
    ],
  },
])
