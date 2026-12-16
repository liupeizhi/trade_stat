import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { router } from './router'
import { applyThemeCustom } from './lib/themeCustom'
// 字体自托管 (@fontsource)：替代 Google Fonts 外链，避免内网/离线部署白屏
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      refetchOnWindowFocus: false,
    },
  },
})

// 应用用户自定义主题（字号/文字颜色/强调色）
applyThemeCustom()

// 发版后仍停留在旧页面的标签页，按旧 hash 懒加载已删除的 chunk 会失败（404）：
// 监听 Vite 的预加载失败事件，自动整页刷新拉取新的 index.html（10 秒内只自动刷新一次，避免死循环）
const PRELOAD_RELOAD_KEY = 'tf-preload-reload-at'
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || '0')
    if (Date.now() - last < 10_000) {
      return
    }
    sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()))
    event.preventDefault()
    window.location.reload()
  } catch {
    // sessionStorage 不可用时忽略，交给路由错误页处理
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* 提前开启 v7 行为，消除 React Router future flag 警告 */}
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </QueryClientProvider>
  </StrictMode>,
)
