# TradeStat 前端重构整改报告

> **迁移已全部完成（2026-11-29）**：旧版 `trade_stat_web` 已删除，`trade_stat_web/` 即为新前端（Vite + React18），Docker 端口 18889。本文档保留作为历史记录。

> 调研对象：`tick-stock-panel/frontend`（参考项目）
> 整改对象：`TradeStat/trade_stat_web`
> 日期：2026-11-29

---

## 一、结论摘要

TradeStat 前端当前是 **UmiJS 3 + React 17 + Ant Design 4 + JavaScript** 的 Ant Design Pro 脚手架产物，参考项目是 **Vite 5 + React 18 + TypeScript + Tailwind CSS 3 + 自研组件层** 的现代栈。两者在构建链、类型系统、样式方案、数据层、组件体系、视觉语言六个维度上**全链路不重叠**。

这不是"换个组件库"能解决的问题 —— 参考项目的暗色设计语言、等宽数字、语义化涨跌色、shadcn 风格原语，全部建立在其自有 token 体系之上，无法在 Ant Design 4 的 Less 变量体系内等价实现。

**建议采用：整体重写（Greenfield 重构），而非渐进式改造。**

| 维度 | 参考项目 | TradeStat 现状 | 差距性质 |
|---|---|---|---|
| 构建工具 | Vite 5 + Rollup | UmiJS 3 + Webpack 4 | 需替换 |
| 语言 | TypeScript（strict 全开） | JavaScript（无类型） | 需替换 |
| 框架 | React 18 | React 17 | 需升级 |
| 样式 | Tailwind + CSS Variables | AntD Less 变量 | 需替换 |
| 组件 | 自研 51 个 + Radix 原语 | AntD 4.x 整套 | 需替换 |
| 数据层 | TanStack Query 5 + QueryKey 工厂 | 裸 `fetch` × 24 | 需替换 |
| 路由 | React Router 6 (lazy) | UmiJS 配置式约定路由 | 需替换 |
| 可视化 | ECharts 5 + lightweight-charts | ECharts 5 + bizcharts + recharts + @antv/l7 | 需收敛 |

---

## 二、参考项目技术栈调研

### 2.1 构建与工程

```
frontend/
├── vite.config.ts        # @vitejs/plugin-react, @ 别名, /api 代理, manualChunks 拆包
├── tailwind.config.ts    # 全部 token 映射到 CSS Variables
├── tsconfig.json         # strict + noUnusedLocals + noUncheckedSideEffectImports
├── postcss.config.js
├── index.html            # 内联脚本预置 html.dark class, 防首屏闪烁 (FOUC)
└── pnpm-lock.yaml        # packageManager: pnpm@9.10.0
```

**关键决策**

- **`manualChunks` 显式拆包**：`echarts` 与 `lightweight-charts` 各自独立 chunk，主包不被图表库污染。
- **所有页面 `lazy()` 动态导入**，仅 Layout / Onboarding / Auth 同步加载。
- **主题在 HTML 层预置**：`index.html` 内联脚本在 React 挂载前设好 `html.dark`，避免暗色用户看到白屏闪烁。

### 2.2 设计语言（§6.0）

核心是一套 **HSL CSS Variables + Tailwind token 映射**：

```css
:root {                          /* 亮色 */
  --base: 0 0% 98%;              /* #FAFAFA 页面底 */
  --surface: 0 0% 100%;          /* #FFFFFF 卡片面 */
  --elevated: 240 5% 96%;        /* #F4F4F5 悬浮层 */
  --border: 240 6% 90%;          /* #E4E4E7 分隔线 */
  --fg-primary: 240 6% 10%;
  --fg-secondary: 240 4% 35%;
  --fg-muted: 240 5% 65%;
  --accent: 217 91% 60%;         /* #3B82F6 电光蓝 */
  --bull: 4 87% 60%;             /* #F04438 红涨 */
  --bear: 152 67% 45%;           /* #12B76A 绿跌 */
}
html.dark { /* 暗色反转 */ }
```

对应 Tailwind 扩展（`tailwind.config.ts`）：

