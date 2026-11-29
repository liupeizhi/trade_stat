import { describe, expect, it } from 'vitest'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'

/**
 * 这两个模块的关键契约：
 * - queryKey 相同参数必须产出相同的 key（否则缓存失效）
 * - 排序字段必须被映射成数据库列名（否则后端 500）
 */

describe('QueryKey 工厂', () => {
  it('相同参数产出相同 key（缓存可命中）', () => {
    const q = { results: 50, page: 1, pageSize: 50, pageNo: 1 }
    expect(QK.tradeDetails(q)).toEqual(QK.tradeDetails({ ...q }))
  })

  it('不同参数产出不同 key（缓存隔离）', () => {
    const a = { results: 50, page: 1, pageSize: 50, pageNo: 1 }
    const b = { results: 50, page: 2, pageSize: 50, pageNo: 2 }
    expect(QK.tradeDetails(a)).not.toEqual(QK.tradeDetails(b))
  })

  it('kline key 包含代码与区间', () => {
    expect(QK.kline('002275', '2026-01-01', '2026-02-01')).toEqual([
      'kline',
      '002275',
      '2026-01-01',
      '2026-02-01',
    ])
  })
})

describe('api.tradeDetails 参数序列化', () => {
  it('camelCase 排序字段必须转成数据库列名', async () => {
    // 拦截 fetch，检查真实发出的 URL
    let captured = ''
    const orig = globalThis.fetch
    globalThis.fetch = (async (url: string) => {
      captured = String(url)
      return new Response(JSON.stringify({ code: 0, data: [], total: '0' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    try {
      await api.tradeDetails({
        results: 10,
        page: 1,
        pageSize: 10,
        pageNo: 1,
        field: 'tradeTime',
        order: 'desc',
      })
      expect(captured).toContain('field=trade_time')
      expect(captured).not.toContain('field=tradeTime')
    } finally {
      globalThis.fetch = orig
    }
  })

  it('空字符串参数不进 URL', async () => {
    let captured = ''
    const orig = globalThis.fetch
    globalThis.fetch = (async (url: string) => {
      captured = String(url)
      return new Response(JSON.stringify({ code: 0, data: [], total: '0' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    try {
      await api.tradeDetails({
        results: 10,
        page: 1,
        pageSize: 10,
        pageNo: 1,
        code: '',
        opt: '',
      })
      expect(captured).not.toContain('code=')
      expect(captured).not.toContain('opt=')
    } finally {
      globalThis.fetch = orig
    }
  })

  it('时间范围参数正确透传（含空格编码）', async () => {
    let captured = ''
    const orig = globalThis.fetch
    globalThis.fetch = (async (url: string) => {
      captured = String(url)
      return new Response(JSON.stringify({ code: 0, data: [], total: '0' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    try {
      await api.tradeDetails({
        results: 20,
        page: 1,
        pageSize: 20,
        pageNo: 1,
        startTime: '2026-11-01 00:00:00',
        endTime: '2026-11-30 23:59:59',
      })
      // URLSearchParams 会把空格编码成 + 或 %20
      expect(captured).toMatch(/startTime=2026-11-01(\+|%20)00(:|%3A)00(:|%3A)00/)
      expect(captured).toMatch(/endTime=2026-11-30(\+|%20)23(:|%3A)59(:|%3A)59/)
      expect(captured).toContain('pageSize=20')
    } finally {
      globalThis.fetch = orig
    }
  })

  it('后端 total 是字符串时归一化为数字', async () => {
    const orig = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 0, data: [], total: '4517' }), {
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    try {
      const res = await api.tradeDetails({ results: 10, page: 1, pageSize: 10, pageNo: 1 })
      expect(res.total).toBe(4517)
      expect(typeof res.total).toBe('number')
    } finally {
      globalThis.fetch = orig
    }
  })

  it('code !== 0 视为业务失败并抛错', async () => {
    const orig = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 5, message: '服务器内部错误!', data: null }), {
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    try {
      await expect(
        api.tradeDetails({ results: 10, page: 1, pageSize: 10, pageNo: 1, quiet: true } as never),
      ).rejects.toThrow('服务器内部错误!')
    } finally {
      globalThis.fetch = orig
    }
  })

  it('data 为 null 时分页接口返回空数组而非崩溃', async () => {
    const orig = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 0, data: null, total: null }), {
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    try {
      const res = await api.tradeDetails({ results: 10, page: 1, pageSize: 10, pageNo: 1 })
      expect(res.data).toEqual([])
      expect(res.total).toBe(0)
    } finally {
      globalThis.fetch = orig
    }
  })
})
