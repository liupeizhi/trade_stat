import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, KeyRound, Loader2, Sparkles, Wifi } from 'lucide-react'
import { api, type AiProviderSetting, type AiTestResult } from '@/lib/api'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'
import { cn } from '@/lib/cn'

interface Provider {
  id: string
  name: string
  baseUrl: string
  models: string[]
  note?: string
}

/** 常见 OpenAI 兼容厂商（模型可手填，选最新的即可） */
const PROVIDERS: Provider[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'glm',
    name: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4.6', 'glm-4.5', 'glm-4.5-air', 'glm-4-plus'],
  },
  {
    id: 'qwen',
    name: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen3-max', 'qwen-max', 'qwen-plus', 'qwen-turbo'],
  },
  {
    id: 'moonshot',
    name: 'Moonshot (Kimi)',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k2-0905-preview', 'moonshot-v1-128k', 'moonshot-v1-32k'],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  },
  {
    id: 'custom',
    name: '自定义',
    baseUrl: '',
    models: [],
    note: '任意 OpenAI 兼容接口，填 base url（一般以 /v1 结尾）和模型名',
  },
]

/**
 * 系统设置 → AI 设置。
 *
 * 多厂商分别保存 Key / base url / 模型，全局只能有一个「当前使用」。
 * Key 存在服务端数据库，列表只回显脱敏值；保存时留空表示保留原 Key。
 */