```ts
colors: {
  base: 'hsl(var(--base) / <alpha-value>)',
  surface: 'hsl(var(--surface) / <alpha-value>)',
  elevated: 'hsl(var(--elevated) / <alpha-value>)',
  border: 'hsl(var(--border) / <alpha-value>)',
  foreground: 'hsl(var(--fg-primary) / <alpha-value>)',
  secondary: 'hsl(var(--fg-secondary) / <alpha-value>)',
  muted: 'hsl(var(--fg-muted) / <alpha-value>)',
  accent: 'hsl(var(--accent) / <alpha-value>)',
  // A 股语义色：仅用于价格/K线，不用于 UI 状态
  bull: 'hsl(var(--bull) / <alpha-value>)',
  bear: 'hsl(var(--bear) / <alpha-value>)',
}
fontFamily: {
  sans: ['Inter', '"HarmonyOS Sans SC"', '"PingFang SC"'],
  mono: ['"JetBrains Mono"', '"IBM Plex Mono"'],
}
borderRadius: { card: '8px', btn: '6px', input: '4px', dialog: '12px' }
transitionTimingFunction: { smooth: 'cubic-bezier(0.16, 1, 0.3, 1)' }
```

**设计要点**

| 特征 | 实现 |
|---|---|
| 暗色优先 | `html.dark` 类切换，`darkMode: ['class']` |
| 等宽数字 | `.tabular { font-variant-numeric: tabular-nums }` + `.num` 用 JetBrains Mono |
| A 股语义色 | 红涨绿跌，**严格限定**只用于价格/K线，不用于 UI 状态 |
| 层次表达 | 暗色下用 1px 边框而非 shadow 区分层次 |
| 自托管字体 | `@fontsource/inter` + `@fontsource/jetbrains-mono`，避免外链阻塞白屏 |
| 页面缩放 | `lib/pageZoom.ts` 用 `#root` transform 实现，主链路必须 `%` 高度而非 `vh` |

### 2.3 数据层

```
lib/api.ts        统一请求封装（超时/AbortController/错误翻译/FormData 处理）
lib/queryKeys.ts  QK 工厂 —— 全部 query key 集中管理
lib/useSharedQueries.ts / useSharedMutations.ts
lib/queryPersist.ts    TanStack Query 持久化（sync storage persister）
```

**`api.ts` 的关键设计**

```ts
export class ApiError extends Error {
  readonly status: number
}

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { quiet, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, ...fetchInit } = init ?? {}
  const isFormData = fetchInit.body instanceof FormData
  const headers: Record<string, string> = {}
  if (!isFormData) headers['Content-Type'] = 'application/json'
  Object.assign(headers, fetchInit.headers as Record<string, string> | undefined)  // 合并而非覆盖
  // AbortController 超时控制
  // 401 静默（不弹 toast），由全局拦截器统一跳登录页
}
```

要点：
- **默认 30s 超时**，同步计算类接口放宽至 300s，扩展数据拉取按后端配置动态放宽
- **超时错误文案带接口路径**：`请求超时（30s）· /api/xxx`
- **裸网络错误翻译**：Chrome "Failed to fetch" / Safari "network error" / "Load failed" → 统一中文可操作提示
- **401 不弹 toast**，避免与全局跳转逻辑双重提示

**QueryKey 工厂的纪律**（`queryKeys.ts` 注释里写得很清楚）：

```ts
// 不用 watchlist- 前缀：避免被 SSE quotes_updated 高频失效(expert 1s/pro 2s)
// 导致每次都拉 TickFlow 触限流
minuteBatch: () => ['minute-batch'] as const,

// symbols 不进 key：千只自选时 key 内嵌全量拼串 (12-17KB)，增删 1 只即换 key
// 整批重拉且新旧两份共存；数据按 symbol upsert 进单 key，仅天数变化换 key
watchlistKlineBatch: (days: number) => ['kline-batch', days] as const,
```

### 2.4 组件体系

**51 个顶层组件**，无 antd 依赖。分三类：

