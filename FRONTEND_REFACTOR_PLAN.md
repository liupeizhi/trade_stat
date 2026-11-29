# TradeStat 前端改架构实施方案

> **迁移已全部完成（2026-11-29）**：旧版 `trade_stat_web` 已删除，`trade_stat_web/` 即为新前端（Vite + React18），Docker 端口 18889。本文档保留作为历史记录。

> 配套文档：`FRONTEND_REFACTOR_REPORT.md`（调研与对比）
> 本文回答：**具体怎么落地**——每一步改什么、产出什么、怎么验收、怎么回滚

---

## 零、先明确三条硬约束

这三条决定了方案形态，先确认再动手。

### 约束 1：后端不动

TradeStat 后端是 Spring Boot，响应信封固定为：

```json
{ "code": 0, "message": null, "total": 4517, "data": [...], "pageNo": 1 }
```

参考项目是 FastAPI，响应结构完全不同。**不引入参考项目的 `api.ts` 原样**——只移植它的**机制**（超时、错误翻译、401 处理），在 `lib/api.ts` 里加一层适配，把 `{code, data, total}` 解包成 TS 类型。

### 约束 2：路由路径不能变

现有 12 个路径（`/analysis/dashboard`、`/position/current`、`/trade/details` 等）是用户书签和 `scripts/compute_position.sh` 等外部依赖的契约。新前端必须**一模一样**。

### 约束 3：迁移期新旧并存

Docker 前端（18889）与本地前端（18891）同时在跑，端口不能冲突。新架构先在**新目录**开发，验收后一次性切换 Docker 镜像。

---

## 一、总体策略：并行双轨，不原地改

```
trade_stat_web/              ← 旧版（UmiJS3 + AntD4）保持可运行，直到切换
trade_stat_web_next/         ← 新版（Vite + React18 + TS + Tailwind）
```

**为什么不原地改？**

- 原地改要同时动构建链、语言、组件库，任何一处出错都无法快速定位是"改错了"还是"迁移错了"
- 新旧栈依赖完全不重叠（`node_modules` 1.4GB vs 预估 400MB），共存只需磁盘
- 旧版随时可回滚

**共用哪些东西**：后端 API、nginx.conf、docker-compose.yml、Dockerfile 模板。

---

## 二、阶段 0：搭骨架（1 周 / 5-7 人日）

> 目标：新栈能跑起来、路由能跳转、主题能切换、API 能通。**页面内容先不管**。

### 0.0 工具链可行性（已实测验证）

在动手前先做了最小原型验证，确认以下结论成立：

| 验证项 | 结果 |
|---|---|
| Node 26 + Vite 5.4.21 构建 | ✅ 通过（`tsc -b && vite build`，315ms） |
| Node 26 + TS 5.5 strict | ✅ 通过（`noUnusedLocals` / `noUnusedParameters` 全开） |
| `pnpm install` 依赖安装 | ✅ 通过 |
| Vite dev server + `/api` 代理 | ✅ 通过（**但有坑，见 0.2**） |
| React 18 + React Router 6 `createBrowserRouter` | ✅ 通过 |
| 旧版 `ERR_OSSL_EVP_UNSUPPORTED`（webpack4/5 + OpenSSL 3） | ✅ **不再出现**（Vite 用 Rollup，不走 webpack hash） |

> 结论：**技术栈切换在当前环境可行**，无需降级 Node 或改构建工具。

### 0.1 建目录与工具链

```bash
cd /Users/liupeizhi/Documents/GIT_PROJECTS/TradeStat
cp -r trade_stat_web trade_stat_web_next
cd trade_stat_web_next

# 清空旧构建配置，保留 src/public 稍后从旧版搬
rm -rf config src/.umi src/.umi-production node_modules dist
```

`package.json` 重写为：

