/**
 * Vitest 全局 setup。
 *
 * Node 22+ 内置了实验性的 localStorage（需要 --localstorage-file 才可用），
 * 它会遮挡 jsdom 提供的实现，导致测试里 localStorage 为 undefined。
 * 这里补一个内存实现，保证主题定制等用到 localStorage 的代码可测。
 */

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
    removeItem(key: string) {
      store.delete(key)
    },
    clear() {
      store.clear()
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
  } as Storage
}

function ensureStorage(target: object) {
  try {
    const current = (target as { localStorage?: Storage }).localStorage
    if (current && typeof current.getItem === 'function') return
  } catch {
    // Node 的实验性实现访问可能抛错，忽略后直接覆盖
  }
  Object.defineProperty(target, 'localStorage', {
    value: createMemoryStorage(),
    writable: true,
    configurable: true,
  })
}

ensureStorage(globalThis)
if (typeof window !== 'undefined') {
  ensureStorage(window)
}
