import { useEffect, useState } from 'react'

/**
 * 股票代码 → 名称 的映射。
 *
 * 后端 /stockInfo 返回全量股票表（约 23546 条），前端缓存成 codeMap 供各表格查名字。
 * 缓存放在 sessionStorage，避免每次路由切换都重新拉全量。
 *
 * ⚠️ 读取时必须做空值保护：sessionStorage 里的值可能因写入失败/被清空而缺失，
 *    JSON.parse(null) 返回 null，再取值会抛 TypeError 导致整页崩溃。
 */

const KEY = 'codeMap'
const MAX_AGE_MS = 12 * 60 * 60 * 1000 // 12 小时过期

interface StoredMap {
  ts: number
  map: Record<string, { code: string; name: string; spelling: string }>
}

let memoryCache: StoredMap | null = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function read(): Record<string, { code: string; name: string; spelling: string }> {
  if (memoryCache) return memoryCache.map
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as StoredMap
    if (!parsed || typeof parsed !== 'object' || !parsed.map) return {}
    if (Date.now() - parsed.ts > MAX_AGE_MS) return {}
    memoryCache = parsed
    return parsed.map
  } catch {
    return {}
  }
}

/** 写入缓存 */
export function setCodeMap(map: Record<string, { code: string; name: string; spelling: string }>) {
  const payload: StoredMap = { ts: Date.now(), map }
  memoryCache = payload
  try {
    sessionStorage.setItem(KEY, JSON.stringify(payload))
  } catch {
    // 配额超限时忽略，内存缓存仍然有效
  }
  emit()
}

/** 订阅映射变化 */
export function subscribeCodeMap(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Hook：返回 codeMap 并在写入后自动更新
 */
export function useCodeMap() {
  const [map, setMap] = useState(() => read())
  useEffect(() => subscribeCodeMap(() => setMap(read())), [])
  return map
}

/**
 * 取股票名称；查不到时降级显示代码，绝不返回 undefined 导致渲染空白。
 */
export function useStockName(code: string | null | undefined): string {
  const map = useCodeMap()
  if (!code) return '—'
  return map[code]?.name || code
}

/** 在已有 map 中查名称（非 Hook 版本） */
export function lookupName(
  map: Record<string, { name: string }>,
  code: string | null | undefined,
): string {
  if (!code) return '—'
  return map[code]?.name || code
}