```json
{
  "name": "trade-stat-web-next",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "lint": "eslint .",
    "test": "vitest run"
  },
  "dependencies": {
    "@tanstack/react-query": "^5.104.1",
    "@tanstack/react-virtual": "^3.13.12",
    "clsx": "^2.1.1",
    "echarts": "^5.5.0",
    "framer-motion": "^11.5.0",
    "lucide-react": "^0.439.0",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router-dom": "^6.26.0",
    "tailwind-merge": "^2.5.2",
    "dayjs": "^1.11.13"
  },
  "devDependencies": {
    "@fontsource/inter": "^5.3.0",
    "@fontsource/jetbrains-mono": "^5.3.0",
    "@types/react": "^18.3.5",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.1",
    "autoprefixer": "^10.4.20",
    "postcss": "^8.4.45",
    "tailwindcss": "^3.4.10",
    "tailwindcss-animate": "^1.0.7",
    "typescript": "^5.5.4",
    "vite": "^5.4.3",
    "vitest": "^3.2.4",
    "jsdom": "^26.1.0"
  },
  "packageManager": "pnpm@9.10.0"
}
```

> **注意**：刻意**不引入** `@ant-design/*`、antd、bizcharts、recharts、moment。新栈不背旧债。

### 0.2 配置三件套

**`vite.config.ts`**（照抄参考项目，改端口与后端地址）

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

const backendHost = process.env.BACKEND_HOST || '127.0.0.1'
const backendPort = process.env.BACKEND_PORT || '18890'   // 本地后端
const backendTarget = `http://${backendHost}:${backendPort}`

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: {
    host: '0.0.0.0',
    port: 18892,                                    // 新栈独立端口，避开 18891
    proxy: {
      // ⚠️ rewrite 必须与 nginx 的 proxy_pass 行为完全一致：
      //    nginx.conf 里 proxy_pass http://trade_stat_api:8080/ 的尾斜杠会
      //    剥掉 /api 前缀，所以 vite 这里也必须 rewrite 掉。
      //    漏了 rewrite → dev 环境所有接口 404，prod 正常，极易误判。
      '/api': {
        target: backendTarget,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
      '/health': backendTarget,
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('echarts')) return 'echarts'
            if (id.includes('framer-motion')) return 'motion'
          }
        },
      },
    },
  },
})
```

**`tailwind.config.ts`** —— 直接复制参考项目的 `frontend/tailwind.config.ts`，**一字不改**。它已经把 token 全部映射到 CSS Variables，是设计语言的唯一真相源。

**`tsconfig.json`** —— 复制参考项目的，加一行路径别名。

### 0.3 移植设计语言（关键：直接复制，不要手抄）

```bash
# 从参考项目复制 token 定义
cp /Users/liupeizhi/Documents/GIT_PROJECTS/tick-stock-panel/frontend/src/index.css \
   trade_stat_web_next/src/index.css
```

`index.css` 里含 `:root` / `html.dark` 的全部 CSS Variables、Tailwind 三层指令、滚动条样式、等宽数字类。**唯一需要改的**是注释里指向参考项目的说明文字。

> 这一步是整个重构的"风格来源"。抄它比自己设计快 10 倍，且两项目视觉完全一致。

### 0.4 移植 lib 层（4 个文件）

| 来源 | 目标 | 改动 |
|---|---|---|
| 参考 `lib/cn.ts` | `src/lib/cn.ts` | **原样复制**（只依赖 clsx + tailwind-merge，已验证无项目耦合） |
| 参考 `lib/theme.ts` | `src/lib/theme.ts` | **原样复制**（只依赖 react，已验证） |
| 参考 `lib/format.ts` | `src/lib/format.ts` | **裁剪后复制**：参考项目导出 14 个函数，本项目只需 `fmtPrice` / `fmtPct` / `priceColorClass` / `fmtDate` / `fmtBigNum` 五个。其余（`formatDuration` / `formatSchedule*` / `formatLogTime` / `cnDateFromUtc` 等）是参考项目自有的定时任务与日志场景，本项目用不上。注：本项目成交量**不需要**「亿/万」缩写（实测 0 处使用），但需要 `fmtBigNum` 处理市值。 |
| 参考 `lib/colors.ts` | `src/lib/colors.ts` | 复制后按本项目色板调（图表画布不吃 CSS 变量，必须独立调色板） |
| 参考 `lib/api.ts` | `src/lib/api.ts` | **重写**，见 0.5 |

### 0.5 写 `lib/api.ts`（本项目专用适配层）

参考项目的 `api.ts` 是给 FastAPI 写的，本项目要自己写。**保留它的机制，去掉它的业务**：

```ts
// src/lib/api.ts
export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message); this.name = 'ApiError'; this.status = status
  }
}

