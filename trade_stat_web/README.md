# TradeStat Web (新前端)

TradeStat 的前端，技术栈与 [`tick-stock-panel/frontend`](../tick-stock-panel/frontend) 完全一致。

## 技术栈

| 层 | 选型 |
|---|---|
| 构建 | Vite 5 + Rollup |
| 语言 | TypeScript 5（`strict` / `noUnusedLocals` 全开） |
| 框架 | React 18 |
| 路由 | React Router 6（全部页面 `lazy()`） |
| 样式 | Tailwind CSS 3 + HSL CSS Variables |
| 数据 | TanStack Query 5 |
| 表格 | 自研 + `@tanstack/react-virtual` 虚拟滚动 |
| 图表 | ECharts 5 |
| 图标 | lucide-react |
| 字体 | Inter + JetBrains Mono（`@fontsource` 自托管） |
| 测试 | Vitest + jsdom |

## 快速开始

生产用 Docker（前端容器内部 nginx 反代 `trade_stat_api:8080`）：

```bash
# 在仓库根目录
docker compose up -d            # 前端 18889 / 后端 18888 / MySQL 18887
# → http://localhost:18889
```

本地开发（vite dev server 跑在 18892，避开 Docker 版的 18889）：

```bash
pnpm install
BACKEND_PORT=18888 pnpm dev     # 用 Docker 里的后端
# → http://localhost:18892
```

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `BACKEND_HOST` | `127.0.0.1` | 后端主机 |
| `BACKEND_PORT` | `18890` | 后端端口 |

## 常用命令

```bash
pnpm dev        # 开发服务器 (18892)
pnpm build      # 类型检查 + 生产构建
pnpm preview    # 预览构建产物
pnpm test       # 单元测试
```

## 目录结构

```
src/
├── main.tsx                  应用入口
├── router.tsx                路由表（路径与旧版一致）
├── index.css                 设计语言 CSS Variables
├── lib/
│   ├── api.ts                ★ 统一请求封装 + 后端信封解包
│   ├── queryKeys.ts          QueryKey 工厂
│   ├── useSharedQueries.ts   共享查询 hooks
│   ├── codeMap.ts            股票代码→名称映射（含空值保护）
│   ├── chartOptions.ts       ★ 分析页 6 个图表的 ECharts 配置构建器
│   ├── format.ts             数字/金额/百分比格式化 + 红涨绿跌
│   ├── colors.ts             图表调色板（画布不吃 CSS 变量）
│   ├── cn.ts                 clsx + tailwind-merge
│   └── theme.ts              暗色/亮色切换
├── components/
│   ├── Layout.tsx            侧栏 + 主题切换 + 全局 Toast
│   ├── ChartCard.tsx         ★ 统计卡片（标题/提示/大数值/辅助行）
│   ├── InfoTip.tsx           ★ 悬停说明气泡
│   ├── EChart.tsx            ★ 通用 ECharts 容器（自动 resize/dispose）
│   ├── Table.tsx             ★ 通用表格（含虚拟滚动）
│   ├── DatePicker.tsx        ★ 月历（支持隐藏周末）
│   ├── KLineChart.tsx        ECharts 日K
│   ├── KLineModal.tsx        K线弹窗
│   ├── ProfitCurve.tsx       收益曲线
│   ├── ScoreDistribution.tsx 评分分布
│   ├── StockSearch.tsx       股票搜索
│   ├── Modal.tsx             可访问弹窗（焦点陷阱/ESC）
│   ├── Toast.tsx             全局 toast
│   ├── Card.tsx / ui.tsx     卡片与基础原子组件
│   └── EmptyState / ErrorState / PageLoading
└── pages/
    ├── analysis/{Dashboard,Score,Backtest}.tsx
    ├── position/{Current,History,Timeline}.tsx
    ├── trade/{Details,Upload}.tsx
    └── NotFound.tsx
```

## 路由

路径与旧版（UmiJS）完全一致，书签与外部脚本不受影响：

```
/                        → /analysis/dashboard
/analysis/dashboard      分析总览
/analysis/score          交易评分
/analysis/backtest       策略回测
/position/current        当前持仓
/position/history        历史清仓
/position/timeline       历史持仓（日历）
/trade/details           交易记录
/trade/upload            上传交易
/settings/compute        系统设置 → 交易计算（异步任务 + 实时进度）
```

## 分析总览页（已 1:1 复刻旧版）

### 页面结构

```
┌─ 当前市值 ─┬─ 总收益 ──┬─ 总流水 ──┬─ 总次数 ─┐   ← 4 个统计卡（右上角有说明 tooltip）
│  ¥ 3,202,843.32 │ ...    │ ...      │ 4670     │
│  持仓收益: ...   │ 本周/本月 │ 本周/本月 │ 本周/本月 │
└───────────┴──────────┴──────────┴─────────┘
┌─ 累计收益趋势 │ 每日收益 │ 每月收益 │ 每年收益 ──────┐  ← 4 个 Tab
│        折线+渐变面积  或  柱状图（红涨绿跌）           │
└─────────────────────────────────────────┘
┌─ 数据分布 ─────────────────────────────────┐
│  资金流水分布(饼)      │  利润排名(柱)         │
│  交易次数分布(环)      │  持股时长排名(横向柱)   │
└─────────────────────────────────────────┘
```

### 接口与字段

| 接口 | 用途 | 关键字段 |
|---|---|---|
| `GET /dashboard` | 4 张统计卡 + 4 个分布图 | `marketValue` `currentProfit` `totalProfit` `weekProfit` `monthProfit` `capitalFlow` `weekCapitalFlow` `monthCapitalFlow` `tradeCount` `weekTradeCount` `monthTradeCount`<br>`capitalFlows` `profitRanks` `tradeCounts` `holdTimes` |
| `GET /profit/stats?period=day\|month\|year` | 收益趋势与周期柱状图 | `profit`（当期盈亏）、`sumProfit`（累计） |
| `GET /stockInfo` | 代码 → 名称映射 | `code` `name` |

### 交互清单（与旧版一致）

| 交互 | 旧版 | 新版 |
|---|---|---|
| 4 个说明 tooltip（悬停） | ✅ | ✅ 文案完全相同 |
| 4 个周期 Tab（点击切换） | ✅ | ✅ |
| 图表 dataZoom 缩放 | ✅ | ✅ |
| 图表 toolbox（保存图片等） | ✅ | 保留缩放，去掉 toolbox |

### 已修正的旧版缺陷

