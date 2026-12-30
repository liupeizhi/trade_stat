import { useEffect, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BarChart3,
  TrendingUp,
  Search,
  Sparkles,
  Flame,
  Layers,
  LineChart,
  Upload,
  Wallet,
  History,
  CalendarRange,
  Sun,
  Moon,
  ListOrdered,
  ChevronLeft,
  Palette,
  Calculator,
  Star,
  Percent,
  KeyRound,
  ListChecks,
  Database,
  Filter,
  Gauge,
  CandlestickChart,
  Building2,
} from 'lucide-react'
import { cn } from '@/lib/cn'
import { toggleTheme, useTheme } from '@/lib/theme'
import { ToastContainer } from '@/components/Toast'
import { ThemeSettings } from '@/components/ThemeSettings'
import { useStockInfo } from '@/lib/useSharedQueries'
import { setCodeMap } from '@/lib/codeMap'
import type { StockInfo } from '@/lib/api'

const NAV = [
  {
    group: '分析',
    items: [
      { to: '/analysis/dashboard', label: '分析总览', icon: LineChart },
      { to: '/analysis/market', label: '市场看板', icon: Gauge },
      { to: '/analysis/score', label: '交易评分', icon: BarChart3 },
      { to: '/analysis/profit', label: '盈亏分析', icon: TrendingUp },
      { to: '/analysis/stock', label: '个股分析', icon: Search },
      { to: '/analysis/ai', label: 'AI 分析', icon: Sparkles },
      { to: '/analysis/chanlun', label: '缠论解股', icon: CandlestickChart },
      { to: '/analysis/limit-ladder', label: '连板梯队', icon: Flame },
      { to: '/analysis/hot-stocks', label: '人气热股', icon: TrendingUp },
      { to: '/analysis/concept', label: '概念分析', icon: Layers },
      { to: '/analysis/industry', label: '行业分析', icon: Building2 },
      { to: '/analysis/screener', label: '选股器', icon: Filter },
    ],
  },
  {
    group: '仓位',
    items: [
      { to: '/position/current', label: '当前持仓', icon: Wallet },
      { to: '/watchlist', label: '自选股', icon: Star },
      { to: '/position/history', label: '历史清仓', icon: History },
      { to: '/position/calendar', label: '盈亏日历', icon: CalendarRange },
    ],
  },
  {
    group: '交易',
    items: [
      { to: '/trade/details', label: '交易记录', icon: ListOrdered },
      { to: '/trade/upload', label: '上传交易', icon: Upload },
    ],
  },
  {
    group: '系统设置',
    items: [
      { to: '/settings/compute', label: '交易计算', icon: Calculator },
      { to: '/settings/score', label: '评分管理', icon: Star },
      { to: '/settings/fee', label: '费率设置', icon: Percent },
      { to: '/settings/ai', label: 'AI 设置', icon: KeyRound },
      { to: '/settings/tasks', label: '任务管理', icon: ListChecks },
      { to: '/settings/sources', label: '数据源', icon: Database },
    ],
  },
]

export function Layout() {
  const theme = useTheme()
  const location = useLocation()
  const [collapsed, setCollapsed] = useState(false)
  const [themeSettingsOpen, setThemeSettingsOpen] = useState(false)

  // 预取股票表并缓存 codeMap，各表格用代码查名称
  const { data: stockInfo } = useStockInfo()
  useEffect(() => {
    if (!stockInfo?.length) return
    const map: Record<string, { code: string; name: string; spelling: string }> = {}
    stockInfo.forEach((s: StockInfo) => {
      map[s.code] = { code: s.code, name: s.name, spelling: s.spelling }
    })
    setCodeMap(map)
  }, [stockInfo])

  const currentPath = useMemo(() => location.pathname, [location.pathname])

  return (
    <div className="flex h-full min-h-full bg-base text-foreground">
      {/* 侧栏 */}
      <aside
        className={cn(
          'flex shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200',
          collapsed ? 'w-[64px]' : 'w-[208px]',
        )}
      >
        {/* Logo */}
        <div className="flex h-14 items-center gap-2 border-b border-border px-4">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent">
            <LineChart size={16} />
          </div>
          {!collapsed && (
            <span className="truncate text-sm font-semibold tracking-tight">TradeStat</span>
          )}
        </div>

        {/* 导航 */}
        <nav className="tf-nav-scroll flex-1 overflow-y-auto py-3">
          {NAV.map((section) => (
            <div key={section.group} className="mb-4 px-2">
              {!collapsed && (
                <div className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-muted">
                  {section.group}
                </div>
              )}
              {section.items.map((item) => {
                const Icon = item.icon
                const active = currentPath === item.to
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      'mb-0.5 flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                      active
                        ? 'bg-accent/12 font-medium text-accent'
                        : 'text-secondary hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <Icon size={15} className="shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </NavLink>
                )
              })}
            </div>
          ))}
        </nav>

        {/* 底部：主题定制 + 明暗切换 + 折叠 */}
        <div className="flex items-center gap-1 border-t border-border p-2">
          <button
            onClick={() => setThemeSettingsOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-secondary transition-colors hover:bg-elevated hover:text-foreground"
            title="主题定制（字号/文字颜色/强调色）"
          >
            <Palette size={15} />
          </button>
          <button
            onClick={() => toggleTheme()}
            className="flex h-8 flex-1 items-center gap-2 rounded-md px-2 text-[13px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
            title={theme === 'dark' ? '切换到亮色' : '切换到暗色'}
          >
            {theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
            {!collapsed && <span>{theme === 'dark' ? '暗色' : '亮色'}</span>}
          </button>
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-secondary transition-colors hover:bg-elevated hover:text-foreground"
            title={collapsed ? '展开侧栏' : '收起侧栏'}
          >
            <ChevronLeft
              size={15}
              className={cn('transition-transform', collapsed && 'rotate-180')}
            />
          </button>
        </div>
      </aside>

      {/* 主内容 */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1600px] p-6">
          <Outlet />
        </div>
      </main>

      <ToastContainer />

      <ThemeSettings open={themeSettingsOpen} onClose={() => setThemeSettingsOpen(false)} />
    </div>
  )
}