/** 后端统一响应信封 */
export interface ApiEnvelope<T> {
  code: number
  message: string | null
  data: T
  /** ⚠️ 后端 PageResponse 的 total 是 String 类型，实际返回 "4517" 而非数字。
     必须 Number() 转换，否则分页计算与 TS 类型都会出错。 */
  total?: string | number
  pageNo?: number
}

const BASE = '/api'
const DEFAULT_TIMEOUT_MS = 30_000
const COMPUTE_TIMEOUT_MS = 300_000   // 持仓计算类接口放宽

interface RequestOptions extends RequestInit {
  quiet?: boolean
  timeoutMs?: number | null
}

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { quiet, timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchInit } = init ?? {}
  const isFormData = fetchInit.body instanceof FormData
  const headers: Record<string, string> = {}
  if (!isFormData) headers['Content-Type'] = 'application/json'
  Object.assign(headers, fetchInit.headers as Record<string, string> | undefined)

  const ctl = timeoutMs == null || fetchInit.signal ? undefined : new AbortController()
  const timer = ctl && timeoutMs != null
    ? window.setTimeout(() => ctl.abort(), timeoutMs) : undefined

  let res: Response
  try {
    res = await fetch(`${BASE}/${path.replace(/^\//, '')}`, {
      ...fetchInit, headers,
      ...(ctl ? { signal: ctl.signal } : {}),
    })
  } catch (err) {
    if (ctl && err instanceof DOMException && err.name === 'AbortError') {
      const msg = `请求超时（${Math.round((timeoutMs ?? 0) / 1000)}s）· ${path}`
      if (!quiet) toast(msg, 'error')
      throw new ApiError(msg, 0)
    }
    // 裸网络错误翻译（Chrome/Safari 文案不同）
    throw new ApiError(friendlyNetworkError(err), 0)
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
  }

  if (!res.ok) {
    const msg = `请求失败（${res.status}）· ${path}`
    if (!quiet) toast(msg, 'error')
    throw new ApiError(msg, res.status)
  }

  // 解包后端信封：{code, message, data, total}
  const env = (await res.json()) as ApiEnvelope<T>
  if (env.code !== 0) {
    const msg = env.message || `业务错误（code=${env.code}）`
    if (!quiet) toast(msg, 'error')
    throw new ApiError(msg, res.status)
  }
  return env.data
}

/** 分页接口：额外返回 total（注意后端 total 是字符串，需转数字） */
async function requestPaged<T>(path: string, init?: RequestOptions): Promise<{ data: T[]; total: number }> {
  const env = await requestEnvelope<T[]>(path, init)
  return { data: env.data ?? [], total: Number(env.total ?? 0) }
}
```

**关键设计**：

1. **信封解包只在这一处**。业务代码拿到的直接是 `TradeDetail[]`，不用每个页面都写 `.data`。
2. **`code !== 0` 视为业务失败**。后端 `GlobalExceptionHandler` 返回 `code: 5` = 服务器内部错误，这正是前两天 `/position/compute` 报错的形态 —— 现在会统一变成 toast 而非静默失败。
3. **`total` 是字符串**。实测后端 `PageResponse.total` 序列化成 `"4517"` 而非 `4517`（Java 字段类型是 String）。`requestPaged` 里统一 `Number()` 转换，否则 `total` 参与算术会得到字符串拼接的结果。
4. **超时分类**。`/position/compute` 要 300s，其余 30s。
5. **`quiet` 选项**。图表批量加载时不想每个失败都弹 toast。
6. **`data: null` 的情况**。错误信封是 `{"code":1,"message":"空指针异常!","data":null}`，`requestPaged` 里用 `env.data ?? []` 兜底，避免 `undefined.map` 崩溃。

### 0.6 `lib/queryKeys.ts` + `lib/useSharedQueries.ts`

照抄参考项目的 QK 工厂模式，本项目实际用到的 key：

```ts
export const QK = {
  dashboard:     ['dashboard'] as const,
  stockInfo:     ['stock-info'] as const,
  historyStocks: ['history-stocks'] as const,
  currentPositions: ['position-current'] as const,
  historyPositions: (q: HistoryQO) => ['position-history', q] as const,
  tradeDetails:  (q: TradeQuery) => ['trade-details', q] as const,
  tradePoints:   (code: string, start?: string) => ['trade-points', code, start ?? ''] as const,
  currentPoints: (code: string) => ['current-points', code] as const,
  profitStats:   (period: string) => ['profit-stats', period] as const,
  profitHistory: (start: string, end: string) => ['profit-history', start, end] as const,
  scoreStats:    ['score-stats'] as const,
  backtestStrategies: ['backtest-strategies'] as const,
} as const
```

### 0.7 搭应用外壳

**`src/main.tsx`** —— 照抄参考项目结构，删掉扩展系统（`initializeFrontendExtensions` / `installTspExtBridge`）与认证拦截（本项目无登录）：

```tsx
import ReactDOM from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import * as format from '@/lib/format'
import { hydrateUiPrefs } from '@/lib/uiPrefs'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5_000, refetchOnWindowFocus: false },
  },
})