| 缺陷 | 说明 |
|---|---|
| 点回「累计收益趋势」Tab 图表变空 | 旧版发 `period=profitTrend`，后端 SQL CASE 无匹配返回 `{}`。新版复用 `period=day` 的 `sumProfit`，始终有数据 |
| 交易次数值是字符串 | 后端 `tradeCounts` 返回 `"424"`（字符串），直接喂给图表会算错，新版统一 `Number()` |
| 硬编码图表配色 | 旧版写死 `rgb(255,70,131)`，新版走 palette，明暗主题都正确 |

### 累计收益趋势：数字保留两位小数

坐标轴刻度和 tooltip 都走同一个格式化函数（`money2`）：

```ts
const money2 = (v: number) =>
  v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
```

效果：

```
Y 轴:  300,000.00 / 0.00 / -300,000.00 / ... / -1,500,000.00
悬停:  2026-09-11
       累计收益 -913,300.93
```

原先 ECharts 默认按整数分档，浮点尾数也被原样输出（如 `-913300.9345`）。
左侧 grid 相应从 64 加到 96，避免千分位 + 两位小数后标签被裁。

## 当前持仓页（已 1:1 复刻旧版）

### 页面结构

```
当前持仓                                    [+ 买入] [− 卖出] [刷新]
┌──────────────────────────────────────────────────────────────┐
│ 股票名称 代码 当前价格 数量 市值 当前成本 上次清仓 建仓时间 持仓时间 盈亏比例 盈亏金额  操作 │
│ 桂林三金 002275 ¥13.86 41700 ¥577962 ¥13.71 首次建仓 ...  1.09% ¥6255  买入 卖出 操作记录 查看K线 │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ 总市值: ¥ 3202843.32                        总盈亏: ¥ -406411.83 │
└──────────────────────────────────────────────────────────────┘
```

### 接口

| 接口 | 用途 |
|---|---|
| `GET /position/current_positions` | 持仓列表 |
| `POST /trade_details` | 新增买入/卖出记录 |
| `GET /position/compute?start=` | 提交后重算持仓 |
| `GET /trade_details/raw_query?code=` | 操作记录抽屉 |
| `GET /quota/kline/day` + `GET /trade_details/trade_points/current` | K线弹窗（含买卖点） |

### 字段计算口径（与旧版完全一致）

| 字段 | 公式 |
|---|---|
| 市值 | `price × vol` |
| 当前盈亏金额 | `(price − currentCost) × vol` |
| 当前盈亏比例 | `(price − currentCost) × 100 / currentCost` |
| 持仓时间 | `now.diff(buildPositionTime, 'day') + 1` 天 |
| 上次清仓时间 | 空值显示「首次建仓」 |

### 交互清单（逐项验证通过）

| 交互 | 行为 |
|---|---|
| **工具栏「买入」** | 打开买入抽屉，空白表单（数量默认 10） |
| **工具栏「卖出」** | 打开卖出抽屉，空白表单 |
| **行内「买入」** | 打开买入抽屉，预填 `代码 / 当前时间 / 数量10 / 当前价格` |
| **行内「卖出」** | 打开卖出抽屉，预填 `代码 / 当前时间 / 持仓数量 / 当前价格` |
| **行内「操作记录」** | 打开抽屉，分页 + 可排序的该股交易明细 |
| **行内「查看K线」** | 打开弹窗，区间 = 建仓日 ~ 今天，叠加买卖点标记（B/S/T） |
| **「刷新」** | 重新拉取持仓 |
| **表单提交** | 校验 → `POST /trade_details` → 自动 `GET /position/compute` → 关闭抽屉 → 刷新列表 |

### 表单校验（与旧版一致）

```
未选股票   → toast「请选择一只股票」
未填时间   → toast「请选择交易时间」
数量 ≤ 0   → toast「交易数量不能小于1」
价格 ≤ 0   → toast「交易价格不合法」
```

### 已知限制（与旧版相同，非新引入）

提交后调用的 `/position/compute?start=今天` 在**非交易日（周末/节假日）不会更新持仓**，
因为后端按交易日匹配行情。旧版同样使用今天的日期，行为完全一致。

### 买入/卖出表单：数字框可以完全清空

之前把「数量/价格/手续费/税费」里的数字删掉，输入框会立刻回填成 `0`，删不干净。

原因在 `TradeFormDrawer` 的 `onChange`：

```tsx
// 旧：清空时 NumberInput 传上来 null，被 ?? 0 又变回 0
onChange={(v) => setForm((f) => ({ ...f, vol: v ?? 0 }))}
```

`NumberInput` 本身是支持空值的（`value ?? ''`，清空回传 `null`），
是外层把它强制降级成了 0。现在表单数字字段统一用 `number | null`：

```tsx
onChange={(v) => setForm((f) => ({ ...f, vol: v }))}
```

- 输入过滤：只接受数字，价格/手续费/税费可带一个小数点，其余字符（字母、`-`、`+`、空格、全角符号）
  在输入或粘贴时直接被丢弃；全角数字/句号自动转半角（`５.２０` → `5.20`）
- 数量框 `allowDecimal={false}`：只能输整数（股数）
- 提交时校验：`if (!form.vol || form.vol <= 0) throw '交易数量不能小于1'`
- 手续费/税费提交时按 `?? 0` 兜底（不填就是 0）

### 清仓当天仍显示，次日自动消失

原来一旦清仓，`stock_position` 里的行立刻被删掉，股票当天就从「当前持仓」消失了 ——
卖完就看不到结果，体验很差。现在：

| 环节 | 行为 |
|---|---|
| `ComputeProfitDay` | `vol == 0` 且**清仓日 = 计算区间的最后一天**时，仍产出一条 `vol = 0` 的持仓记录 |
| `saveData` | 已落库的行不再进 `clearCodes` 删除名单 |
| `getCurrentPositions` | `vol = 0` 的行只在该股 `stock_history_position` 的清仓日是**今天**时返回 |
| 下一次计算 | `deleteZeroVol()` 先把历史遗留的 0 股行清掉，当天清仓的再重新写入 |

前端对这类行的处理：

- 名称后加灰色「已清仓」标签
- 数量 0、市值 ¥0.00、成本显示 `—`、盈亏比例 `—`
- **盈亏显示当天已实现金额**（来自 `/position/intraday_profit` 的 `todayProfits`）
- 隐藏「买入 / 卖出」按钮，保留「操作记录 / 查看K线」
- 不计入底部「当前市值 / 当前盈亏」和两个饼图（那部分属于顶部「当日盈亏」）

### 当前成本以计算任务的结果为准

页面的「当前成本」列用的是 `currentCost`。旧实现是**现场重算**：从「上次清仓时间的次日」开始重新累加买卖，
而「上次清仓时间」是从交易的 `term` 标记反推的——`term` 是历史遗留字段，
只要曾经误判过一次清仓就会永久留下标记。

002298 就是受害者：2026-05-20 那天持仓从未归零（199,800 → 210,200 → 180,000），
但有 3 笔交易被打了 `term` 标记，于是

