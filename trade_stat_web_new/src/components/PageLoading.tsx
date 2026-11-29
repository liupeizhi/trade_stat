import { Loader2 } from 'lucide-react'

export function PageLoading() {
  return (
    <div className="flex h-64 items-center justify-center">
      <div className="flex flex-col items-center gap-3 text-muted">
        <Loader2 size={22} className="animate-spin" />
        <span className="text-sm">加载中…</span>
      </div>
    </div>
  )
}