const { router } = await import('./router')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
)
```

**`src/router.tsx`** —— 保留全部 12 个现有路径，页面全部 `lazy()`：

```tsx
const Dashboard = lazy(() => import('@/pages/analysis/Dashboard'))
const Score = lazy(() => import('@/pages/analysis/Score'))
const Backtest = lazy(() => import('@/pages/analysis/Backtest'))
const Current = lazy(() => import('@/pages/position/Current'))
const History = lazy(() => import('@/pages/position/History'))
const Timeline = lazy(() => import('@/pages/position/Timeline'))
const TradeDetails = lazy(() => import('@/pages/trade/Details'))
const TradeUpload = lazy(() => import('@/pages/trade/Upload'))
const NotFound = lazy(() => import('@/pages/NotFound'))

export const router = createBrowserRouter([
  { path: '/', redirect: '/analysis/dashboard' },
  { path: '/analysis/dashboard', element: <Dashboard /> },
  { path: '/analysis/score', element: <Score /> },
  { path: '/analysis/backtest', element: <Backtest /> },
  { path: '/position/current', element: <Current /> },
  { path: '/position/history', element: <History /> },
  { path: '/position/timeline', element: <Timeline /> },
  { path: '/trade/details', element: <TradeDetails /> },
  { path: '/trade/upload', element: <TradeUpload /> },
  { path: '*', element: <NotFound /> },
])
```

> **旧版有 `/analysis`、`/position`、`/trade` 三个分组路径**（umijs 菜单用）。新版可以省掉，菜单渲染时用 `/analysis/dashboard` 即可；但 `routes.js` 里这三个是**父路由**不是页面，删掉不影响访问。

**`src/components/Layout.tsx`** —— 参照参考项目写，但简化：
- 参考项目 1185 行（含 SSE 实时行情、扩展插槽、告警系统、版本检查）——本项目**只保留**：侧栏导航、主题切换、全局 Toast、页面容器
- 预计 200-250 行

### 0.8 原语组件（4 个）

| 组件 | 来源 | 说明 |
|---|---|---|
| `Toast.tsx` | 参考项目复制 | 全局单例 + 订阅者模式 |
| `Modal.tsx` | 参考项目复制 | 已含完整 a11y（焦点陷阱/ESC/焦点归还） |
| `EmptyState.tsx` | 参考项目复制 | 替代 antd `Empty` |
| `ErrorState.tsx` | 参考项目复制 | 替代 antd `Alert` |

再自研两个：

- **`Table.tsx`** —— 通用表格壳：`columns` 配置 + 排序 + 分页 + `react-virtual` 行虚拟化
- **`DatePicker.tsx`** —— 月视图日历（`position/timeline` 用，需要支持「隐藏周末」业务规则）

### 阶段 0 验收标准

- [ ] `pnpm dev` 启动，`http://localhost:18892` 可访问
- [ ] 12 个路由路径全部可跳转，不白屏不 404
- [ ] 暗色/亮色切换生效，**刷新后不闪烁**（内联脚本预置 class）
- [ ] `curl localhost:18892/api/dashboard` 通过 vite proxy 拿到真实数据
- [ ] `pnpm build` 成功，主包 gzip < 200KB
- [ ] `pnpm test` 通过（至少 3 个 lib 层单测）

---

## 三、阶段 1：页面迁移（2 周 / 12-16 人日）

### 迁移标准动作（每个页面都走这套）