```
上次清仓时间 = 2026-05-20（假的）
当前成本     = 从 2026-05-21 起累加 = 9.45
历史持仓成本 = 全周期累加（stock_position_day.avg_cost）= 9.93  ← 正确
```

修复：

1. `currentCost` 直接取 `stock_position.cost`（计算任务产出的加权成本，与 `stock_position_day.avg_cost` 同源）
2. 「上次清仓时间」改为查 `stock_history_position` 的真实清仓记录（`max(close_time)`），
   没有记录就表示该周期从未清仓
3. 删除 `calculateCurrentCost()`：既依赖不可靠的 term，卖出金额还错把手续费加了回去

修复后 002298：`cost = currentCost = 9.933599`、`lastClearTime = null`。

### 表格排序

表头可排序列：**市值 / 当前成本 / 当前盈亏比例 / 当前盈亏金额 / 当前价格**。

之前点表头没反应 —— `Current.tsx` 给 `Table` 传的是 `sortField={undefined} sortOrder={null}`，
且没接 `onSortChange`，而 `Table` 的 `handleSort` 有一句 `if (!col.sortable || !onSortChange) return`，
所以点击直接被忽略（组件本身不做排序，需要调用方排好数据）。

现在页面内自己做本地排序（持仓只有几只，不需要服务端）：

```tsx
const [sort, setSort] = useState({ field: '', order: null })
const sortedRows = useMemo(() => {
  if (!sort.field || !sort.order) return rows
  const dir = sort.order === 'ascend' ? 1 : -1
  return [...rows].sort((a, b) => (sortValue(a, sort.field) - sortValue(b, sort.field)) * dir)
}, [rows, sort])
```

点击顺序：降序 → 升序 → 取消；排序在行情每 5 秒刷新后依然保持（按最新价重排）。

### 当日盈亏面板 + 分时盈亏曲线

页面最上方是一块「当日盈亏」面板，下面紧跟当天（或最近交易日）的分钟级盈亏曲线，
再往下才是两个比例饼图和持仓表。

```
┌ 当日盈亏  +¥ 199,696.97        [2026-11-27（上一交易日）] ┐
│ 当前盈亏 ¥ -406,411.83   当前市值 ¥ 3,202,843.32         │
│ ┌──────────────────────────────────────────────────────┐ │
│ │            （09:30 → 15:00 分钟级盈亏曲线）            │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

| 口径 | 计算方式 |
|---|---|
| **当日盈亏** | `Σ [ 当期持仓 × 现价 − 昨收持仓 × 昨收 − 今日买入额 + 今日卖出额 ]`，按分钟推进 + 秒级快照补最后一个点 |
| **当前盈亏** | `Σ (最新价 − 持仓成本) × 持仓数量`（该持仓周期的累计，含已实现） |
| **当前市值** | `Σ 最新价 × 持仓数量` |

**当日盈亏为什么不是 `(现价−昨收)×持仓`**：那个式子只在当天没有成交时成立。考虑三种场景：

| 场景 | 只看当前持仓会怎样 | 正确口径 |
|---|---|---|
| 今天买入 | 新买的份额按「昨收」算成本 → 高估收益 | 按买入价计成本（`− 今日买入额`） |
| 今天卖出 | 卖掉的份额直接消失 → 已实现收益丢失 | 按卖出价结算（`+ 今日卖出额`） |
| 今天清仓 | 股票不在持仓表里 → 当日盈亏完全不计 | 通过当日成交反推昨收持仓（`昨收量 = 现量 − 今日买入 + 今日卖出`） |

实测（2026-11-30）：002487 卖出 20,100 股，旧口径只算剩余 200 股（+264），
新口径含三笔卖出的已实现收益（+21,972）；002275 买入 19,600 股，
新口径按 13.89 的买入价而非 13.86 的昨收计成本。

实现要点：

- 后端新增 `GET /position/intraday_profit`（`IntradayProfitService`），
  行情走**东方财富 `trends2`（1 分钟粒度）**，失败降级到**新浪 5 分钟 K 线**
- 一次请求 `ndays=5` 拿最近 5 个交易日：开盘后取今天，未开盘/休市自动退到**上一个交易日**
  并在面板上标注日期，所以任何时间打开都有内容
- 昨收的取法：展示的是最后一天就用 `data.preClose`；展示更早的交易日则取**前一日最后一根分钟线**
- **X 轴固定为完整交易时段**（09:30-11:30 / 13:00-15:00，242 个刻度），
  不会因为开盘初期只有几个点就把坐标轴拉伸；曲线只画到「当前时间」，其余为 null
- **午休不断开**：东财分钟线是 11:30 → 13:01（缺 13:00），坐标轴上 13:00 为 null，
  用 `connectNulls: true` 跨过去，曲线和面积在午休处保持连续
- **最高/最低点标注**：在「已经出现」的数据里取极值，用 `markPoint` 打点并标 `时间 + 金额`；
  标签方向按位置自适应（贴左边界改右、贴右边界改左），避免被坐标轴裁掉。
  极值随行情实时更新，创出新高/新低时标记自动移动
- **不开盘时展示上一个完整交易日**（集合竞价 / 收盘 / 周末均适用）：
  取数时传 `preferBeforeDay=今天`，让数据源返回今天之前的最近交易日，
  并在面板上标注「2026-11-27（上一交易日）」
- **秒级实时覆盖**：盘中曲线最后一个点用腾讯批量快照（`qt.gtimg.cn`，一次请求拿全部持仓，
  含最新价/昨收/时间戳）替换——东财分钟线只有 1 分钟粒度，靠这层把刷新压到秒级
- **表格与饼图同步刷新**：分时接口会顺带返回 `prices`（code → 最新价），
  前端优先用它覆盖 `position/current_positions` 返回的价格，
  于是曲线每 5 秒刷新时，表格价格、市值、盈亏和两个饼图一起更新，
  不需要额外请求持仓接口（那份价格来自按代码逐个拉的分钟线，最多滞后 1 分钟）
- 缓存分层：分钟线 20 秒 / 实时快照 2 秒；6 线程并行取数
- 前端轮询：**盘中 5 秒**，集合竞价与午休 15 秒，收盘后停止
- 调试开关：`-Dintraday.status.override=PRE_OPEN|CLOSED|TRADING` 可强制指定交易状态，
  便于盘中验证「不开盘」的页面表现（不设置时无影响）
- 曲线的时间轴上按「该时刻之前已发生的成交」滚动计算，所以 09:30 买入前的点不会被算进那笔买入
- 与「历史持仓」页的 `day_profit` 口径一致（都含当日已实现盈亏），差异仅来自取价时点
  （`day_profit` 用收盘价，曲线用当前最新价）

### 持仓表上方的两个比例饼图

表格上方并排展示（复用历史持仓页同一套构建器，仅标题不同）：

| 饼图 | 口径 |
|---|---|
| **当前仓位占比** | `市值 = 数量 × 现价` 的占比 |
| **当前盈亏占比** | `(现价 − 成本) × 数量` 的占比，红=盈利 绿=亏损 |

同时收紧了表格列宽（1625 → 1505），1920 屏宽下整表不再横向滚动 ——
此前「当前盈亏比例 / 当前盈亏金额」会被右侧固定的「操作」列遮住。

## 交易记录页

### 筛选条件

| 条件 | 说明 |
|---|---|
| 股票 | 搜索下拉（按代码/名称/拼音） |
| **交易时间** | **起止日期范围，转成 `startTime=YYYY-MM-DD 00:00:00` / `endTime=YYYY-MM-DD 23:59:59` 传给后端** |
| 操作方向 | 全部 / 买入 / 卖出 |
| 是否清仓 | 全部 / 是 / 否 |

筛选生效后会显示「当前筛选」摘要条与命中总数；「重置」在有任一条件时可用。

### 分页

- **默认每页 10 条**，可选 10 / 20 / 50 / 100
- 切换每页条数时自动回到第 1 页
- 数据量 > 100 时自动启用虚拟滚动

## 历史清仓页（已 1:1 复刻旧版）
### 页面结构

```
历史持仓记录                        选择股票：[搜索框] [查询] [清除]
┌──────────────────────────────────────────────────────────────┐
│ ▸ 股票名称 代码 开仓时间 清仓时间 持仓天数 总支出 总收入 操作次数 最终收益 最终收益率  操作 │
│ ▸ 展开后：该笔持仓的全部成交明细（操作时间/方向/数量/价格/佣金/税费）          │
└──────────────────────────────────────────────────────────────┘
```

### 接口

| 接口 | 用途 |
|---|---|
| `POST /position/stock_history_positions?pageSize=&pageNo=&order=&field=` | 列表（body 传 `{code}`） |
| `GET /quota/kline/day` + `GET /trade_details/trade_points?code=&start=&end=&term=` | K线（含该周期买卖点） |

### 排序字段映射（踩过的坑）

后端虽然会 `camelToSnake`，但有两个列名与转换结果不一致，传驼峰会 **500**：

| 前端 | 后端列名 |
|---|---|
| `holdDays` | `hold_time`（不是 `hold_days`） |
| `count` | `trade_count`（不是 `count`） |

### 交互清单

| 交互 | 行为 |
|---|---|
| 展开箭头 | 展开该笔持仓的成交明细；**横向滚动时明细固定在左侧不跟随** |
| 选择股票 | **选中即应用筛选**（不需要再点查询）；「清除」可一键取消 |
| 清除按钮 | 清空股票筛选，回到全部记录 |
| 列排序 | 8 列可排序，点击切换 降序 → 升序 → 取消 |
| 查看K线图 | 弹窗，区间 = 开仓日 ~ 清仓日，叠加该周期买卖点 |
| 查看评分 | 弹窗，**纯前端计算**（见下） |

### 交易评分（纯前端，不调接口）

完全照搬旧版算法，四项满分 100：

| 维度 | 满分 | 依据 |
|---|---|---|
| 收益评分 | 40 | `profitRate` 分档（≥30% 满分，≤-20% 5分） |
| 持仓时间评分 | 20 | `holdDays` 分档（7~30 天满分） |
| 时机评分 | 20 | `opt && profitRate` 分档 |
| 风险控制评分 | 20 | `|profitRate|` 越小越高 |

## 历史持仓页（日历）

### 页面结构

```
历史持仓
┌──────────────┐  ┌─ 2026-11-27 持仓明细 ────────┐
│  2026年11月   │  │ 当日盈亏 ¥ 277,449.93        │
│ 一 二 三 四 五 │  │ 股票 数量 成本 现价 市值 盈亏 │
│ 26 27 28 29 30│  │ ...                          │
│  ●  ●  ●  ●  ● │  └──────────────────────────────┘
│  2  3  4  5  6 │
│  ●  ●  ●  ●  ● │
└──────────────┘
  ● 盈利  ● 亏损  ● 持平