| 类别 | 示例 | 特点 |
|---|---|---|
| 布局 | `Layout.tsx` (1185 行) | 侧栏导航 + SSE 行情流 + 全局 Toast + 主题切换 |
| 业务 | `EChartsCandlestick.tsx`、`StockDataTable.tsx`、`MiniIntraday.tsx` | 图表与数据表 |
| 原语 | `Modal.tsx`、`Toast.tsx`、`EmptyState.tsx`、`ErrorState.tsx`、`DatePicker.tsx` | 自研，可控性强 |

**自研 Modal 的可访问性实现**（`components/Modal.tsx`）：

```
- role="dialog" + aria-modal + aria-labelledby / aria-label
- ESC 关闭
- 打开时把焦点移入对话框
- Tab / Shift+Tab 焦点陷阱
- 关闭时把焦点还给打开前的元素
- 点击遮罩关闭
```

**自研 Toast**（`components/Toast.tsx`）：全局单例 + 订阅者模式，4s 自动消失。

### 2.5 其他值得借鉴的点

| 能力 | 实现 | 对 TradeStat 的价值 |
|---|---|---|
| 虚拟列表 | `@tanstack/react-virtual` | 交易明细 4517 条、持仓日 18432 条，当前是全量渲染 |
| 拖拽排序 | `@dnd-kit/core` + `sortable` | 看板组件自定义布局 |
| 栅格布局 | `react-grid-layout` | 仪表盘组件化 |
| 动画 | `framer-motion` | 状态过渡 |
| 图标 | `lucide-react`（线性图标，替代 `@ant-design/icons`） | 视觉一致性 |
| 键盘导航 | `lib/listNav.ts` + 测试 | 交易明细快速跳转 |
| 单元测试 | `vitest` + `jsdom`（41 个 `.test.ts`/`.test.tsx`） | 当前项目零测试 |
| 图表主题 | `lib/colors.ts` | 图表画布不吃 CSS 变量，需独立调色板 |

---

## 三、TradeStat 现状盘点

### 3.1 代码规模

```
src/ 共 110 个源文件，页面层 6509 行
```

各模块行数（实测）：

| 模块 | 行数 |
|---|---|
| `analysis/dashboard/`（含 14 个图表组件） | 2521 |
| `analysis/backtest/` | 270 |
| `analysis/score/` | 165 |
| `position/current/` | 1145 |
| `position/history/` | 584 |
| `position/timeline/` | 478 |
| `trade/details/`（含死文件 2.jsx 230 行） | 512 |
| `trade/upload/` | 126 |
| `trade/kline/` | 690 |

单文件最大的三处：

| 文件 | 行数 |
|---|---|
| `position/current/index.jsx` | 1059 |
| `trade/kline/components/kline/index.jsx` | 671 |
| `position/history/components/StockTable/index.jsx` | 521 |

### 3.2 依赖现状

```json
{
  "umi": "^3.5.0",          "react": "^17.0.0",      "antd": "^4.19.0",
  "@ant-design/pro-layout": "^6.35.0",  "@ant-design/pro-table": "^2.71.0",
  "bizcharts": "^3.5.3-beta.0",  "recharts": "^2.7.2",  "@antv/l7": "^2.3.7",
  "@ant-design/charts": "^0.9.4",  "gg-editor": "^2.0.2",  "react-router": "^4.3.1",
  "moment": "^2.29.0",  "lodash": "^4.17.0",  "qs": "^6.10.3",  "nzh": "^1.0.3"
}
```

**问题**：
- **4 套图表库并存**：`bizcharts`(antv v3 老版) / `recharts` / `@antv/l7` / `@ant-design/charts` / `echarts`。`bizcharts@3.5.3-beta` 与 `bizcharts-plugin-slider@2.1.1-beta` 还是 beta。
- **`@antv/l7` + `@antv/l7-maps` + `@antv/l7-react`** 三件套引入地图能力，但项目**没有任何地图页面** —— 纯死代码重量。
- **`gg-editor` (2.0MB+)** 同样无任何引用。
- **React 17** 已 EOL（React 18 已发布 4 年），`react-dev-inspector` 调试工具混在生产依赖。

### 3.3 代码质量问题