export default function AiSettings() {
  const qc = useQueryClient()
  const [provider, setProvider] = useState('deepseek')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [saving, setSaving] = useState(false)
  const [activating, setActivating] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AiTestResult | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['ai-settings'],
    queryFn: api.aiSettings,
    staleTime: 30_000,
  })

  const saved = useMemo(() => {
    const map = new Map<string, AiProviderSetting>()
    ;(data?.list ?? []).forEach((s) => map.set(s.provider, s))
    return map
  }, [data])

  const preset = PROVIDERS.find((p) => p.id === provider)!

  // 切换厂商时回填已保存值，没有就用预设默认
  useEffect(() => {
    const s = saved.get(provider)
    setBaseUrl(s?.baseUrl || preset.baseUrl)
    setModel(s?.model || preset.models[0] || '')
    setApiKey('')
    setTestResult(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, data])

  const current = saved.get(provider)
  const active = data?.active

  const save = async (thenActivate = false) => {
    if (!baseUrl.trim()) {
      toast('请填写 Base URL', 'error')
      return
    }
    if (!model.trim()) {
      toast('请填写或选择模型', 'error')
      return
    }
    setSaving(true)
    try {
      await api.saveAiSetting({ provider, baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: model.trim() })
      if (thenActivate) {
        await api.setActiveAi(provider)
      }
      qc.invalidateQueries({ queryKey: ['ai-settings'] })
      setApiKey('')
      toast(thenActivate ? '已保存并设为当前使用' : '已保存', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const activate = async () => {
    setActivating(true)
    try {
      await api.setActiveAi(provider)
      qc.invalidateQueries({ queryKey: ['ai-settings'] })
      toast('已设为当前使用', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '设置失败', 'error')
    } finally {
      setActivating(false)
    }
  }

  const testConnection = async () => {
    if (!baseUrl.trim()) {
      toast('请填写 Base URL', 'error')
      return
    }
    if (!model.trim()) {
      toast('请填写或选择模型', 'error')
      return
    }
    if (!current?.hasKey && !apiKey.trim()) {
      toast('请填写 API Key', 'error')
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const r = await api.testAiSetting({
        provider,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim(),
      })
      setTestResult(r)
      if (r.ok) {
        toast(`连接成功（${r.latencyMs ?? 0}ms）`, 'success')
      } else {
        toast(r.message || '连接失败', 'error')
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : '测试失败'
      setTestResult({ ok: false, message: msg })
      // request() 已弹出错误 toast，这里不重复弹
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">AI 设置</h1>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
          <span className="inline-flex items-center gap-1.5 text-muted">
            <Sparkles size={13} className="text-accent" />
            当前使用：
          </span>
          {isLoading ? (
            <span className="text-muted">加载中…</span>
          ) : active ? (
            <span className="num text-foreground">
              {PROVIDERS.find((p) => p.id === active.provider)?.name ?? active.provider}
              <span className="ml-2 text-muted">{active.model}</span>
              {!active.hasKey && <span className="ml-2 text-warning">未配置 Key</span>}
            </span>
          ) : null}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[220px_minmax(0,1fr)]">
        {/* 厂商列表 */}
        <Card className="p-2">
          {PROVIDERS.map((p) => {
            const s = saved.get(p.id)
            return (
              <button
                key={p.id}
                onClick={() => setProvider(p.id)}
                className={cn(
                  'mb-1 flex w-full items-center gap-2 rounded-input border px-2.5 py-2 text-left text-[12.5px] transition-colors',
                  provider === p.id
                    ? 'border-accent/40 bg-accent/10 text-accent'
                    : 'border-transparent text-secondary hover:bg-elevated hover:text-foreground',
                )}
              >
                <KeyRound size={13} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {s?.hasKey && <Check size={12} className="shrink-0 text-bull" />}
              </button>
            )
          })}
        </Card>

        {/* 表单 */}
        <Card className="p-5">
          <div className="mb-4 text-sm font-medium">
            {preset.name}
            {preset.note && <div className="mt-1 text-[11.5px] font-normal text-muted">{preset.note}</div>}
          </div>

          <div className="flex flex-col gap-4">
            <label className="block">
              <div className="mb-1 text-[12px] text-secondary">Base URL</div>
              <input
                value={baseUrl}
                onChange={(e) => { setBaseUrl(e.target.value); setTestResult(null) }}
                placeholder="https://api.deepseek.com/v1"
                className="num h-8 w-full rounded-input border border-border bg-elevated px-2.5 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-muted focus:border-accent"
              />
            </label>

            <label className="block">
              <div className="mb-1 flex items-center gap-2 text-[12px] text-secondary">
                API Key
                {current?.hasKey && (
                  <span className="text-[11px] text-muted">
                    已配置：<span className="num">{current.apiKeyMasked}</span>（留空表示不修改）
                  </span>
                )}
              </div>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => { setApiKey(e.target.value); setTestResult(null) }}
                autoComplete="off"
                placeholder={current?.hasKey ? '留空则保留原 Key' : 'sk-...'}
                className="num h-8 w-full rounded-input border border-border bg-elevated px-2.5 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-muted focus:border-accent"
              />
            </label>

            <label className="block">
              <div className="mb-1 text-[12px] text-secondary">模型</div>
              <input
                value={model}
                onChange={(e) => { setModel(e.target.value); setTestResult(null) }}
                list={`models-${provider}`}
                placeholder="输入或选择模型"
                className="num h-8 w-full rounded-input border border-border bg-elevated px-2.5 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-muted focus:border-accent"
              />
              <datalist id={`models-${provider}`}>
                {preset.models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              {preset.models.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {preset.models.map((m) => (
                    <button
                      key={m}
                      onClick={() => { setModel(m); setTestResult(null) }}
                      className={cn(
                        'num rounded-btn border px-1.5 py-0.5 text-[11px] transition-colors',
                        model === m
                          ? 'border-accent/40 bg-accent/10 text-accent'
                          : 'border-border text-muted hover:text-secondary',
                      )}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                onClick={testConnection}
                disabled={testing || (!current?.hasKey && !apiKey.trim())}
                title={!current?.hasKey && !apiKey.trim() ? '先填写 API Key' : '用当前表单配置发起一次最小请求'}
                className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                {testing ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
                {testing ? '测试中…' : '测试连接'}
              </button>
              <button
                onClick={() => save(false)}
                disabled={saving}
                className="inline-flex h-8 items-center gap-1.5 rounded-btn bg-accent px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-accent/90 disabled:opacity-50"
              >
                {saving && <Loader2 size={13} className="animate-spin" />}
                保存配置
              </button>
              <button
                onClick={() => save(true)}
                disabled={saving || (!current?.hasKey && !apiKey.trim())}
                className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-accent/40 bg-accent/15 px-3 text-[12.5px] font-medium text-accent transition-colors hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
              >
                保存并设为当前使用
              </button>
              {current && (
                <button
                  onClick={activate}
                  disabled={activating || current.active || !current.hasKey}
                  className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {current.active ? '当前使用中' : '设为当前使用'}
                </button>
              )}
            </div>

            {testResult && (
              <div
                className={cn(
                  'rounded-input border px-3 py-2 text-[12px] leading-relaxed',
                  testResult.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                    : 'border-danger/40 bg-danger/10 text-danger',
                )}
              >
                <div className="font-medium">
                  {testResult.ok ? '连接成功' : '连接失败'}
                  {testResult.latencyMs != null && (
                    <span className="num ml-2 font-normal opacity-80">{testResult.latencyMs}ms</span>
                  )}
                  {!testResult.ok && testResult.status != null && (
                    <span className="num ml-2 font-normal opacity-80">HTTP {testResult.status}</span>
                  )}
                  {testResult.model && (
                    <span className="ml-2 font-normal opacity-80">{testResult.model}</span>
                  )}
                </div>
                <div className="mt-0.5 break-all">{testResult.message}</div>
                {testResult.ok && testResult.reply && (
                  <div className="mt-0.5 opacity-80">模型回复：{testResult.reply}</div>
                )}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <div className="text-[12px] leading-relaxed text-muted">
          说明：
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>Key 保存在服务端数据库（`ai_setting` 表），页面只回显脱敏值；留空保存不会覆盖原 Key。</li>
            <li>「当前使用」全局唯一，AI 个股分析会用它；未配置时回退到环境变量 `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL`。</li>
            <li>模型名可以手动输入，厂商上新后直接填最新模型即可（输入框带常用模型提示）。</li>
            <li>接口需兼容 OpenAI 的 `/chat/completions` 流式协议。</li>
          </ul>
        </div>
      </Card>
    </div>
  )
}
