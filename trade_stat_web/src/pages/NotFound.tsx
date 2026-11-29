import { Link } from 'react-router-dom'
import { Home } from 'lucide-react'

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
      <div className="num text-4xl font-semibold text-muted">404</div>
      <div className="text-sm text-secondary">页面不存在</div>
      <Link
        to="/analysis/dashboard"
        className="inline-flex items-center gap-1.5 rounded-btn border border-border bg-elevated px-3 py-1.5 text-[13px] transition-colors hover:bg-border/40"
      >
        <Home size={13} />
        返回首页
      </Link>
    </div>
  )
}