```

### 日历圆点配色

按**当日盈亏合计**着色（该日所有持仓 `dayProfit` 之和）：

| 当日盈亏 | 圆点 |
|---|---|
| > 0 | 红（`bg-bull`） |
| < 0 | 绿（`bg-bear`） |
| = 0 | 灰（`bg-muted`） |
| 无数据 | 不显示 |

> ⚠️ 用的是 `dayProfit`（当日变动），不是 `profit`（该股累计盈亏）。
> 用后者会把「历史累计亏损但今天涨了」的日子错标成绿色。

### 接口

`GET /profit/history?start=&end=` → `{ 日期: [该日各持仓明细] }`

### 当日明细：两个比例饼图 + 当日盈亏列

点击日历上的某一天，右侧明细区顶部会并排展示两个饼图：

| 饼图 | 口径 | 配色 |
|---|---|---|
| **当日持仓比例分布** | 各股票 `市值 = 数量 × 现价` 的占比 | 主题调色板（每股一色） |
| **当日盈亏比例分布** | 各股票 `dayProfit` 的占比 | **红=盈利、绿=亏损**，同色系深浅区分个股 |

实现要点：

- ECharts 饼图不支持负值，所以「盈亏饼图」的扇区大小取 `|dayProfit|`，颜色表达盈亏方向，
  金额（带正负号）显示在图例和 tooltip 上
- 图例的 `itemStyle.color` 必须显式传入扇区颜色 —— ECharts 默认按调色板顺序取色，
  否则会出现「亏损股在图例里也是红色」的错误
- 表格新增 **当日盈亏** 列（`dayProfit`），原「盈亏」列改名为 **累计盈亏**（`profit`，该持仓周期内的累计）


## K 线买卖点标记

### 类型

| 标记 | 含义 | 颜色 |
|---|---|---|
| **O** | **建仓**（持仓周期内第一次买入） | 橙 |
| B | 买入 | 红 |
| S | 卖出 | 绿 |
| T | 做 T | 蓝 |
| C | 清仓 | 灰 |

`O` 是前端派生的：后端只返回 B/S/T/C，前端按日期取「第一个买点」改名为 O。

### 当前持仓页：只显示本轮周期

后端 `/trade_details/trade_points/current` 返回的是该股票**全部历史**操作点（含已清仓的旧周期）。
当前持仓页只需展示本轮，因此前端做两层处理（`lib/tradePoints.ts`）：

```
1. sliceSinceLastClear(points)   剔除最后一个 C（清仓）点之前的所有点
2. markFirstBuyAsOpen(points)    把剩余点里第一个 B 改名为 O
```

实测（大金重工 002487，有两个已清仓旧周期）：

| 后端返回 | 前端展示 |
|---|---|
| `2025-12-25 B` / `2025-12-31 C` / `2026-01-12 B` / `2026-01-15 C` / `2026-11-25 B` / `2026-11-26 B` / `2026-11-27 S` | `2026-11-25 O` / `2026-11-26 B` / `2026-11-27 S` |

从未清仓的股票（如 002298 全程持有，无 C 点）保留全部操作点，O 落在最早那次买入。

### 历史清仓页：按持仓周期区间取点

`pointsSource={{ type: 'range', start, end, term }}` → `/trade_details/trade_points?code=&start=&end=&term=`，
后端已按 `term` 过滤，前端只需标记 O。

### 点标记看明细

点击任意标记弹出「交易详情」：

```
交易详情  2026-11-13  建仓
【2026-11-13 13:30:01】以【125.25】价格【买入】【1500】股
当前持仓【1500】股
```

## 接口性能：`/profit/history` 优化

### 问题

历史持仓日历页的 `/api/profit/history?start=&end=` 实测 **18.7s / 47.5s / 32.6s**，
且**返回 0 条**（数据全被过滤掉）。

### 根因链

```
ProfitServiceImpl.getStockPositionDays()
  └─ 每行都调 stockQuotationService.getTradeDays()     ① 远程东财（每次请求、含 3 次重试退避）
  └─ days.contains(day)  Linear 查找 × 上千个日期       ② O(n) 扫描
  └─ 每行 dayProfit==0 时调 getStockQuotationAtDay()    ③ stock_condition 表为空 → 退化成「逐行远程爬取」
