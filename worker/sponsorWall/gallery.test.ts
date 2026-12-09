// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { SponsorWallKV } from './config'
import { listGallery } from './gallery'
import { LATEST_KEY_PREFIX } from './paths'

function kvWith(entries: Record<string, string>): SponsorWallKV {
  const store = new Map(Object.entries(entries))
  return {
    get: async (key) => store.get(key) ?? null,
    put: async (key, value) => {
      store.set(key, value)
    },
    list: async ({ prefix = '', limit = 100, cursor } = {}) => {
      const all = [...store.keys()].filter((key) => key.startsWith(prefix)).sort()
      const start = Number(cursor ?? 0)
      const names = all.slice(start, start + limit)
      const next = start + names.length
      return {
        keys: names.map((name) => ({ name })),
        list_complete: next >= all.length,
        ...(next < all.length ? { cursor: String(next) } : {}),
      }
    },
  }
}

const validValue = (updatedAt: string) =>
  JSON.stringify({ url: 'https://pic.mxpy.cn/a.png', updatedAt, sponsors: 1 })

describe('listGallery', () => {
  it('没有 list 方法的绑定也返回空，不抛错', async () => {
    const kv: SponsorWallKV = {
      get: async () => null,
      put: async () => undefined,
    }
    expect(await listGallery(kv)).toEqual({ count: 0, walls: [] })
    expect(await listGallery(undefined)).toEqual({ count: 0, walls: [] })
  })

  it('list 抛错时降级成空列表', async () => {
    const kv: SponsorWallKV = {
      get: async () => null,
      put: async () => undefined,
      list: async () => {
        throw new Error('kv down')
      },
    }
    expect(await listGallery(kv)).toEqual({ count: 0, walls: [] })
  })

  it('只认自己的键前缀，坏值跳过', async () => {
    const kv = kvWith({
      [`${LATEST_KEY_PREFIX}alice`]: validValue('2026-12-09 10:00'),
      [`${LATEST_KEY_PREFIX}bad`]: 'nope',
      'wall:cooldown:publish:me': '123',
    })
    const result = await listGallery(kv)
    expect(result.count).toBe(1)
    expect(result.walls[0].username).toBe('alice')
  })

  it('单个键读取失败不会中断整页', async () => {
    const kv = kvWith({
      [`${LATEST_KEY_PREFIX}a`]: validValue('2026-12-09 10:00'),
      [`${LATEST_KEY_PREFIX}b`]: validValue('2026-12-08 10:00'),
    })
    kv.get = async (key) => {
      if (key.endsWith('b')) throw new Error('read failed')
      return JSON.stringify({ url: 'https://pic.mxpy.cn/a.png', updatedAt: '2026-12-09 10:00' })
    }
    const result = await listGallery(kv)
    expect(result.count).toBe(1)
    expect(result.walls[0].username).toBe('a')
  })
})
