import { useMemo } from 'react'
import { RotateCcw, Palette, Type, Droplet } from 'lucide-react'
import { Drawer } from '@/components/Drawer'
import { Button } from '@/components/ui'
import { useThemeCustom } from '@/lib/useThemeCustom'
import {
  setThemeCustom,
  resetThemeCustom,
  hexToHslTriplet,
  hslTripletToHex,
  FONT_SCALE_MIN,
  FONT_SCALE_MAX,
  DEFAULT_THEME_CUSTOM,
} from '@/lib/themeCustom'
import { useTheme } from '@/lib/theme'

export interface ThemeSettingsProps {
  open: boolean
  onClose: () => void
}

/** 从 CSS 变量读取内置默认色（用于「恢复默认」时的回显） */
function readCssVar(name: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v
}

const FONT_PRESETS = [
  { label: '小', scale: 0.9 },
  { label: '标准', scale: 1 },
  { label: '大', scale: 1.15 },
  { label: '特大', scale: 1.3 },
]

/**
 * 主题定制面板 —— 字号 / 文字颜色 / 强调色。
 *
 * 所有改动即时生效并写入 localStorage，下次访问自动恢复。
 */
export function ThemeSettings({ open, onClose }: ThemeSettingsProps) {
  const custom = useThemeCustom()
  // 依赖主题，切换明暗后默认色回显要跟着变
  const theme = useTheme()

  /** 内置默认色（十六进制），用于色板回显 */
  const defaults = useMemo(() => {
    void theme
    const textHsl = readCssVar('--fg-primary')
    const accentHsl = readCssVar('--accent')
    return {
      text: (textHsl && hslTripletToHex(textHsl)) || '#fafafa',
      accent: (accentHsl && hslTripletToHex(accentHsl)) || '#3b82f6',
    }
  }, [theme, open])

  const textColor = custom.textColor ?? defaults.text
  const accentColor = custom.accentColor ?? defaults.accent

  /** 当前字号对应的实际 px（基准 13px 为正文） */
  const basePx = (13 * custom.fontScale).toFixed(1)

  const previewStyle: React.CSSProperties = {
    fontSize: `${13 * custom.fontScale}px`,
    color: custom.textColor ?? undefined,
  }

  return (
    <Drawer open={open} title="主题定制" onClose={onClose} width={420}>
      <div className="flex flex-col gap-6">
        {/* ===== 字号 ===== */}
        <section>
          <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium">
            <Type size={14} className="text-muted" />
            文字字号
            <span className="num ml-auto text-[12px] font-normal text-muted">
              正文 {basePx}px
            </span>
          </div>

          <input
            type="range"
            min={FONT_SCALE_MIN}
            max={FONT_SCALE_MAX}
            step={0.05}
            value={custom.fontScale}
            onChange={(e) => setThemeCustom({ fontScale: Number(e.target.value) })}
            className="w-full accent-[hsl(var(--accent))]"
          />

          <div className="mt-2 flex gap-1.5">
            {FONT_PRESETS.map((p) => {
              const active = Math.abs(custom.fontScale - p.scale) < 0.001
              return (
                <button
                  key={p.label}
                  onClick={() => setThemeCustom({ fontScale: p.scale })}
                  className={
                    'flex-1 rounded-btn border px-2 py-1 text-[12px] transition-colors ' +
                    (active
                      ? 'border-accent bg-accent/10 text-accent'
                      : 'border-border text-secondary hover:bg-elevated')
                  }
                >
                  {p.label}
                </button>
              )
            })}
          </div>
        </section>

        {/* ===== 文字颜色 ===== */}
        <section>
          <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium">
            <Palette size={14} className="text-muted" />
            文字颜色
            {custom.textColor && (
              <button
                onClick={() => setThemeCustom({ textColor: null })}
                className="ml-auto text-[11.5px] font-normal text-accent hover:underline"
              >
                恢复默认
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <input
              type="color"
              value={textColor}
              onChange={(e) => setThemeCustom({ textColor: e.target.value })}
              className="h-8 w-12 cursor-pointer rounded-input border border-border bg-elevated p-0.5"
            />
            <input
              type="text"
              value={textColor}
              onChange={(e) => {
                const v = e.target.value.trim()
                if (/^#[0-9a-f]{6}$/i.test(v)) setThemeCustom({ textColor: v })
              }}
              className="num h-8 w-[110px] rounded-input border border-border bg-elevated px-2 text-[12.5px] outline-none focus:border-accent"
            />
            <span
              className="ml-auto rounded border border-border px-2 py-1 text-[12px]"
              style={{ color: textColor }}
            >
              示例文字 Aa 123
            </span>
          </div>
          {custom.textColor && !hexToHslTriplet(custom.textColor) && (
            <p className="mt-1 text-[11px] text-danger">颜色格式不正确，应为 #RRGGBB</p>
          )}
        </section>

        {/* ===== 强调色 ===== */}
        <section>
          <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium">
            <Droplet size={14} className="text-muted" />
            强调色
            {custom.accentColor && (
              <button
                onClick={() => setThemeCustom({ accentColor: null })}
                className="ml-auto text-[11.5px] font-normal text-accent hover:underline"
              >
                恢复默认
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <input
              type="color"
              value={accentColor}
              onChange={(e) => setThemeCustom({ accentColor: e.target.value })}
              className="h-8 w-12 cursor-pointer rounded-input border border-border bg-elevated p-0.5"
            />
            <input
              type="text"
              value={accentColor}
              onChange={(e) => {
                const v = e.target.value.trim()
                if (/^#[0-9a-f]{6}$/i.test(v)) setThemeCustom({ accentColor: v })
              }}
              className="num h-8 w-[110px] rounded-input border border-border bg-elevated px-2 text-[12.5px] outline-none focus:border-accent"
            />
            <span
              className="ml-auto rounded-btn px-2 py-1 text-[12px] text-white"
              style={{ background: accentColor }}
            >
              主按钮
            </span>
          </div>
        </section>

        {/* ===== 实时预览 ===== */}
        <section>
          <div className="mb-2 text-[13px] font-medium">预览</div>
          <div className="rounded-card border border-border bg-elevated/40 p-3.5">
            <div className="mb-1.5" style={previewStyle}>
              交易记录 · 当前持仓
            </div>
            <div className="num mb-2" style={{ ...previewStyle, opacity: 0.75 }}>
              ¥ 3,202,843.32 &nbsp; +8.98%
            </div>
            <div className="flex gap-2">
              <span
                className="rounded-btn px-2.5 py-1 text-[12px] text-white"
                style={{ background: accentColor }}
              >
                查询
              </span>
              <span
                className="rounded-btn border border-border px-2.5 py-1 text-[12px]"
                style={{ color: textColor }}
              >
                重置
              </span>
            </div>
          </div>
        </section>

        {/* ===== 重置全部 ===== */}
        <div className="flex items-center justify-between border-t border-border pt-4">
          <span className="text-[11.5px] text-muted">
            {custom.fontScale !== DEFAULT_THEME_CUSTOM.fontScale ||
            custom.textColor ||
            custom.accentColor
              ? '已启用自定义主题'
              : '当前为默认主题'}
          </span>
          <Button
            onClick={() => resetThemeCustom()}
            disabled={
              custom.fontScale === DEFAULT_THEME_CUSTOM.fontScale &&
              !custom.textColor &&
              !custom.accentColor
            }
          >
            <RotateCcw size={12} />
            恢复全部默认
          </Button>
        </div>
      </div>
    </Drawer>
  )
}