```

① 东财限流 → 返回空列表 → `days` 为空 → **所有行都被判为「非交易日」跳过** → 0 条结果，
且已经耗掉几十秒的重试时间。

### 修复

| # | 改动 | 效果 |
|---|---|---|
| 1 | **交易日历 6 小时内存缓存** + 失败时沿用旧缓存 | 请求路径不再依赖远程 |
| 2 | **启动后台预热**（`@PostConstruct` 守护线程） | 首次访问即命中缓存 |
| 3 | `List.contains` → `HashSet` | O(n) → O(1) |
| 4 | 停牌判断改为**一次批量查库**（`getByCodesAndRange`） | 消除逐行远程请求 |
| 5 | 日历不可用时**降级为只过滤周末** | 限流时不再返回空数据 |

### 效果

| | 优化前 | 优化后 |
|---|---|---|
| 响应时间 | 18.7s / 47.5s / 32.6s | **0.010 ~ 0.026s** |
| 返回数据 | 0 条 ❌ | 59 天 / 150 条 ✅ |
| 周末/节假日过滤 | 失效 | 正确（中秋 9-25、国庆 10-1~10-7 均剔除） |

约 **2000 倍**提升，且修复了「限流时返回空数据」的正确性问题。

## 股票基础信息同步

### 解决的三类问题

| 问题 | 处理 |
|---|---|
| **新上市股票** | 快照里有、库里没有 → `INSERT` |
| **ST 戴帽 / 摘帽**（名称变化） | 库里名称过期 → `UPDATE name + spelling` |
| **退市** | 快照里消失 → `UPDATE status = 0`（保留记录，历史交易仍能显示当时名称） |

### 接口

```bash
# 预览：只比对不写库
curl -X POST "http://localhost:18888/stockInfo/syncAll?dryRun=true"

