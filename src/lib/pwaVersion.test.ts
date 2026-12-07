// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const ORIGIN = 'https://2libra-dex.vhxubo.com'
const UPDATED_AT = '2026-12-07'

function createHarness(href: string) {
  const listeners = new Map<string, ((event: unknown) => void)[]>()
  const opened: string[] = []
  const deleted: string[] = []

  const cache = {
    add: vi.fn(async () => new Response('ok', { status: 200 })),
    match: vi.fn(async () => undefined),
    put: vi.fn(async () => undefined),
  }
  const cachesStub = {
    async open(name: string) {
      opened.push(name)
      return cache
    },
    async keys() {
      return [
        'badge-icons-v1',
        '2libra-shell-v1',
        `2libra-shell-${UPDATED_AT}`,
        '2libra-shell-2026-12-03',
        'other-app-cache',
      ]
    },
    async delete(name: string) {
      deleted.push(name)
      return true
    },
  }
  const self = {
    location: { href, origin: ORIGIN },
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
    fetch: vi.fn(async () => new Response('ok', { status: 200 })),
    URL,
    Response,
    Request,
    Headers,
    console,
  })
  vm.runInContext(readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8'), context)

  const dispatch = async (type: string) => {
    const pending: Promise<unknown>[] = []
    for (const handler of listeners.get(type) ?? []) {
      handler({ waitUntil: (promise: Promise<unknown>) => pending.push(promise) })
    }
    await Promise.all(pending)
  }

  return { opened, deleted, dispatch }
}

describe('Service Worker 按日期隔离缓存', () => {
  it('外壳缓存名带更新日期，当天有更新时清理旧缓存', async () => {
    const harness = createHarness(`${ORIGIN}/sw.js?updated=${UPDATED_AT}`)

    await harness.dispatch('install')
    await harness.dispatch('activate')

    expect(harness.opened).toContain(`2libra-shell-${UPDATED_AT}`)
    expect(harness.deleted).toEqual(['2libra-shell-2026-12-03'])
  })

  it('旧的无日期注册地址仍可安装', async () => {
    const harness = createHarness(`${ORIGIN}/sw.js`)

    await harness.dispatch('install')

    expect(harness.opened).toContain('2libra-shell-legacy')
  })
})