| 指标 | 数值 | 说明 |
|---|---|---|
| 类组件文件 | **18** | `extends React.Component`，无法用 Hooks |
| 函数组件文件 | 4 | 比例严重失衡 |
| 裸 `fetch()` 调用 | **24** | 无统一封装、超时、错误处理 |
| `moment()` 使用 | 22 处 | 已被 `date-fns`/`dayjs` 取代，moment 已进入维护模式 |
| 中文硬编码文案 | 65 处 | i18n 形同虚设（`src/locales/` 有文件但页面没实际用） |
| 单元测试 | **0** | `tests/` 目录存在但未接入有效用例 |

**AntD 组件依赖统计**（Top 20）：

```
Col 48 | Form 28 | Row 21 | Button 19 | Tooltip 14 | Space 14 | Card 14
Statistic 12 | InputNumber 8 | Select 7 | Table 6 | Modal 5 | Divider 5
Tag 4 | List 4 | Drawer 3 | Tabs 2 | Input 2 | DatePicker 2 | Upload 1
Slider 1 | Progress 1 | Dropdown 1 | Calendar 1
```

`Row/Col` 合计 69 处、`Form` 28 处 —— 典型的栅格+表单堆砌式布局，与参考项目的 flex/grid 原子化布局差异显著。

### 3.4 已知缺陷（本次会话已修复的，可作为重构价值的实证）

| 缺陷 | 根因 |
|---|---|
| `/trade/details` 整页崩溃 | `text.toFixed(2)` 未处理 `null`（买入无印花税，DB 存 NULL） |
| `codeMap` 二次崩溃 | `JSON.parse(sessionStorage.getItem(...))` 返回 null 后取值 |
| 海通上传 500 | 解析器硬编码列下标，海通 2026 改版后每列全错 |
| `/position/compute` 500 | 东方财富接口 30% 概率返回 502，一次网络抖动中断整个任务 |
| 历史持仓日历周末列没隐藏 | CSS 选择器用了 antd v3 类名，规则从未生效 |

> 这些问题的共性：**缺少类型约束、缺少统一数据层、缺少边界防御**。TypeScript + TanStack Query + 集中 API 封装能从结构上消灭这一类缺陷，而不是靠逐个打补丁。

### 3.5 构建产物

```
dist/977.65a181b0.async.js     2042 KB   ← 单个 chunk 超过 2MB
dist/umi.722b878d.js            1123 KB   (gzip 332 KB)
dist/511.91d744d3.async.js      1122 KB
dist/822.3d4a2ab7.async.js       415 KB
```

实测 gzip 后：主包 `umi.js` **332 KB**，最大异步 chunk `977.*.async.js` **557 KB**，整个 `dist/` 目录 **7.2 MB**（含 sourcemap 外的全部静态资源）。

问题在于 `977.*.async.js` 单文件未压缩 2MB —— 参考项目通过 `manualChunks` 把 `echarts` / `lightweight-charts` 完全隔离出主包，且全部页面 `lazy()` 导入，可避免这种大 chunk 与主包争抢带宽。

### 3.6 已知工程陷阱

| 陷阱 | 说明 |
|---|---|
| Dockerfile 不构建前端 | `COPY dist/**`，改代码必须先 `npm run build` |
| Node 26 + webpack 5 OpenSSL 冲突 | 需 `NODE_OPTIONS=--openssl-legacy-provider`，但 `build` 脚本未配置 |
| antd Less 定制 | `global.less` 用 `@import '~antd/es/style/themes/default.less'` 深度耦合 antd 内部路径 |

---

## 四、组件替换对照表

### 4.1 基础设施层

