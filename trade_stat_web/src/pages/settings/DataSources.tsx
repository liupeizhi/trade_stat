import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Database, Loader2, RefreshCw, XCircle } from 'lucide-react'
import { api, type DataSourceInfo, type DataSourceTestResult } from '@/lib/api'
import { cn } from '@/lib/cn'
import { toast } from '@/components/Toast'
import { Card } from '@/components/ui'

function maskHint(ds: DataSourceInfo): string {
  if (ds.apiKeyMasked) return `已配置：${ds.apiKeyMasked}（留空不修改）`
  return ds.keyRequired ? '未配置 Key' : '无需 Key'
}

/** 系统设置 → 数据源管理：开关 / Key / 连通性测试 */
export default function DataSources() {
  const qc = useQueryClient()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [testing, setTesting] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, DataSourceTestResult>>({})
  const [testAllRunning, setTestAllRunning] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['data-sources'],
    queryFn: api.dataSources,
    staleTime: 30_000,
  })
  const list = data ?? []

  const save = async (ds: DataSourceInfo, patch: { enabled?: boolean; apiKey?: string }) => {
    setSaving(ds.key)
    try {
      await api.saveDataSource(ds.key, patch)
      qc.invalidateQueries({ queryKey: ['data-sources'] })
      if (patch.apiKey !== undefined) setDrafts((d) => ({ ...d, [ds.key]: '' }))
      toast('已保存', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存失败', 'error')
    } finally {
      setSaving(null)
    }
  }

  const test = async (ds: DataSourceInfo) => {
    setTesting(ds.key)
    try {
      const r = await api.testDataSource(ds.key)
      setResults((m) => ({ ...m, [ds.key]: r }))
    } catch (e) {
      setResults((m) => ({
        ...m,
        [ds.key]: { key: ds.key, ok: false, message: e instanceof Error ? e.message : '测试失败', latencyMs: 0 },
      }))
    } finally {
      setTesting(null)
    }
  }

  const testAll = async () => {
    setTestAllRunning(true)
    try {
      const all = await Promise.all(
        list.map(async (ds) => {
          try {
            return await api.testDataSource(ds.key)
          } catch (e) {
            return {
              key: ds.key,
              ok: false,
              message: e instanceof Error ? e.message : '测试失败',
              latencyMs: 0,
            } as DataSourceTestResult
          }
        }),
      )
      const m: Record<string, DataSourceTestResult> = {}
      all.forEach((r) => (m[r.key] = r))
      setResults(m)
    } finally {
      setTestAllRunning(false)
    }
  }

  const renderRow = (ds: DataSourceInfo) => {
    const result = results[ds.key]
    return (
      <div key={ds.key} className="flex flex-wrap items-start gap-x-4 gap-y-3 border-t border-border/50 px-3 py-3 first:border-t-0">
        <div className="min-w-[240px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-medium text-foreground">{ds.name}</span>
            <span
              className={cn(
                'rounded-btn border px-1.5 py-0.5 text-[10px]',
                ds.keyRequired
                  ? 'border-warning/40 bg-warning/10 text-warning'
                  : 'border-accent/30 bg-accent/10 text-accent',
              )}
            >
              {ds.category}
            </span>
            <span className={cn('text-[10.5px]', ds.enabled ? 'text-[#12B76A]' : 'text-muted')}>
              {ds.enabled ? '已启用' : '已关闭'}
            </span>
          </div>
          <div className="mt-1 text-[11.5px] text-muted">{ds.description}</div>
          <div className="mt-0.5 text-[10.5px] text-muted">{ds.capabilities}</div>
        </div>

        {ds.keyRequired && (
          <div className="w-[300px] shrink-0">
            <div className="mb-1 text-[10.5px] text-muted">{maskHint(ds)}</div>
            <div className="flex items-center gap-1.5">
              <input
                type="password"
                value={drafts[ds.key] ?? ''}
                onChange={(e) => setDrafts((d) => ({ ...d, [ds.key]: e.target.value }))}
                placeholder={ds.hasKey ? '留空则保留原 Key' : '输入 API Key'}
                className="num h-7 min-w-0 flex-1 rounded-btn border border-border bg-elevated px-2 text-[11.5px] text-foreground outline-none placeholder:text-muted focus:border-accent"
              />
              <button
                onClick={() => save(ds, { apiKey: drafts[ds.key] ?? '' })}
                disabled={saving === ds.key || !(drafts[ds.key] ?? '').trim()}
                className="h-7 shrink-0 rounded-btn bg-accent px-2 text-[11px] font-medium text-white transition-colors hover:bg-accent/90 disabled:opacity-40"
              >
                保存
              </button>
            </div>
          </div>
        )}

        <div className="w-[190px] shrink-0">
          <div className="flex items-center gap-2">
            <button
              onClick={() => save(ds, { enabled: !ds.enabled })}
              disabled={saving === ds.key}
              className={cn(
                'relative h-5 w-9 rounded-full transition-colors',
                ds.enabled ? 'bg-accent' : 'bg-elevated border border-border',
              )}
              title={ds.enabled ? '点击关闭' : '点击启用'}
            >
              <span
                className={cn(
                  'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all',
                  ds.enabled ? 'left-[18px]' : 'left-0.5',
                )}
              />
            </button>
            <button
              onClick={() => test(ds)}
              disabled={testing === ds.key}
              className="inline-flex h-7 items-center gap-1 rounded-btn border border-border px-2 text-[11.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50"
            >
              {testing === ds.key ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
              测试
            </button>
          </div>
          {result && (
            <div
              className={cn(
                'mt-1 flex items-center gap-1 text-[10.5px]',
                result.ok ? 'text-[#12B76A]' : 'text-danger',
              )}
              title={result.message}
            >
              {result.ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
              <span className="truncate">
                {result.ok ? '可用' : '不可用'} · {result.latencyMs} ms
                {!result.ok && result.message ? ` · ${result.message}` : ''}
              </span>
            </div>
          )}
        </div>
      </div>
    )
  }

  const free = list.filter((d) => !d.keyRequired)
  const paid = list.filter((d) => d.keyRequired)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Database size={18} className="text-accent" /> 数据源管理
          </h1>
          <div className="mt-0.5 text-[12px] text-muted">
            统一管理免费行情源与需 Key 的官方数据源；关闭后对应的降级链会跳过该源
          </div>
        </div>
        <button
          onClick={testAll}
          disabled={testAllRunning || list.length === 0}
          className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-accent/40 bg-accent/10 px-3 text-[12.5px] text-accent transition-colors hover:bg-accent/20 disabled:opacity-50"
        >
          {testAllRunning ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          全部测试
        </button>
      </div>

      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Database size={14} className="text-accent" />
          <span className="text-[12.5px] font-medium">行情与基础数据（免费）</span>
          <span className="num ml-auto text-[11px] text-muted">{free.length} 个</span>
        </div>
        {isLoading ? (
          <div className="flex h-32 items-center justify-center text-[12px] text-muted">加载中…</div>
        ) : (
          free.map(renderRow)
        )}
      </Card>

      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Database size={14} className="text-warning" />
          <span className="text-[12.5px] font-medium">官方数据服务（需 Key）</span>
          <span className="num ml-auto text-[11px] text-muted">{paid.length} 个</span>
        </div>
        {paid.map(renderRow)}
        <div className="border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted">
          AI 模型的 Key 请到「AI 设置」里配置；这里只管理行情/资料数据源。
        </div>
      </Card>
    </div>
  )
}
