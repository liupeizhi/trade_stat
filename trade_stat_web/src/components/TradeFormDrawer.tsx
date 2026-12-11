import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { toast } from '@/components/Toast'
import { Drawer } from '@/components/Drawer'
import { Button } from '@/components/ui'
import { Field, NumberInput, DateTimeInput } from '@/components/form'
import { StockSearch } from '@/components/StockSearch'

export type TradeSide = 'buy' | 'sell'

export interface TradeFormDrawerProps {
  open: boolean
  side: TradeSide
  /** 预填值（点行内「买入/卖出」时带入） */
  initial?: {
    code?: string
    vol?: number
    price?: number
  } | null
  onClose: () => void
  /** 提交成功并完成持仓计算后回调（用于刷新列表） */
  onSuccess?: () => void
}

/**
 * 表单状态：数字字段允许 null。
 *
 * 之前 onChange 写的是 `v ?? 0`，用户把输入清空后 value 变成 0，
 * 输入框又把 0 显示回来 —— 看起来就是「删不掉，自动变 0」。
 */
type FormState = {
  code: string
  tradeTime: string
  vol: number | null
  price: number | null
  commission: number | null
  tax: number | null
  opt: boolean
}

const EMPTY: Omit<FormState, 'opt'> = {
  code: '',
  tradeTime: '',
  vol: 10,
  price: 0,
  commission: 0,
  tax: 0,
}

/** 默认手续费率：成交额 × 万分之 0.8 */
const COMMISSION_RATE = 0.8 / 10000
/** 手续费最低收取 5 元（成交额 5 万以内都按 5 元算） */
const COMMISSION_MIN = 5
/** 默认税率（仅卖出，印花税）：成交额 × 万分之五；买入为 0 */
const SELL_TAX_RATE = 5 / 10000

const round2 = (v: number) => Math.round(v * 100) / 100

/**
 * 按「数量 × 价格」重算默认手续费 / 税费。
 *
 * 买入：手续费 = max(成交额 × 万分之 0.8, 5)，税费 = 0
 * 卖出：手续费 = max(成交额 × 万分之 0.8, 5)，税费 = 成交额 × 万分之五（印花税，只有卖出才收）
 *
 * 最低 5 元用 max 而不是「成交额 < 5 万就写死 5 元」：
 * 5 万的费率金额只有 4 元，写死会在 5 万处从 5 元跳到 4 元。
 *
 * 数量或价格变化时调用；用户单独改过某一项后，下次改价仍会被重算覆盖（按需求「联动」）。
 */
function withDefaultFees(f: FormState): FormState {
  const amount = (f.vol ?? 0) * (f.price ?? 0)
  return {
    ...f,
    commission: amount > 0 ? Math.max(round2(amount * COMMISSION_RATE), COMMISSION_MIN) : 0,
    tax: f.opt ? 0 : round2(amount * SELL_TAX_RATE),
  }
}

/**
 * 买入 / 卖出表单抽屉。
 *
 * 与旧版行为一致：
 * 1. 校验：股票、时间必填；数量 > 0；价格 > 0
 * 2. POST /trade_details
 * 3. 成功后自动调 GET /position/compute?start=今天 重算持仓
 * 4. 关闭抽屉并刷新列表
 *
 * 注意：旧版调完 compute 后只 reload 表格；这里额外 invalidate 相关查询，
 * 保证总市值/总盈亏等派生数据也同步更新。
 */