| 能力 | 参考项目 | TradeStat 现状 | 替换方案 |
|---|---|---|---|
| 构建 | Vite 5 | UmiJS 3 | **Vite 5**，`manualChunks` 拆分 echarts |
| 语言 | TS strict | JS | **TypeScript**，`strict` + `noUnusedLocals` |
| 框架 | React 18 | React 17 | **React 18**（`createRoot`） |
| 路由 | React Router 6，页面 `lazy()` | UmiJS 约定路由 | **React Router 6**，保留 UmiJS 的嵌套路由结构 |
| 样式 | Tailwind + CSS Vars | AntD Less | **Tailwind + `index.css` token** |
| 样式工具 | `cn()` = clsx + twMerge | `classnames` | **clsx + tailwind-merge** |
| 图标 | `lucide-react` | `@ant-design/icons` | **lucide-react** |
| 状态/数据 | TanStack Query 5 | 裸 fetch | **TanStack Query 5 + `QK` 工厂** |
| HTTP | `lib/api.ts` 统一封装 | 24 处裸 fetch | **`lib/api.ts`（可直接移植）** |
| 主题 | `lib/theme.ts` + `html.dark` | `navTheme: 'light'` 单一 | **移植参考项目 theme 模块** |
| 持久化 | `query-sync-storage-persister` | 无 | 按需（交易数据不宜全量落盘） |
| 测试 | Vitest + jsdom | Jest 配置但无用例 | **Vitest** |

### 4.2 UI 原语层

| TradeStat 现用 | 参考项目对应 | 迁移难度 | 说明 |
|---|---|---|---|
| `antd Table` | 自研 `<table>` + `react-virtual` | 中 | 需处理排序/分页/虚拟滚动 |
| `antd Modal` | 自研 `Modal.tsx` | 低 | 参考项目版本已实现完整 a11y |
| `antd message` | 自研 `Toast.tsx` | 低 | 直接替换 |
| `antd Form` | 原生 form + 受控 state | 中 | 表单较少（28 处 Form，多为筛选项） |
| `antd Select` | 原生 `<select>` 或自研 | 中 | |
| `antd DatePicker` | 自研 `DatePicker.tsx` + `DateShortcuts.tsx` | 中 | |
| `antd Row/Col` | Tailwind flex/grid | 低 | 纯布局，改写即可 |
| `antd Card` | Tailwind `bg-surface border border-border rounded-card` | 低 | |
| `antd Statistic` | 自定义数字块 | 低 | |
| `antd Drawer` | 自研 Modal 变体 | 低 | |
| `antd Calendar` | 自研 `DatePicker` 月视图 | 中 | 需实现「隐藏周末」等业务规则 |
| `antd Tag` | Tailwind badge span | 低 | |
| `antd Upload` | 原生 input[type=file] + drag | 低 | |
| `antd Tooltip` | 自研 / title 属性 | 低 | |
| `antd Tabs` | 自研 Tab | 低 | |
| `antd Progress` | Tailwind bar | 低 | |
| `@ant-design/icons` | `lucide-react` | 低 | |
| `antd Empty` | 自研 `EmptyState.tsx` | 低 | 参考项目已有 |
| `antd Alert` | 自研 `ErrorState.tsx` | 低 | |
| `antd Descriptions` | 自研定义列表 | 低 | |
| `antd Slider` | 原生 range input | 低 | |
| `antd Dropdown` | 原生 popover | 低 | |

### 4.3 图表层

| TradeStat 现用 | 参考项目 | 处置 |
|---|---|---|
| `echarts-for-react` | `EChartsCandlestick.tsx` | **保留 echarts 5，自研封装** |
| `bizcharts` (antv v3 beta) | — | **删除**，统一到 echarts |
| `recharts` | — | **删除** |
| `@ant-design/charts` | — | **删除** |
| `@antv/l7` + maps + react | — | **删除**（无地图页面） |
| `kline/index.jsx` (671 行, 自绘 candlestick) | `EChartsCandlestick.tsx` + `lightweight-charts` | **重构**，可直接参考参考项目实现 |
| `trade/kline` 的 dataZoom | echarts `dataZoom` | 保留 |

### 4.4 建议移除的依赖

```
@ant-design/charts                 0 引用 — 图表库，与 echarts 重复
@antv/l7 / @antv/l7-maps / @antv/l7-react   0 引用 — 地图能力，项目无地图页
@antv/data-set                     0 引用 — 仅 l7 依赖
gg-editor                          0 引用
react-dev-inspector                0 引用 — 调试工具，应进 devDependencies
moment (22 处)                     改 dayjs 或 date-fns
react-router v4                    换 React Router 6
```