```
1. 建页面骨架 + 路由已注册
2. 定义 TS 类型（从后端 Java 实体抄字段）
3. api.ts 加接口方法 → queryKeys 加 key → useSharedQueries 加 hook
4. 页面用 useQuery 取数
5. 渲染：AntD 组件 → 自研/Tailwind 原语
6. 数字格式化统一走 lib/format.ts
7. 涨跌色统一走 priceColorClass()
8. 中文文案抽到 locales/
9. 写单测（纯函数部分）
10. Playwright 冒烟：页面渲染 + 关键交互
```

### 页面迁移顺序（按「先易后难 + 早暴露风险」）

#### 第 1 批：低风险打底（2 人日）

**`/trade/upload`**（126 行，最简单）
- 内容：券商选择 + 文件选择 + 上传
- 组件替换：`Select` → 原生 select、`Upload` → input[type=file]、`Button` → Tailwind button、`message` → `Toast`
- API：`trade_details/upload_records?broker=`（FormData）

**`/analysis/score`**（165 行）
- 内容：评分统计表 + 饼图 + 柱状图
- 图表：`recharts` 的 `PieChart/BarChart` → echarts 5
- API：`trade_score/get_stats`

**验收**：这两个页面跑通，即证明「api.ts 适配层 + QK + useQuery + Tailwind 原语」这条链路完全可用。

#### 第 2 批：表格页（3 人日）

**`/trade/details`**（282 行）
- 价值最高：4517 条数据 → **必须虚拟列表**
- API：`trade_details/raw_query`（返回 `total`，配合分页）
- 表格：`antd Table` → 自研 `Table.tsx`（含 `react-virtual`）
- 表头排序：`sorter: true` → `useTableSort`
- 日期筛选：`RangePicker` → 自研 `DatePicker`
- ⚠️ **保留刚修好的 null 兜底**：`commission`/`tax`/`transFee` 可能为 null

**`/position/history`**（521 行）
- 内容：历史持仓表 + 展开行（操作明细）+ K线弹窗 + 评分弹窗
- API：`position/stock_history_positions`（POST）、`trade_details/trade_points`
- ⚠️ 注意：**保留刚修好的 codeMap 空值保护**

#### 第 3 批：复杂页（5 人日）

**`/position/current`**（1145 行 —— 最大）
- 内容：当前持仓表 + 买入/卖出抽屉 + 操作记录弹窗 + 批量操作
- 抽屉：`antd Drawer` → 自研侧滑面板
- 表单：`antd Form` → 受控 state
- ⚠️ 这个文件里有 3 处 `sessionStorage.getItem('codeMap')`，全部要按新写法统一

**`/position/timeline`**（478 行）
- 内容：日历 + 当日持仓明细弹窗
- 日历：`antd Calendar` → 自研 `DatePicker` 月视图
- ⚠️ **周末隐藏规则**：antd v4 类名是 `.ant-picker-date-panel`（不是 v3 的 `.ant-picker-calendar-date-panel`）；列索引是 6/7（六、日）。这个坑刚踩过。

**`/analysis/backtest`**（270 行）
- 内容：回测参数表单 + 收益曲线 + 散点图
- 图表：`recharts` 的 `LineChart/ScatterChart` → echarts 5
- ⚠️ 后端 `/api/backtest/strategies` 目前 **404**（旧版就是坏的），迁移前要先确认后端是否补接口

#### 第 4 批：图表密集页（4 人日）

**`/analysis/dashboard`**（2521 行 —— 最难）
- 14 个图表组件，其中 **7 个用 `bizcharts`（antv v3 beta）**
- 全部重写为 echarts 5：
  - `MiniBar` / `MiniArea` / `MiniProgress` → echarts 迷你图
  - `Bar` / `Pie` / `Gauge` / `TagCloud` / `WaterWave` / `TimelineChart` → echarts
- 布局：`Row/Col`（69 处）→ Tailwind grid
- ⚠️ 这是 `bizcharts` 依赖能否彻底移除的最后一关

### 阶段 1 验收标准

- [ ] 9 个页面全部渲染正常，无 console error
- [ ] 每个页面的功能与旧版**逐项对照**（见下方对照清单）
- [ ] `pnpm build` 后主包 gzip < 200KB，`echarts` 独立 chunk
- [ ] Playwright 冒烟覆盖 9 个路由 + 各页 1-2 个关键交互
- [ ] 旧版 `bizcharts`/`recharts` 依赖已从新栈 package.json 移除

