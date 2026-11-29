import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// 后端地址：dev 由 vite proxy 转发 /api，prod 由 nginx 转发
const backendHost = process.env.BACKEND_HOST || '127.0.0.1'
const backendPort = process.env.BACKEND_PORT || '18890'
const backendTarget = `http://${backendHost}:${backendPort}`

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 18892,
    proxy: {
      // 必须与 nginx 的 proxy_pass http://trade_stat_api:8080/ 行为一致：
      // nginx 尾斜杠会剥掉 /api 前缀，vite 这里也必须 rewrite。
      // 漏掉 rewrite → dev 环境所有接口 404，prod 正常。
      '/api': {
        target: backendTarget,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
      '/health': backendTarget,
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        // 把重型图表库拆到独立 chunk，避免打进主包
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('echarts')) return 'echarts'
            if (id.includes('framer-motion')) return 'motion'
          }
        },
      },
    },
  },
})