> **注意**：`bizcharts`（8 处 import，含 `bizcharts-plugin-slider`）与 `recharts`（2 处 import）**当前确有使用**，集中在 `analysis/dashboard` 的 7 个图表组件与 `analysis/score` / `analysis/backtest`。二者不是"未使用依赖"，而是**需要迁移**的图表库：
> - `bizcharts@3.5.3-beta` 是 antv v3 时代的 beta 版本，迁移到 echarts 5 时这些图表需重写
> - `recharts` 相对轻量，`analysis/score` 的 Pie/Bar 可保留或一并收敛到 echarts
>
> 迁移期间这三个包不能删，须等对应图表组件改造完成后再移除。预计减少 **node_modules 体积 40%+**。

---

## 五、目标架构

```
trade_stat_web/
├── index.html                    # 内联脚本预置主题 class，防 FOUC
├── vite.config.ts               # @ 别名 /api 代理 / manualChunks
├── tailwind.config.ts           # token → CSS Variables 映射
├── tsconfig.json                # strict 全开
├── src/
│   ├── main.tsx                 # React 18 createRoot + QueryClientProvider
│   ├── App.tsx
│   ├── router.tsx               # React Router 6，全部页面 lazy()
│   ├── index.css                # 设计语言 CSS Variables
│   │
│   ├── lib/
│   │   ├── api.ts               # 统一请求封装（超时/错误/FormData）
│   │   ├── queryKeys.ts         # QK 工厂
│   │   ├── useSharedQueries.ts  # 共享 hooks
│   │   ├── cn.ts                # clsx + twMerge
│   │   ├── format.ts            # 数字/价格/涨跌幅格式化 + 红涨绿跌
│   │   ├── theme.ts             # 暗色/亮色切换
│   │   └── colors.ts            # 图表调色板（画布不吃 CSS 变量）
│   │
│   ├── components/
│   │   ├── Layout.tsx           # 侧栏 + 顶栏
│   │   ├── Modal.tsx            # 自研，完整 a11y
│   │   ├── Toast.tsx            # 自研全局 toast
│   │   ├── DatePicker.tsx
│   │   ├── EmptyState.tsx
│   │   ├── ErrorState.tsx
│   │   ├── Table.tsx            # 虚拟滚动表格
│   │   └── EChartsCandlestick.tsx
│   │
│   └── pages/
│       ├── analysis/Dashboard.tsx
│       ├── position/Current.tsx
│       ├── position/History.tsx
│       ├── position/Timeline.tsx
│       ├── trade/Details.tsx
│       ├── trade/Upload.tsx
│       └── trade/Kline.tsx
```

---

## 六、分阶段实施计划

### 阶段 0：基础设施（建议 1 周）

| 任务 | 交付物 |
|---|---|
| Vite + React 18 + TS 脚手架 | `vite.config.ts` / `tsconfig.json` / `package.json` |
| 移植设计语言 | `index.css` token + `tailwind.config.ts` |
| 移植基础 lib | `cn.ts` / `theme.ts` / `format.ts` / `colors.ts` |
| API 层 + QueryKey 工厂 | `lib/api.ts` / `lib/queryKeys.ts` / `useSharedQueries.ts` |
| 原语组件 | `Modal` / `Toast` / `EmptyState` / `ErrorState` / `DatePicker` |
| 路由骨架 | `router.tsx` 全部 lazy，保留现有 8 个路由路径 |
| Docker/Nginx 适配 | `Dockerfile` 改为多阶段构建（node 构建 → nginx 托管） |

**验收**：8 个路由路径可访问，dev proxy 通后端，暗/亮主题切换无 FOUC。

### 阶段 1：核心页面迁移（建议 2 周）

按业务价值排序：