# 实际执行
curl -X POST "http://localhost:18888/stockInfo/syncAll"
```

返回：`{ snapshotTotal, inserted, renamed, delisted, revived, costMs, renameDetails[], delistedDetails[] }`

### 实现要点

- **数据源**：东财 `push2/clist` 全量快照，分页 100 条 ≈ 60 次请求，约 20~30 秒
  （旧的 `sync()` 遍历 `000000`~`999999`，一百万次请求，实际不可用）
- **可靠性**：3 个镜像轮换（`push2` / `7.push2` / `82.push2`）、分页间隔 250ms、失败退避重试
- **一致性保护**：任一分页最终失败，或抓到数量 < `total × 95%`，**直接放弃本次同步**——
  绝不用残缺快照去比对，否则会把大量正常股票误标为退市
- **幂等**：同步完成后再跑一次 dryRun 应为全 0
- **定时**：`StockInfoSyncTask` 每个工作日 16:30（收盘后）自动执行

### 踩过的三个坑

| 坑 | 现象 | 解决 |
|---|---|---|
| 全角 vs 半角 | 东财返回「万科Ａ」，库里是「万科A」，**700+ 只股票被误判为更名** | 比对前统一转半角 `normalizeName()` |
| `92xxxx` 代码段 | 北交所 2024 年起启用 `920xxx`，被误判成深市 `sz`（360 条） | 代码前缀 `43/83/87/88/92` 均归为 `bj` |
| B 股未纳入快照 | 深B（`200xxx`）不在 A 股快照里，会被判退市 | `coveredBySnapshot()` 只对快照覆盖的代码段判退市 |

### 本次同步实绩（数据尘封 9 个月后）

```
总行数   23546 → 24612
股票数    4937 →  6003
ST 数      229 →   323
退市标记     0 →    12
新增 1066（含北交所 366）· 更名 712 · 标退市 12
```

更名样例：`*ST全新 → 全新好`（摘帽）、`美丽生态 → *ST美丽`（戴帽）、`深康佳A → *ST康佳A`

### 存量库升级

```bash
mysql -uroot -p123456 trade_memo < sql/migration/2026-11-29_stock_info_status.sql
```

新库无需执行（`sql/init/trade_memo.sql` 已包含）。

## 标的搜索（移植自 tick-stock-panel）

参考项目 `GET /api/kline/instruments/search` 的核心是**分层匹配**，本项目已移植并按自身数据特点做了适配。

### 后端 `GET /suggestStocks`

| 参数 | 说明 |
|---|---|
| `q` / `name` | 关键字（`q` 为新参数，`name` 兼容旧调用方） |
| `limit` | 返回上限，默认 20，最大 50 |
| `types` | 类型过滤，逗号分隔，如 `GP-A,GP-A-KCB,ETF`；不传则不限 |

**匹配优先级**（高分在前，同层内股票 > ETF/指数 > 基金债券）：

```
1. 代码前缀        0022   → 002200 / 002201 ...
2. 拼音首字母前缀  payh   → 平安银行
3. 名称前缀        平安   → 平安银行
4. 包含匹配        银行   → 平安银行 / 招商银行 ...
```

### 与参考实现的差异

| 项 | tick-stock-panel | 本项目 |
|---|---|---|
| 数据源 | Polars 内存 DataFrame | Guava Cache（`LocalCache.STOCK_KEYWORD_CACHE`） |
| 拼音 | `pypinyin` + 多音字词典 + `lru_cache` | 直接用 `stock_info.spelling`（建库时已算好，无需额外依赖） |
| 多音字 | 支持（重庆 → cq/zq） | 单值（取决于入库时的 spelling） |
| 资产类型 | `asset_types` 参数 | `types` 参数（取值是库里的 `type` 字段） |

> **踩坑记录**：`stock_info.code` **不唯一**（`000001` 同时是上证指数、平安银行、以及一只基金），
> 缓存键必须用 `code|type|name` 组合键，否则同代码标的互相覆盖，实测会丢 1766 条。

### 前端

`StockSearch` 改为**服务端搜索 + 250ms 防抖**，不再在本地过滤 `/historyStocks`（只有 174 条已交易标的，
搜不到没交易过的股票）。非股票结果会带类型角标（如 `ETF`）以免混淆。

## 主题定制

左下角调色板图标 → 主题定制面板，支持三项自定义并**保存到浏览器本地**：

| 项 | 实现 |
|---|---|
| 文字字号 | `--font-scale`（0.85~1.35），覆盖所有 `text-[Npx]` 类 |
| 文字颜色 | `--fg-primary`，十六进制转 HSL 三元组 |
| 强调色 | `--accent`，影响按钮/链接/选中态 |

存储键：`localStorage['tf-theme-custom']`，值为 `{ fontScale, textColor, accentColor }`。

**防闪烁**：`index.html` 内联脚本在 React 挂载前就把变量写到 `<html>` 上，
所以刷新时不会先闪一下默认样式。`main.tsx` 里再调用一次 `applyThemeCustom()` 兜底。

**恢复默认**：删除 CSS 内联变量，回落到 `index.css` 里按明暗主题定义的内置值。

## 上传交易记录

**不需要选择券商**——后端 `AutoDetectParser` 按表头自动识别列，与列顺序无关。

### 必要列（缺任一即拒绝）

`成交日期` `成交时间` `证券代码` `操作` `成交数量` `成交价格` `手续费` `印花税`

### 支持的表头别名

| 标准列 | 别名 |
|---|---|
| 操作 | 买卖标志 / 交易类别 / 业务名称 |
| 手续费 | 佣金 / 标准手续费 |
| 印花税 | 交易税 |
| 成交日期 | 日期 |

`过户费` 为可选列，缺失按 0 处理。

### 实测覆盖

| 券商 | 结果 |
|---|---|
| 海通（3 个文件） | ✅ 153 / 6620 / 402 条 |
| 国信 | ✅ 132 条（成交时间是 `10333800` 这种 HHmmssSS 整数，已做归一化） |
| 招商 | ❌ 拒绝：`文件缺少必要列：手续费、印花税`（该券商导出文件确实没有这两列） |

## 关键设计决策

### 1. API 层统一解包信封

后端 Spring Boot 响应格式：

```json
{ "code": 0, "message": null, "data": ..., "total": "4517", "pageNo": 1 }
```

`lib/api.ts` 在**唯一一处**解包，业务代码直接拿 `data` 本体。三个坑已处理：

- **`total` 是字符串**（Java 字段类型是 String）→ `requestPaged` 统一 `Number()` 转换
- **`code !== 0` 是业务失败**（如 `code: 5` = 服务器内部错误）→ 统一抛 `ApiError` 并弹 toast
- **`data` 可能为 `null`** → 分页接口兜底成 `[]`

### 2. 排序字段必须转数据库列名

后端 `raw_query` 的 `field` 参数直接拼进 SQL `ORDER BY`，传 camelCase 会 500：

```ts
tradeTime → trade_time
transFee  → trans_fee
```

`api.ts` 里的 `SORT_FIELD_MAP` 负责映射。**这是踩过的坑**：不映射时所有排序请求都返回「服务器内部错误」。

### 3. 两个盈亏接口结构不同

| 接口 | 结构 |
|---|---|
| `profit/stats` | `{ 日期: 单个统计对象 }` |
| `profit/history` | `{ 日期: [该日各持仓明细, ...] }` |

### 4. 当前持仓字段前端计算

`position/current_positions` 只返回 `code/vol/cost/price/currentCost`，**没有** `marketValue` / `totalProfit` / `profitRate`，需前端计算：

```
市值     = vol × price
浮动盈亏 = (price − currentCost) × vol
盈亏比例 = (price − currentCost) / currentCost
```

### 5. 空值防御

- `commission` / `tax` / `transFee` 在买入记录里是 `NULL`（无印花税）→ 渲染时 `?? 0`
- `sessionStorage` 的 `codeMap` 可能缺失 → `JSON.parse(null)` 返回 `null`，直接取值会崩，`lib/codeMap.ts` 全部做了兜底

### 6. 隐藏周末用「构造列」而非 CSS

旧版用 antd 的 CSS 选择器隐藏周末列，但用错了类名（v4 是 `.ant-picker-date-panel`，不是 v3 的 `.ant-picker-calendar-date-panel`），规则从未生效；且列索引用 `7/1` 会误伤周一。

新版 `DatePicker` 直接按 `hideWeekend` 构造列，从根上没有选择器失效风险。

### 7. 虚拟滚动

交易记录 4517 条、持仓日 18432 条，全量渲染会卡。`Table` 的 `virtualized` 开关启用 `@tanstack/react-virtual`，DOM 节点数恒定。

## 构建产物

```
dist/assets/index-*.js       285 KB │ gzip  92 KB   ← 主包
dist/assets/echarts-*.js   1,035 KB │ gzip 343 KB   ← 独立 chunk
dist/assets/Table-*.js        42 KB │ gzip  13 KB
```

对比旧版：主包 gzip 332 KB → **92 KB**。

`echarts` 通过 `vite.config.ts` 的 `manualChunks` 拆出独立 chunk，不阻塞首屏。

## 部署

```bash
# 独立构建
pnpm build

# Docker（多阶段构建，CI 可独立完成）
docker build -t tradestat-web .
```

`docker-compose.yml` 里已经是本目录：

```yaml
trade_stat_web:
  build:
    context: ./trade_stat_web
  container_name: trade_stat_web
  ports: ["18889:80"]
```

`nginx.conf` 的 `proxy_pass http://trade_stat_api:8080/` 与服务名对应，`/api/` 前缀在这里被剥掉。

## 迁移记录（旧版已下线）

本目录就是唯一的前端应用（2026-11-29 起）。此前并存的两套前端已经合并：

