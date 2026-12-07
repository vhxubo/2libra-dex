// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ORIGIN = 'https://2libra-dex.vhxubo.com'

interface FetchEventLike {
  request: Request
  respondWith: (response: Promise<Response>) => void
}

interface Harness {
  put: ReturnType<typeof vi.fn>
  fetch: ReturnType<typeof vi.fn>
  dispatchFetch: (url: string, init?: RequestInit) => Promise<Response | undefined>
  dispatch: (type: string) => Promise<void>
  deletedCaches: string[]
  cached: (url: string) => Promise<Response | undefined>
}

/** 在最小 Service Worker 全局环境中执行 public/sw.js，返回可驱动的句柄。 */
function createHarness(): Harness {
  const listeners = new Map<string, ((event: unknown) => void)[]>()
  const store = new Map<string, Response>()
  const deletedCaches: string[] = []
  const fetchStub = vi.fn(async (request?: Request) => {
    void request
    return new Response('<svg/>', { status: 200 })
  })

  const keyOf = (input: Request | string) => {
    const raw = typeof input === 'string' ? input : input.url
    return new URL(raw, ORIGIN).href
  }

  const cache = {
    async match(input: Request | string): Promise<Response | undefined> {
      return store.get(keyOf(input))
    },
    put: vi.fn(async (input: Request | string, response: Response) => {
      store.set(keyOf(input), response)
    }),
    add: vi.fn(async (url: string) => {
      const key = keyOf(url)
      if (store.has(key)) return
      const response = await fetchStub(new Request(key))
      if (!response.ok) throw new Error(`precache failed: ${key}`)
      store.set(key, response)
    }),
  }

  const cachesStub = {
    async open() {
      return cache
    },
    async keys() {
      return [
        'badge-icons-v0',
        'badge-icons-v1',
        '2libra-shell-v0',
        '2libra-shell-v1',
        'other-app-cache',
      ]
    },
    async delete(name: string) {
      deletedCaches.push(name)
      return true
    },
  }

  const self = {
    location: { origin: ORIGIN },
    addEventListener(type: string, handler: (event: unknown) => void) {
      const bucket = listeners.get(type) ?? []
      bucket.push(handler)
      listeners.set(type, bucket)
    },
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  }

  const context = vm.createContext({
    self,
    caches: cachesStub,
    fetch: fetchStub,
    URL,
    Response,
    Request,
    Headers,
    console,
  })
  const source = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8')
  vm.runInContext(source, context)

  const run = async (type: string, extra: Record<string, unknown> = {}): Promise<void> => {
    const pending: Promise<unknown>[] = []
    for (const handler of listeners.get(type) ?? []) {
      handler({
        waitUntil: (p: Promise<unknown>) => {
          pending.push(p)
        },
        ...extra,
      })
    }
    await Promise.all(pending)
  }

  return {
    put: cache.put,
    fetch: fetchStub,
    deletedCaches,
    cached: async (url: string) => cache.match(url),
    dispatch: (type: string) => run(type),
    async dispatchFetch(url: string, init: RequestInit = {}) {
      let responded: Promise<Response> | undefined
      const event: FetchEventLike = {
        request: new Request(url, init),
        respondWith: (response) => {
          responded = response
        },
      }
      await run('fetch', { request: event.request, respondWith: event.respondWith })
      return responded === undefined ? undefined : await responded
    },
  }
}

const htmlRequest = { headers: { accept: 'text/html' } }

describe('PWA Service Worker', () => {
  let harness: Harness

  beforeEach(() => {
    harness = createHarness()
  })

  it('安装时预缓存外壳资源，单个失败不阻断', async () => {
    await harness.dispatch('install')

    expect(await harness.cached('/manifest.webmanifest')).toBeDefined()
    expect(await harness.cached('/icons/icon-192.png')).toBeDefined()
    expect(await harness.cached('/index.html')).toBeDefined()
  })

  it('首次请求 R2 图标时回源并写入缓存', async () => {
    const url = 'https://r2.2libra.com/badge/svg/followers.svg'
    const response = await harness.dispatchFetch(url)

    expect(response?.status).toBe(200)
    expect(harness.fetch).toHaveBeenCalledTimes(1)
    expect(harness.put).toHaveBeenCalledTimes(1)
  })

  it('再次请求同一图标时命中缓存，不再回源', async () => {
    const url = 'https://r2.2libra.com/badge/svg/followers.svg'
    await harness.dispatchFetch(url)
    await harness.dispatchFetch(url)

    expect(harness.fetch).toHaveBeenCalledTimes(1)
  })

  it('同源兜底代理 /api/badge-icon 也走缓存', async () => {
    const url = `${ORIGIN}/api/badge-icon?id=followers&size=small`
    await harness.dispatchFetch(url)
    await harness.dispatchFetch(url)

    expect(harness.fetch).toHaveBeenCalledTimes(1)
    expect(harness.put).toHaveBeenCalledTimes(1)
  })

  it('大小图标是不同 URL，各自独立缓存', async () => {
    await harness.dispatchFetch('https://r2.2libra.com/badge/svg/followers.svg')
    await harness.dispatchFetch('https://r2.2libra.com/badge/followers.svg')

    expect(harness.fetch).toHaveBeenCalledTimes(2)
  })

  it('失败响应不写入缓存，允许新增图标后重试', async () => {
    harness.fetch.mockResolvedValueOnce(new Response('not found', { status: 404 }))
    const response = await harness.dispatchFetch('https://r2.2libra.com/badge/svg/20270101.svg')

    expect(response?.status).toBe(404)
    expect(harness.put).not.toHaveBeenCalled()
  })

  it('导航请求优先走网络并更新缓存的 SPA 外壳', async () => {
    harness.fetch.mockResolvedValueOnce(new Response('<html>latest</html>', { status: 200 }))
    const response = await harness.dispatchFetch(`${ORIGIN}/badges/abc`, htmlRequest)

    expect(await response?.text()).toBe('<html>latest</html>')
    expect(await harness.cached('/index.html')).toBeDefined()
  })

  it('离线导航回退到缓存的 index.html', async () => {
    await harness.dispatchFetch(`${ORIGIN}/`, htmlRequest)
    harness.fetch.mockRejectedValueOnce(new Error('offline'))

    const response = await harness.dispatchFetch(`${ORIGIN}/badges/deep`, htmlRequest)

    expect(response?.status).toBe(200)
    expect(await response?.text()).toBe('<svg/>')
  })

  it('静态资源走 cache-first，命中后不再回源', async () => {
    const url = `${ORIGIN}/assets/index-abc.js`
    await harness.dispatchFetch(url)
    await harness.dispatchFetch(url)

    expect(harness.fetch).toHaveBeenCalledTimes(1)
  })

  it('API 与非同源非图标请求不接管', async () => {
    await expect(harness.dispatchFetch(`${ORIGIN}/api/auth/session`)).resolves.toBeUndefined()
    await expect(harness.dispatchFetch('https://r2.2libra.com/avatar/foo.png')).resolves.toBeUndefined()
    expect(harness.fetch).not.toHaveBeenCalled()
  })

  it('激活时清理旧版本缓存，保留其他缓存', async () => {
    await harness.dispatch('activate')

    expect(harness.deletedCaches).toEqual(['badge-icons-v0', '2libra-shell-v0'])
  })
})
