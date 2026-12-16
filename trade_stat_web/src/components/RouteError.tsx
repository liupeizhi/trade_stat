import { useEffect } from 'react'
import { useRouteError } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { Card } from '@/components/ui'

/** 动态 import 资源加载失败（发版后旧标签页请求旧 hash chunk 404） */
function isChunkLoadError(message: string): boolean {
  return /dynamically imported module|Importing a module script failed|Loading chunk .* failed/i.test(message)
}

/**
 * 路由级错误边界：替代 React Router 默认的 "Unexpected Application Error!"。
 * chunk 加载失败时自动刷新一次（与 main.tsx 的 vite:preloadError 兜底互补）。
 */
export function RouteError() {
  const error = useRouteError()
  const message = error instanceof Error ? error.message : String(error ?? '未知错误')
  const chunkError = isChunkLoadError(message)

  useEffect(() => {
    if (!chunkError) return
    const KEY = 'tf-preload-reload-at'
    try {
      const last = Number(sessionStorage.getItem(KEY) || '0')
      if (Date.now() - last > 10_000) {
        sessionStorage.setItem(KEY, String(Date.now()))
        window.location.reload()
      }
    } catch {
      // ignore
    }
  }, [chunkError])

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <Card className="w-full max-w-lg p-6 text-center">
        <div className="text-sm font-medium text-foreground">
          {chunkError ? '检测到页面版本已更新' : '页面加载出错了'}
        </div>
        <div className="mt-2 text-[12.5px] leading-relaxed text-muted">
          {chunkError
            ? '系统已发布新版本，正在刷新页面获取最新资源…如未自动刷新，请点击下方按钮。'
            : message}
        </div>
        <div className="mt-4 flex justify-center gap-2">
          <button
            onClick={() => window.location.reload()}
            className="inline-flex h-8 items-center gap-1.5 rounded-btn bg-accent px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-accent/90"
          >
            <RefreshCw size={13} />
            刷新页面
          </button>
          <a
            href="/"
            className="inline-flex h-8 items-center rounded-btn border border-border px-3 text-[12.5px] text-secondary transition-colors hover:bg-elevated hover:text-foreground"
          >
            返回首页
          </a>
        </div>
      </Card>
    </div>
  )
}