| | 旧版（UmiJS3 + AntD4） | 现在（本目录） |
|---|---|---|
| 技术栈 | UmiJS 3 + AntD 4 + bizcharts | Vite 5 + React 18 + Tailwind + TanStack Query + ECharts |
| Docker 目录 | `trade_stat_web/` | 同名目录，内容已替换 |
| 端口 | 18889（Docker）/ 18891（dev） | 18889（Docker）/ 18892（dev） |
| 主包 gzip | 332 KB | 92 KB |

- 后端接口**完全复用**，无任何后端改动
- 路由路径**完全一致**（书签与外部脚本不受影响）
- 视觉语言来自 `tick-stock-panel`：暗色为主 + 电光蓝强调 + 等宽数字 + 红涨绿跌
- 旧目录已从仓库删除（git 历史里仍可找回，压缩备份在本地临时目录）

## 交易计算页（系统设置 → 交易计算）

### 为什么改成异步

`/position/computeAll` 要遍历 199 只股票、32 万个自然日，写入 1.8 万行日持仓 + 400 多行历史持仓。
改造前实测 7~15 分钟，同步 HTTP 必然超时。

改造后：**提交即返回，前端轮询进度**。

| 接口 | 说明 |
|---|---|
| `POST /position/compute/async?mode=all` | 全量计算（等价 `/position/computeAll`） |
| `POST /position/compute/async?mode=from&startDay=yyyy-MM-dd` | 从指定日期（含）之后计算（等价 `/position/compute`） |
| `GET /position/compute/progress` | 查询当前/最近一次任务进度 |

进度对象包含：`status`（IDLE/RUNNING/SUCCESS/FAILED）、`phase`、`doneCodes/totalCodes`、`percent`、
`currentCode`、`costMs`、`positionDayRows/historyRows/tradeUpdates`、`error`、`logs`（最近 200 条）。

前端每 1 秒轮询一次，任务结束自动停止；同一时间只允许一个任务（计算会整表重建，并发会互相破坏）。

### 每日自动计算：收盘后 15:10

```java
@Scheduled(cron = "0 10 15 * * MON-FRI")   // A 股 15:00 收盘，留 10 分钟等收盘价落地
public void computeTodayPosition() {
    if (!isTradingDay(today)) return;       // 周末/节假日跳过，避免生成 0 盈亏的空行
    positionService.computeDayPosition(today);
}
```

**为什么改**：旧版本是「每天 00:10 计算昨天」，导致

| 问题 | 现象 |
|---|---|
| 当天数据要等第二天凌晨才入库 | 分析总览的总收益/本周/本月/趋势图**永远停在 T-1**，白天看不到当天涨跌 |
| 00:10 计算今天时行情还没出 | 生成一行 `day_profit = 0`、收盘价沿用上一交易日的**空行**，污染趋势图 |

改成收盘后计算当天后：

```
15:10 ── computeDayPosition(今天) ──► stock_position_day 写入当天行
                                      ├─ 分析总览：总收益/本周/本月/趋势图 当天即更新
                                      └─ 历史持仓日历：当天圆点当天就有
```

非交易日由交易日历（`IStockQuotationService.getTradeDays()`）判断并跳过；日历取不到时按交易日处理，宁可多算一次也不漏算。

### 阶段一：数据安全改造（`computeAllDayPosition`）

| # | 改动 | 解决的问题 |
|---|---|---|
| 1 | **先算后删**：计算阶段纯内存运算，完成后才清表 | 改造前先 `deleteAll` 再算，中途失败 → 三张表全空 |
| 2 | 「清表 + 写入」放进同一个 `TransactionTemplate` | 写入失败自动回滚，不再出现「删了但没写进去」 |
| 3 | 计算不放在事务里 | 避免十几分钟的长事务持锁 |
| 4 | `saveData` 分批 500 行写入 | 全量 1.8 万行一次性拼 SQL 会到 61MB，逼近 `max_allowed_packet` 64MB |
| 5 | 逐日 `log.info` 降为 `log.debug` | 32 万行日志本身就要几十秒 |

增量计算（`computeDayPosition`）同样按「每只股票一个事务」处理，失败只影响这一只。

### 实测

| | 改造前 | 改造后（缓存已热） |
|---|---|---|
| 全量耗时 | 7~15 分钟（同步请求必然超时） | **53~81 秒**（异步 + 行情缓存） |
| 失败影响 | 三张表清空 | 事务回滚，旧数据保留 |
| 进度可见性 | 无 | 每 1 秒刷新，含当前股票代码与日志 |

## 行情落库与四源降级链

日线行情统一落库到 `stock_condition`（`uk_code_day_fqt(code, day, fqt)` 唯一索引 + `ON DUPLICATE KEY UPDATE` 幂等 upsert），
取数时按 **东方财富 → 腾讯 → 新浪 → 同花顺** 依次降级。

### 本轮修掉的 7 个数据截断 bug

| # | 问题 | 后果 | 修复 |
|---|---|---|---|
| 1 | 腾讯接口 `count` 写死 640 | 002531 只拿到 2024-04 之后的行情，**持仓少 877 行**（2022~2024 全丢） | 按区间动态计算，超过 2000 条分页倒取（实测 3000+ 直接返回空） |
| 2 | 缓存命中只判断「非空」 | 之前为窄区间取过行情，缓存只有一段，被当成完整数据 | 起止双端覆盖校验 |
| 3 | **覆盖校验方向写反**（要求数据起点早于请求起点 30 天） | 所有数据源都被判「不完整」，最终退回同花顺的 140 条近期数据 | 起点改为「不晚于请求起点 +10 天」，终点「不早于请求终点 −15 天」 |
| 4 | 新浪 `datalen` 上限误判为 1023（实测 1800） | 002127/600268 只拿到近 3 年数据 | 上限提到 1800，超长区间直接跳过交给下一个源 |
| 5 | 降级链无重试 | 东财偶发 502/空响应，600887 直接丢掉 2023 年全部持仓 | 整链最多 3 轮，退避 1.2s / 2.4s |
| 6 | `5x` 开头的 ETF 被判成深市 | 512880 / 511990 东财返回 0 条 | `5/6/9 → sh`，`4/8/92 → bj`，其余 `sz` |
| 7 | 腾讯 `data[symbol]` 返回数组时 `ClassCastException` | 备用源整体失效 | `instanceof` 保护，直接跳过该标的 |

### 今天的日 K 永不信任缓存

`stock_condition` 存的是日 K，但**当天那一根是盘中实时变化的**：早上 09:39 抓到的
002487 是 26.42，收盘实际是 27.47。原来的缓存判定只要「有今天这一行」就算命中：

```java
// 旧：max >= 今天 就算覆盖
if (coversRequested(cached, start, end)) return cached;
```

于是 15:10 的收盘计算用的还是早上的价格，算出的当日盈亏比实时口径少了 1 万多。