---

## 四、阶段 2：质量与优化（1 周 / 4-6 人日）

| 任务 | 具体动作 | 验收 |
|---|---|---|
| 虚拟列表 | `trade/details` 4517 条、`position/timeline` 18432 条 | 滚动 FPS > 50，DOM 节点数恒定 |
| 单测 | `lib/format.ts`、`lib/cn.ts`、K线计算等纯函数 | 覆盖率 > 60% |
| 依赖清理 | 新栈确认无 antd/bizcharts/recharts/moment | `grep` 校验为 0 |
| E2E | Playwright 覆盖 9 路由 + 上传流程 | CI 可跑 |
| 产物优化 | `manualChunks` 拆分 echarts | 主包 gzip < 200KB |
| 无障碍 | Modal/焦点/键盘导航 | axe 扫描无 critical |

---

## 五、切换上线（1-2 人日）

### 5.1 保留回滚能力

```bash
# 切换前打 tag，随时可回
git tag pre-frontend-rewrite
```

### 5.2 Dockerfile 多阶段构建（顺带修掉旧版痛点）

旧版 `COPY dist/**` 依赖本地先构建，CI 无法独立构建。新版改成：

```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
RUN npm install -g pnpm@9.10.0
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM nginx:1.19.2-alpine
WORKDIR /usr/share/nginx/html
COPY --from=builder /app/dist/ .
COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN echo "Asia/shanghai" > /etc/timezone
EXPOSE 80
```

> ⚠️ **Node 版本注意**：参考项目用 Vite 5，在 Node 22 上正常。**不要用 Node 26** —— 旧版遇到过的 `ERR_OSSL_EVP_UNSUPPORTED` 是 webpack4/5 与 OpenSSL 3 的问题，Vite 5 基于 Rollup 不受影响，但 pnpm 生态在 Node 26 上仍可能有兼容问题，**锁定 Node 22**。

### 5.3 nginx.conf 不用改

现有配置已满足需求：

```nginx
location /api/ { proxy_pass http://trade_stat_api:8080/; }   # ✅ API 代理
location / { try_files $uri $uri/ /index.html; }              # ✅ SPA fallback
location ~* \.(js|css|...)$ { expires 1y; ... }              # ✅ 静态资源缓存
```

### 5.4 切换步骤

```bash
# 1. 新栈构建产物替换
rm -rf trade_stat_web/dist && cp -r trade_stat_web_next/dist trade_stat_web/dist

# 2. 重建镜像
docker compose build trade_stat_web && docker compose up -d trade_stat_web

# 3. 冒烟
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:18889/analysis/dashboard

# 4. 观察 30 分钟无异常后，删除旧栈
# git rm -r trade_stat_web
```

---

## 六、每个页面的功能对照清单

迁移时**逐项打勾**，避免功能回退。

### `/trade/upload`
- [ ] 券商下拉（海通/招商/国信）
- [ ] 未选券商或未选文件时按钮禁用
- [ ] 上传中按钮 loading
- [ ] 成功 toast「上传成功」/ 失败 toast 带后端 message
- [ ] 上传成功后清空文件列表

### `/trade/details`
- [ ] 股票搜索（调 `historyStocks`）
- [ ] 交易时间范围筛选
- [ ] 操作方向筛选（买入/卖出）
- [ ] 是否清仓筛选
- [ ] 列排序（交易时间/操作/价格/数量/佣金/税费/过户费）
- [ ] 分页
- [ ] **null 值渲染为 ¥0.00 而非崩溃**
- [ ] 股票名称从 codeMap 取，缺失时降级显示代码

### `/position/current`
- [ ] 持仓表（名称/代码/现价/数量/市值/成本/上次清仓时间）
- [ ] 买入抽屉、卖出抽屉
- [ ] 操作记录弹窗（当日交易明细）
- [ ] 批量操作
- [ ] 底部汇总（总市值、总盈亏）

### `/position/history`
- [ ] 历史持仓表（开仓/清仓/持仓天数/总支出/总收入/次数/收益/收益率）
- [ ] 展开行显示当日操作明细
- [ ] 查看 K 线弹窗
- [ ] 查看评分弹窗（含评分维度拆解）
- [ ] 清仓标记

