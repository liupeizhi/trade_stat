import { useEffect, useState } from 'react'
import { Bell, BellOff, BellRing } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/ui'
import { NumberInput } from '@/components/form'
import { toast } from '@/components/Toast'
import { cn } from '@/lib/cn'
import {
  defaultStopLoss,
  defaultTakeProfit,
  ensureNotificationPermission,
  MAX_ALERTS,
  notificationPermission,
  type AlertKind,
  type AlertRule,
} from '@/lib/alerts'

export interface AlertDialogProps {
  code: string
  name: string
  /** 当前成本价，用于生成止损/止盈默认值 */
  cost: number
  /** 现价，用于提示当前距离 */
  price: number
  /** 已有规则（没设过传 undefined） */
  rule?: AlertRule
  onSave: (rule: AlertRule) => void
  onDelete: () => void
  onClose: () => void
}

/**
 * 单只股票的提醒设置。
 *
 * 止损默认 成本 −5%，止盈默认 成本 +10%；当日涨跌幅阈值默认 5%。
 */
export function AlertDialog({ code, name, cost, price, rule, onSave, onDelete, onClose }: AlertDialogProps) {
  // 已保存的规则要原样回填（包括「没设」的 null），
  // 不能用 ?? 落回默认值——那样打开再保存会把本来关掉的条件重新打开
  const [stopLoss, setStopLoss] = useState<number | null>(
    rule ? rule.stopLoss : cost > 0 ? defaultStopLoss(cost) : null,
  )
  const [takeProfit, setTakeProfit] = useState<number | null>(
    rule ? rule.takeProfit : cost > 0 ? defaultTakeProfit(cost) : null,
  )
  const [changePct, setChangePct] = useState<number | null>(rule ? rule.changePct : 5)
  const [enabled, setEnabled] = useState<boolean>(rule?.enabled ?? true)
  const [permission, setPermission] = useState(notificationPermission())

  useEffect(() => {
    setPermission(notificationPermission())
  }, [])

  /** 当前这类条件本轮已通知几次（旧版布尔标记没有 count，按 0 处理） */
  const notified = (k: AlertKind): number => {
    const v = rule?.hit?.[k] as { count?: number } | boolean | undefined
    return v && typeof v === 'object' && typeof v.count === 'number' ? v.count : 0
  }
  const notifiedTag = (k: AlertKind) => {
    const c = notified(k)
    if (c <= 0) return ''
    return `｜本轮已通知 ${c}/${MAX_ALERTS}${c >= MAX_ALERTS ? '（已停止）' : ''}`
  }

  const pct = (v: number | null) => {
    if (!v || !cost) return null
    return ((v - cost) / cost) * 100
  }

  const save = async () => {
    if (!stopLoss && !takeProfit && !changePct) {
      toast('至少要设置一个提醒条件', 'error')
      return
    }
    // 在用户手势里申请通知权限
    if (enabled) {
      const ok = await ensureNotificationPermission()
      setPermission(notificationPermission())
      if (!ok) {
        toast('未获得通知权限，将只在页面内提示', 'error')
      }
    }
    onSave({
      stopLoss: stopLoss && stopLoss > 0 ? stopLoss : null,
      takeProfit: takeProfit && takeProfit > 0 ? takeProfit : null,
      changePct: changePct && changePct > 0 ? changePct : null,
      enabled,
      // 记下当前成本：以后补仓/减仓改成本时，止损止盈按这个基线等比同步
      baseCost: cost > 0 ? cost : undefined,
      hit: {},
    })
    toast('提醒已保存', 'success')
    onClose()
  }

  const permHint =
    permission === 'granted'
      ? { ok: true, text: '浏览器通知已开启' }
      : permission === 'denied'
        ? { ok: false, text: '浏览器通知被拒绝，可在地址栏站点设置里重新允许' }
        : permission === 'unsupported'
          ? { ok: false, text: '当前浏览器不支持通知，将使用页面内提示' }
          : { ok: false, text: '保存时会请求通知权限' }

  return (
    <Modal
      onClose={onClose}
      ariaLabel="设置提醒"
      overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      panelClassName="w-[560px] max-w-[94vw] rounded-dialog border border-border bg-surface p-0"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Bell size={15} className="text-accent" />
          设置提醒
          <span className="text-[12px] font-normal text-muted">
            {name} {code}
          </span>
        </div>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-foreground"
        >
          ✕
        </button>
      </div>

      <div className="space-y-4 p-4">
        <div className="rounded-input border border-border bg-elevated/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
          现价 <span className="num text-foreground">{price.toFixed(2)}</span>
          {cost > 0 && (
            <>
              ，成本 <span className="num text-foreground">{cost.toFixed(2)}</span>
            </>
          )}
          。达到条件时通过浏览器通知提醒（页面需保持打开）。
        </div>

        {/* 止损 */}
        <div className="flex items-center gap-3">
          <div className="w-[92px] shrink-0 text-[13px] text-secondary">止损价</div>
          <NumberInput
            value={stopLoss}
            onChange={setStopLoss}
            min={0.01}
            step={0.01}
            addonBefore="≤"
            addonAfter="¥"
            className="w-[200px]"
          />
          <span className="num text-[11.5px] text-muted">
            {stopLoss && cost > 0 ? `${pct(stopLoss)!.toFixed(1)}% vs 成本` : '默认 成本 −5%'}
            {notifiedTag('stopLoss')}
          </span>
        </div>

        {/* 止盈 */}
        <div className="flex items-center gap-3">
          <div className="w-[92px] shrink-0 text-[13px] text-secondary">止盈价</div>
          <NumberInput
            value={takeProfit}
            onChange={setTakeProfit}
            min={0.01}
            step={0.01}
            addonBefore="≥"
            addonAfter="¥"
            className="w-[200px]"
          />
          <span className="num text-[11.5px] text-muted">
            {takeProfit && cost > 0 ? `${pct(takeProfit)!.toFixed(1)}% vs 成本` : '默认 成本 +10%'}
            {notifiedTag('takeProfit')}
          </span>
        </div>

        {/* 当日涨跌幅 */}
        <div className="flex items-center gap-3">
          <div className="w-[92px] shrink-0 text-[13px] text-secondary">当日涨跌</div>
          <NumberInput
            value={changePct}
            onChange={setChangePct}
            min={0.1}
            max={100}
            step={0.5}
            addonBefore="±"
            addonAfter="%"
            className="w-[200px]"
          />
          <span className="num text-[11.5px] text-muted">
            涨或跌达到该幅度就提醒{notifiedTag('changePct')}
          </span>
        </div>

        <div className="text-[11px] leading-relaxed text-muted">
          价格一直停在阈值外侧时，本轮最多提醒 {MAX_ALERTS} 次（两次间隔 5 分钟），
          回到区间内后重新计数。补仓 / 减仓导致成本变化时，止损止盈会按同一比例自动同步。
        </div>

        {/* 通知权限 */}
        <div
          className={cn(
            'flex items-center gap-2 rounded-input border px-3 py-2 text-[11.5px]',
            permHint.ok
              ? 'border-accent/25 bg-accent/8 text-accent'
              : 'border-warning/25 bg-warning/8 text-warning',
          )}
        >
          {permHint.ok ? <BellRing size={13} /> : <BellOff size={13} />}
          {permHint.text}
        </div>

        {/* 启用 */}
        <label className="flex cursor-pointer select-none items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--accent)]"
          />
          启用提醒
        </label>
      </div>

      <div className="flex items-center gap-2 border-t border-border px-4 py-3">
        <Button variant="primary" onClick={save}>
          保存
        </Button>
        {rule && (
          <Button
            onClick={() => {
              onDelete()
              toast('提醒已删除', 'success')
              onClose()
            }}
            className="text-danger"
          >
            删除提醒
          </Button>
        )}
        <Button onClick={onClose}>取消</Button>
      </div>
    </Modal>
  )
}