修复后按区间拆分：

```
请求 [start, 今天]
  ├─ [start, 昨天] → 历史段走缓存（coversRequested 通过就直接用）
  └─ [今天, 今天]  → 每次回源刷新（一次请求/只/次）
```

效果：单只股票一次计算只多 1 个请求，但当天数据永远是新鲜的；
收盘后重算与实时接口的当日盈亏完全一致（250,976.46 vs 250,976.46）。

### 缓存命中判定用「最近交易日」而不是自然日

早期要求「已缓存今天的数据」才算命中，导致周末/节假日永远不命中，每次计算都把 199 只股票全部重拉一遍，
极易触发东财限流（限流又会退化成截断数据）。现在以交易日历的最近交易日为实际终点，周末计算可以直接复用周五的行情。

### 验证方法（与改造前备份逐值比对）

```bash
# 备份 → 还原到比对库 → 全量重算 → 逐值比对
docker exec trade_stat_db mysql -uroot -p123456 -e "DROP DATABASE IF EXISTS cmp_backup; CREATE DATABASE cmp_backup;"
docker cp trade_files/backup/compute_tables_*.sql trade_stat_db:/tmp/bk.sql
docker exec trade_stat_db sh -c "mysql -uroot -p123456 cmp_backup < /tmp/bk.sql"

# 成交量是否一致（排除有新导入交易的股票）
SELECT b.code, COUNT(*) FROM cmp_backup.stock_position_day b
JOIN trade_memo.stock_position_day c ON b.code=c.code AND b.day=c.day
WHERE b.vol<>c.vol GROUP BY b.code;
```

2026-11-29 实测：18,432 行中除 002298（当日新导入 156 条交易，净量 280,007 与重算结果一致）外，
**所有股票成交量逐行完全一致**；平均成本差异仅出现在当日修正过佣金/印花税的 16 只股票上。

## 上传去重（幂等）

### 问题

2026-11-29 18:14 一次重传，让 151 笔交易被插入两次：`row_key` 由 `code + Date.toString() + opt` 拼接，
Excel 里带前导制表符的代码会生成 `"\t002298Mon Jan 12 13:30:08 CST 2026false"` 这样的键，
与旧记录的键（无制表符）不一致，`findByKeys` 判不出重复。

### 修复

| # | 改动 |
|---|---|
| 1 | 用**内容键**（代码 + 成交时间 `yyyyMMddHHmmss` + 方向）判重，不再依赖历史 `row_key` 格式 |
| 2 | 批量上传一次性 `getByCodes` 取出涉及股票的既有交易，在内存里比对，避免逐条查库 |
| 3 | 代码先 `normalizeCode`（去掉空白/制表符/BOM）再判重和写入 |
| 4 | 新版 `row_key` 用「代码 + `yyyyMMddHHmmss` + 方向」，稳定可读（旧版依赖 JVM 语言与时区） |
| 5 | `createTradeDetail` 的 `substring(0,6)` 改为「先归一化再截断」，且长度不足 6 不再越界 |

实测同一文件上传两次：第一次「请求 1 条，其中已在库中 0 条，待新增 1 条」，第二次「已在库中 1 条，待新增 0 条」。

## 持仓计算的两个正确性修复（本轮）

### 1. 交易落在「没有行情」的日期时被静默丢弃

`ComputeProfitDay` 在当天取不到行情时直接 `continue`，**连当天的交易一起跳过**：

```java
StockQuotation stockQuotation = stringStockQuotationMap.get(day);
if (stockQuotation == null) {
    // ... 复制上一日仓位后
    continue;   // ← 这一天的 dayTrades 再也不会被处理
}
```

后果：买入被吞掉，后面的卖出就会「卖出量 > 持仓量」→ 负持仓 + 假亏损。

| 股票 | 情况 | 修复前 | 手工核算 |
|---|---|---|---|
| 001225 | 2023-02-13 买入（该股 2023-02-22 才上市） | **-49,066** | -81.23 |
| 688343 | 2023-04-03 卖出（首个行情日 04-04） | -50,469（假盈利） | — |
| 001300 / 001286 / 301332 | 同理 | 负持仓 | 已修正 |

修复：把这类交易**顺延到之后第一个有行情的交易日**，并写入 `CostResp.errors` 与 WARN 日志，一笔都不丢。

### 2. 成交价为 0 的交易被当成「免费买入」

688343 有一条 `2023-04-03 买入 500 股 @ 0.00`（次日 101.05 卖出），按 0 成本买入直接造出 **+50,469 元**假盈利。

修复：成交价 `<= 0` 的记录跳过并记入错误列表：

```java
if (td.getPrice() == null || td.getPrice().compareTo(BigDecimal.ZERO) <= 0) {
    log.error("成交价为 {}，该笔交易无法核算，已跳过", td.getPrice());
    errors.add(td);
    continue;
}
```

### 修复后的口径校验

用「现金流 + 持仓市值」独立核算，与系统结果逐分钱对齐：

```
002298:  Σ(卖出额) - Σ(买入额) - 费用 = -2,812,246.26
         持仓 280,007 股 × 7.76      = +2,172,854.32
         ─────────────────────────────────────────
         总盈亏                       =  -639,391.94   ← 与系统输出一致
688143:  Σ(卖出) - Σ(买入) - 费用    =   -30,859.31   ← 与系统输出一致
001225:  Σ(卖出) - Σ(买入) - 费用    =       -81.23   ← 与系统输出一致
```

### 已知的数据问题（非计算问题）

| 类型 | 股票 |
|---|---|
| 卖出量大于买入量（缺买入记录，负持仓） | 300498、301065、301215、605155、688023、688456、688779 |
| 成交价为 0 | 688343（1 笔，已跳过） |
| 港股 / 可转债（无 A 股行情） | 01810、127035 |

### 日历按「查看的月份」懒加载

原来请求范围写死 `subtract(3, 'month')`，导致只能看到最近 3 个月的圆点，翻到更早月份是一片空白。

现在由 `viewMonth` 驱动：

```ts
const range = useMemo(() => {
  const start = viewMonth.startOf('month').startOf('week').subtract(7, 'day')
  const end = viewMonth.endOf('month').endOf('week').add(7, 'day')
  return { start: fmt(start), end: fmt(end) }
}, [viewMonth])
```

- `DatePicker` 新增 `onPanelChange`，左右切月时通知父组件
- 左右各多取 7 天，覆盖日历网格里前后月份的补位日期
- 切月后自动选中该月**最后一个有数据的交易日**（用 ref 记住已处理月份，不会把用户在同月内点选的日期强行拉走）

实测：可翻到 2011 年起的任意月份，每月的圆点都能正常加载（每次请求 10~30ms）。
