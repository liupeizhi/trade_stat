import { useState } from 'react'
import { Card } from '@/components/ui'
import { Button } from '@/components/ui'
import { Field, NumberInput } from '@/components/form'
import { toast } from '@/components/Toast'
import {
  DEFAULT_FEE_SETTINGS,
  loadFeeSettings,
  saveFeeSettings,
  type FeeSettings,
} from '@/lib/feeSettings'

/**
 * 系统设置 → 费率设置。
 *
 * 存 localStorage，买卖表单保存时实时读取，重新打开页面也会生效。
 */
export default function FeeSettingsPage() {
  const [form, setForm] = useState<FeeSettings>(() => loadFeeSettings())
  const [saved, setSaved] = useState<FeeSettings>(() => loadFeeSettings())

  const dirty =
    form.taxRate !== saved.taxRate ||
    form.commissionRate !== saved.commissionRate ||
    form.waiveMin !== saved.waiveMin

  const save = () => {
    if (!form.taxRate || form.taxRate < 0 || form.taxRate > 100) {
      toast('印花税费率需在 0 ~ 100‱ 之间', 'error')
      return
    }
    if (!form.commissionRate || form.commissionRate < 0 || form.commissionRate > 100) {
      toast('佣金费率需在 0 ~ 100‱ 之间', 'error')
      return
    }
    saveFeeSettings(form)
    setSaved(form)
    toast('费率已保存，买卖表单会立即使用', 'success')
  }

  const reset = () => {
    setForm({ ...DEFAULT_FEE_SETTINGS })
    saveFeeSettings({ ...DEFAULT_FEE_SETTINGS })
    setSaved({ ...DEFAULT_FEE_SETTINGS })
    toast('已恢复默认费率', 'success')
  }

  // 用 1 万元举例，帮助确认设置效果
  const sample = (side: 'buy' | 'sell') => {
    const amount = 10000
    const raw = amount * (form.commissionRate / 10000)
    const commission = form.waiveMin ? raw : Math.max(raw, 5)
    const tax = side === 'sell' ? amount * (form.taxRate / 10000) : 0
    return { commission, tax }
  }
  const buySample = sample('buy')
  const sellSample = sample('sell')

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">费率设置</h1>

      <Card className="p-5" title="交易费率">
        <div className="flex flex-col gap-5 p-4 pt-2">
          <div className="flex flex-wrap items-center gap-x-10 gap-y-4">
            <Field label="印花税率" hint="仅卖出收取">
              <NumberInput
                value={form.taxRate}
                onChange={(v) => setForm((f) => ({ ...f, taxRate: v ?? 0 }))}
                min={0}
                max={100}
                step={0.1}
                addonAfter="‱"
                className="w-[180px]"
              />
            </Field>

            <Field label="佣金费率">
              <NumberInput
                value={form.commissionRate}
                onChange={(v) => setForm((f) => ({ ...f, commissionRate: v ?? 0 }))}
                min={0}
                max={100}
                step={0.1}
                addonAfter="‱"
                className="w-[180px]"
              />
            </Field>

            <Field label="是否免五">
              <label className="flex h-8 cursor-pointer select-none items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={form.waiveMin}
                  onChange={(e) => setForm((f) => ({ ...f, waiveMin: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                免五（佣金按实际收取，不设 5 元下限）
              </label>
            </Field>
          </div>

          <div className="rounded-input border border-border bg-elevated/40 px-3 py-2.5 text-[12px] leading-relaxed text-muted">
            <div className="mb-1 text-[12.5px] text-secondary">按 1 万元成交额试算</div>
            <div className="num">
              买入：佣金 {buySample.commission.toFixed(2)} 元，印花税 {buySample.tax.toFixed(2)} 元
            </div>
            <div className="num">
              卖出：佣金 {sellSample.commission.toFixed(2)} 元，印花税 {sellSample.tax.toFixed(2)} 元
            </div>
            <div className="mt-1 text-[11.5px]">
              当前：印花税 {form.taxRate}‱、佣金 {form.commissionRate}‱、
              {form.waiveMin ? '免五（按实际佣金收）' : '不免五（最低 5 元）'}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="primary" onClick={save} disabled={!dirty}>
              保存
            </Button>
            <Button onClick={reset}>恢复默认</Button>
            {dirty && <span className="text-[11.5px] text-warning">有未保存的修改</span>}
          </div>
        </div>
      </Card>

      <Card className="p-4">
        <div className="text-[12.5px] leading-relaxed text-muted">
          说明：
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>费率单位是「‱」（万分之），例如印花税 5‱ = 万分之五。</li>
            <li>买入不收印花税，卖出按成交额 × 印花税率收取。</li>
            <li>佣金 = 成交额 × 佣金费率；勾选「不免五」时最低 5 元。</li>
            <li>
              设置保存在浏览器本地，买入/卖出表单在计算费用时会实时读取最新值。
              默认值：印花税 5‱、佣金 0.8‱、不免五。
            </li>
          </ul>
        </div>
      </Card>
    </div>
  )
}