| 页面 | 复杂度 | 依赖后端接口 | 备注 |
|---|---|---|---|
| `position/current` 当前持仓 | 高 (1059 行) | `position/current_positions` | 含买入/卖出抽屉、操作记录、批量操作 |
| `position/history` 历史持仓 | 中 (521 行) | `position/stock_history_positions` | 表格 + K线弹窗 + 评分弹窗 |
| `position/timeline` 历史持仓日历 | 中 (478 行) | `position/*` | 日历 + 当日明细弹窗 |
| `trade/details` 交易明细 | 中 (282 行) | `trade_details/raw_query` | 虚拟列表收益最大（4517 条） |
| `trade/upload` 上传 | 低 (126 行) | `trade_details/upload_records` | |
| `analysis/dashboard` 分析 | **高 (2521 行, 14 个图表组件)** | `profit/stats` / `dashboard` | 图表最多，且 `bizcharts` 迁移压力集中在此，最后做 |
| `analysis/score` 评分 | 低 (165 行) | `trade_score/get_stats` | |
| `analysis/backtest` 回测 | 中 (270 行) | `backtest/*` | 依赖后端补接口 |

**每个页面的迁移检查项**：
- [ ] 类组件 → 函数组件 + Hooks
- [ ] 裸 `fetch` → `useQuery` / `useMutation`
- [ ] `moment` → `dayjs`
- [ ] AntD 组件 → 自研/Tailwind 原语
- [ ] 中文文案 → 集中到 `locales/`
- [ ] 数字格式化 → `lib/format.ts` 统一口径
- [ ] 涨跌色 → `priceColorClass()`（红涨绿跌）

### 阶段 2：质量与优化（建议 1 周）

| 任务 | 说明 |
|---|---|
| Vitest 单测 | 优先覆盖 `format.ts` / `cn.ts` / K线计算等纯函数 |
| 虚拟列表 | 交易明细 4517 条、持仓日 18432 条改 `@tanstack/react-virtual` |
| 图表库收敛 | 全部统一到 echarts 5，`manualChunks` 拆分 |
| 依赖清理 | 移除 8 个不必要依赖 |
| 产物体积 | 目标主包 < 300KB (gzip) |
| E2E 冒烟 | Playwright 覆盖 8 个路由渲染 + 关键交互 |

### 阶段 3：进阶能力（可选）

| 能力 | 价值 |
|---|---|
| 暗色模式完整适配 | 参考项目已实现，TradeStat 目前只有浅色 |
| 键盘导航 | `lib/listNav.ts` 模式，交易明细上下键切股 |
| 可拖拽仪表盘 | `react-grid-layout` + `dnd-kit` |
| SSE 实时行情 | 参考项目有 `useQuoteStream` |
| 图表联动 | 多图共享 x 轴 / hover 同步 |

---

## 七、风险评估

| 风险 | 等级 | 说明 | 缓解 |
|---|---|---|---|
| 重写范围失控 | **高** | 6509 行页面代码 + 12 个图表组件全部要重写 | 严格按阶段 1 的页面清单逐个交付，每页独立可验收 |
| 后端接口不匹配 | **中** | 参考项目是 FastAPI，TradeStat 是 Spring Boot，响应结构不同 | `lib/api.ts` 内做一层 adapter 适配；后端接口保持不动 |
| 视觉还原偏差 | **中** | 暗色 + 电光蓝 + 等宽数字是新风格，非 1:1 移植 | 尽早做视觉验收，建议直接复用参考项目 `index.css` 与 `tailwind.config.ts` |
| 数据量导致卡顿 | **中** | 持仓日 18432 条，当前全量渲染 | 阶段 2 引入虚拟列表 |
| 学习成本 | **中** | 团队需从 AntD Pro 迁移到 Tailwind + 自研组件 | 参考项目代码可直接复用，实际是"抄"而非"学" |
| 构建链改动影响 Docker | **低** | Dockerfile 需改多阶段构建 | 独立验证，不与功能改动混在同一次提交 |

**回滚策略**：新旧前端可并行部署（Docker 18889 / 本地 18891），逐页切换，保留旧版入口直到新版本验收通过。

---

## 八、工作量估算