### `/position/timeline`
- [ ] 月历视图
- [ ] **周六周日列不显示**
- [ ] 有持仓的日期有标记
- [ ] 点击日期打开当日明细弹窗

### `/analysis/dashboard`
- [ ] 盈亏统计卡片（周期切换）
- [ ] 收益分布图
- [ ] 持仓分布饼图
- [ ] 时间轴图
- [ ] 迷你趋势图组

### `/analysis/score`
- [ ] 评分统计
- [ ] 饼图 + 柱状图

### `/analysis/backtest`
- [ ] 参数表单（股票/策略/起止日期）
- [ ] 运行回测
- [ ] 收益曲线 + 散点图
- [ ] ⚠️ 后端接口当前 404，**迁移前需确认后端是否补**

---

## 七、时间线与里程碑

| 周 | 阶段 | 产出 | 里程碑 |
|---|---|---|---|
| W1 | 阶段 0 | 骨架 + 设计语言 + api.ts + 原语组件 | 12 路由可跳转 |
| W2 | 阶段 1 上 | upload + score + trade/details | 表格虚拟列表跑通 |
| W3 | 阶段 1 中 | position/history + position/current + position/timeline | 持仓三页完成 |
| W3-4 | 阶段 1 下 | analysis/backtest + analysis/dashboard | 图表全部收敛到 echarts |
| W4 | 阶段 2 | 虚拟列表 + 单测 + E2E + 依赖清理 | 质量达标 |
| W5 | 切换 | Docker 多阶段构建 + 上线 | 旧栈删除 |

---

## 八、需要你决策的三件事

| # | 决策点 | 我的建议 | 影响 |
|---|---|---|---|
| 1 | 是否接受**双轨并行**（新建 `trade_stat_web_next/`）而不是原地改 | **建议并行** | 原地改无法快速定位问题，且失去回滚能力 |
| 2 | 是否**整体重写**而不是渐进换皮 | **建议重写** | 渐进改造拿不到暗色 token、类型安全、虚拟列表等核心收益 |
| 3 | `/analysis/backtest` 后端 404，**迁移前是否补后端接口** | 建议先补 | 否则这一页迁完依然坏 |

另外两件事需要你知道：

- **`trade_stat_api` 后端全程不动**，只在 `lib/api.ts` 做前端适配层。
- **仓库是 PUBLIC**，重构期间不要把含真实交易数据的文件提交上去。

---

## 附录：阶段 0 关键文件清单

```
trade_stat_web_next/
├── index.html                    # 内联脚本预置 html.dark
├── vite.config.ts
├── tailwind.config.ts            # ← 从参考项目复制
├── postcss.config.js
├── tsconfig.json
├── package.json
├── nginx.conf                    # ← 从旧版复制，不用改
├── Dockerfile                    # ← 改多阶段
└── src/
    ├── main.tsx
    ├── router.tsx
    ├── index.css                 # ← 从参考项目复制（设计语言）
    ├── lib/
    │   ├── cn.ts                 # ← 参考项目复制
    │   ├── theme.ts              # ← 参考项目复制
    │   ├── format.ts             # ← 参考项目复制后裁剪
    │   ├── colors.ts             # ← 参考项目复制后调色板
    │   ├── api.ts                # ★ 本项目专用，重写
    │   ├── queryKeys.ts          # ★ 新写
    │   └── useSharedQueries.ts   # ★ 新写
    ├── components/
    │   ├── Layout.tsx            # ★ 新写（简化版）
    │   ├── Toast.tsx             # ← 参考项目复制
    │   ├── Modal.tsx             # ← 参考项目复制
    │   ├── EmptyState.tsx        # ← 参考项目复制
    │   ├── ErrorState.tsx        # ← 参考项目复制
    │   ├── Table.tsx             # ★ 新写（含虚拟滚动）
    │   └── DatePicker.tsx        # ★ 新写（含隐藏周末规则）
    └── pages/
        ├── analysis/{Dashboard,Score,Backtest}.tsx
        ├── position/{Current,History,Timeline}.tsx
        ├── trade/{Details,Upload}.tsx
        └── NotFound.tsx
```

★ = 需自己写　← = 直接复制参考项目