export function TradeFormDrawer({ open, side, initial, onClose, onSuccess }: TradeFormDrawerProps) {
  const qc = useQueryClient()

  const [form, setForm] = useState<FormState>({ ...EMPTY, opt: side === 'buy' })
  /** 正在拉取最新价 */
  const [priceLoading, setPriceLoading] = useState(false)

  // 卖出时只看当前持仓（vol > 0）；买入保持全市场搜索
  const { data: positions } = useQuery({
    queryKey: QK.currentPositions,
    queryFn: api.currentPositions,
    enabled: open,
    staleTime: 30_000,
  })
  const holdings = (positions ?? []).filter((p) => (p.vol ?? 0) > 0)
  const sellableCodes = holdings.map((p) => p.code)
  const holdingVol = holdings.find((p) => p.code === form.code)?.vol ?? 0

  // 打开时重置/预填表单
  useEffect(() => {
    if (!open) return
    setForm(
      withDefaultFees({
        ...EMPTY,
        opt: side === 'buy',
        code: initial?.code ?? '',
        // 时间统一默认当前时间（无论从工具栏还是行内按钮打开）
        tradeTime: dayjs().format('YYYY-MM-DD HH:mm:ss'),
        vol: initial ? (side === 'sell' ? (initial.vol ?? 10) : 10) : 10,
        price: initial?.price ?? 0,
      }),
    )
  }, [open, side, initial])

  const submit = useMutation({
    mutationFn: async () => {
      // ===== 校验（与旧版一致）=====
      if (!form.code) throw new Error('请选择一只股票')
      if (!form.tradeTime) throw new Error('请选择交易时间')
      if (!form.vol || form.vol <= 0) throw new Error('交易数量不能小于1')
      if (!form.price || form.price <= 0) throw new Error('交易价格不合法')

      await api.createTrade({
        code: form.code,
        tradeTime: form.tradeTime,
        vol: form.vol,
        price: form.price,
        commission: form.commission ?? 0,
        tax: form.tax ?? 0,
        opt: side === 'buy',
      })

      // 保存成功后立即重算持仓。
      //
      // 起点必须用「这笔交易的日期」而不是今天：旧版固定传今天，
      // 补录历史交易时 /position/compute 只从今天往后重算，那笔交易
      // 既不会被读入（getTradesAfterDay(today)），也不会重写历史行，
      // 结果就是「保存成功但持仓没变」，必须手动跑一次全量才生效。
      const startDay = dayjs(form.tradeTime).format('YYYY-MM-DD')
      try {
        await api.computePosition(startDay)
      } catch {
        // 计算失败不阻断保存结果（旧版同样只 console.log）
      }
    },
    onSuccess: () => {
      toast(side === 'buy' ? '保存成功' : '卖出成功', 'success')
      // 刷新持仓列表与仪表盘派生数据
      qc.invalidateQueries({ queryKey: QK.currentPositions })
      qc.invalidateQueries({ queryKey: QK.dashboard })
      qc.invalidateQueries({ queryKey: ['trade-details'] })
      onSuccess?.()
      onClose()
    },
    onError: (e: Error) => toast(e.message, 'error'),
  })

  const title = side === 'buy' ? '买入股票' : '卖出股票'

  return (
    <Drawer
      open={open}
      title={title}
      onClose={onClose}
      width={720}
      footer={
        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            disabled={submit.isPending}
            onClick={() => submit.mutate()}
          >
            {submit.isPending ? '提交中…' : title.replace('股票', '')}
          </Button>
          <Button onClick={onClose} disabled={submit.isPending}>
            取消
          </Button>
        </div>
      }
    >
      {/* 股票选择（服务端分层搜索：代码前缀 > 拼音 > 名称前缀 > 包含） */}
      <Field label="股票名称" required>
        <StockSearch
          value={form.code}
          onChange={(code) => {
            setForm((f) => ({ ...f, code }))
            if (!code) return
            // 选中股票后拉一次最新价并回填（价格一变，手续费/税费自动跟着重算）
            setPriceLoading(true)
            api
              .realtimePrice(code)
              .then((price) => {
                if (!price || price <= 0) return
                setForm((f) =>
                  // 期间又换了股票就别覆盖
                  f.code === code
                    ? withDefaultFees({ ...f, price: Math.round(price * 100) / 100 })
                    : f,
                )
              })
              .catch(() => {
                /* 取不到就保留原价，用户可手填 */
              })
              .finally(() => setPriceLoading(false))
          }}
          types="GP-A,GP-A-KCB,GP-B,ETF"
          allowedCodes={side === 'sell' ? sellableCodes : undefined}
          placeholder={side === 'sell' ? '选择当前持仓的股票' : '输入代码、名称或拼音首字母'}
        />
      </Field>

      {/* 交易时间 */}
      <Field label={side === 'buy' ? '买入时间' : '卖出时间'} required>
        <DateTimeInput
          value={form.tradeTime}
          onChange={(v) => setForm((f) => ({ ...f, tradeTime: v }))}
          className="w-[260px]"
        />
      </Field>

      {/* 数量 */}
      <Field label="数量" required>
        <NumberInput
          value={form.vol}
          onChange={(v) => setForm((f) => withDefaultFees({ ...f, vol: v }))}
          allowDecimal={false}
          min={1}
          max={1_000_000_000}
          step={1}
          addonBefore="+"
          addonAfter="股"
          className="w-[220px]"
        />
        {side === 'sell' && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] text-muted">
              {holdingVol > 0 ? `当前持仓 ${holdingVol} 股` : '请先选择持仓股票'}
            </span>
            {[2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                disabled={holdingVol <= 0}
                onClick={() => {
                  // 按比例向下取整到 100 股整数手；不足 100 股时按实际股数
                  const raw = Math.floor((holdingVol * 1) / n)
                  const vol = raw >= 100 ? Math.floor(raw / 100) * 100 : raw
                  if (vol <= 0) return
                  setForm((f) => withDefaultFees({ ...f, vol }))
                }}
                className="rounded-btn border border-border px-1.5 py-0.5 text-[11.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                1/{n}
              </button>
            ))}
          </div>
        )}
      </Field>

      {/* 价格 */}
      <Field label="价格" required hint={priceLoading ? '正在获取该股最新价…' : undefined}>
        <NumberInput
          value={form.price}
          onChange={(v) => setForm((f) => withDefaultFees({ ...f, price: v }))}
          min={0.01}
          max={1_000_000_000}
          step={0.01}
          addonBefore="+"
          addonAfter="¥"
          className="w-[220px]"
        />
      </Field>

      {/* 手续费 */}
      <Field label="手续费">
        <NumberInput
          value={form.commission}
          onChange={(v) => setForm((f) => ({ ...f, commission: v }))}
          min={0}
          step={0.01}
          addonBefore="+"
          addonAfter="¥"
          className="w-[220px]"
        />
      </Field>

      {/* 税费 */}
      <Field label="税费">
        <NumberInput
          value={form.tax}
          onChange={(v) => setForm((f) => ({ ...f, tax: v }))}
          min={0}
          step={0.01}
          addonBefore="+"
          addonAfter="¥"
          className="w-[220px]"
        />
      </Field>

      {/* 提交后会自动重算持仓，给用户一个提示 */}
      <div className="mt-2 rounded-input border border-border bg-elevated/50 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
        提交后会自动从这笔交易的日期起重算持仓（调用{' '}
        <span className="num">/position/compute?start=</span>），可能需要几秒钟。
        补录历史交易同样生效。
      </div>
    </Drawer>
  )
}