| 阶段 | 内容 | 人日 |
|---|---|---|
| 0 | 基础设施 + 设计语言 + 原语组件 + 路由骨架 + Docker | 5–7 |
| 1 | 8 个页面迁移（含图表组件重构） | 12–16 |
| 2 | 单测 + 虚拟列表 + 依赖清理 + 产物体积优化 + E2E | 4–6 |
| 3 | 进阶能力（可选） | 5–8 |
| **合计（不含阶段 3）** | | **21–29 人日** |

---

## 九、行动建议

### 立即可做（不改架构，约 1–2 人日）

1. **修复 `package.json` 的 `build` 脚本**，补上 `NODE_OPTIONS=--openssl-legacy-provider` —— 现在每次构建都要手动加环境变量，是高频踩坑点。
2. **Dockerfile 改多阶段构建** —— 当前 `COPY dist/**` 依赖本地先构建，CI 无法独立构建。
3. **移除 5 个零引用依赖**（`@ant-design/charts` / `@antv/l7` / `@antv/l7-maps` / `@antv/l7-react` / `@antv/data-set` / `gg-editor` / `react-dev-inspector`）—— 立即减小体积、消除 beta 依赖。⚠️ `bizcharts` 与 `recharts` 当前**确有使用**，不可直接删。
4. **删除 `trade/details/2.jsx`** —— 无路由引用的备份死文件，是刚修复 null 崩溃时需要重复改两遍的原因。
5. **`api.ts` 统一封装** —— 24 处裸 fetch 收敛到一个带超时/错误处理的模块，先不引入 TanStack Query 也能拿到大部分收益。
6. **`global.less` 移除 antd Less 深度导入** —— 解除对 antd 内部路径的耦合，为后续换栈留出空间。

### 需要决策后启动

7. **确认是否接受整体重写**（推荐）vs 渐进式改造（仅换视觉皮肤）。渐进式改造无法达成参考项目的暗色 token 体系、虚拟列表、类型安全等核心收益。
8. **确认后端是否同步调整** —— 当前 `/analysis/score`、`/analysis/backtest` 存在 404，若要完整对齐参考项目的分析能力，后端需补接口。
9. **数据安全复核** —— 仓库 `liupeizhi/trade_stat` 当前为 **PUBLIC**，重构过程中避免将含真实交易数据的文件误提交。

---

## 附录 A：参考项目关键文件索引

| 关注点 | 文件 |
|---|---|
| 设计语言 token | `frontend/src/index.css` |
| Tailwind 映射 | `frontend/tailwind.config.ts` |
| 构建配置 | `frontend/vite.config.ts` |
| API 封装 | `frontend/src/lib/api.ts` |
| QueryKey 工厂 | `frontend/src/lib/queryKeys.ts` |
| 数字格式化 | `frontend/src/lib/format.ts` |
| 主题切换 | `frontend/src/lib/theme.ts` |
| 图表调色板 | `frontend/src/lib/colors.ts` |
| 布局外壳 | `frontend/src/components/Layout.tsx` |
| 可访问弹窗 | `frontend/src/components/Modal.tsx` |
| 全局 toast | `frontend/src/components/Toast.tsx` |
| 表格原语 | `frontend/src/components/stock-table/primitives.tsx` |
| K线图表 | `frontend/src/components/EChartsCandlestick.tsx` |
| 路由 | `frontend/src/router.tsx` |
| 应用入口 | `frontend/src/main.tsx` |

## 附录 B：TradeStat 后端接口清单（重构时需对接）

```
GET  /api/dashboard
GET  /api/history
GET  /api/stock
GET  /api/historyStocks
GET  /api/stockInfo
GET  /api/position/current_positions
POST /api/position/stock_history_positions
GET  /api/position/compute?start=
GET  /api/position/stock_position_days
GET  /api/profit/stats?period=
GET  /api/profit/history?start=&end=
GET  /api/trade_score/get_stats
GET  /api/trade_details/raw_query
GET  /api/trade_details/trade_points?code=&start=&end=&term=
GET  /api/trade_details/trade_points/current?code=
POST /api/trade_details/upload_records?broker=
POST /api/backtest/run
GET  /api/backtest/strategies
GET  /api/quota/kline/day?code=&start=&end=
```
