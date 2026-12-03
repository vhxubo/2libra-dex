/**
 * 用户个人数据缓存：内存 + localStorage。
 *
 * - 只保存成功响应，按用户名隔离；localStorage 不可用时静默降级为纯内存。
 * - 读取时不因 TTL 过期直接丢弃旧数据（stale-while-revalidate），超过 maxAgeMs 才不展示。
 * - 同用户并发请求合并，避免路由来回切换打到上游。
 */
export interface CacheRecord<T> {
  data: T
  fetchedAt: number
}

interface CacheOptions<T> {
  /** localStorage key 前缀，最终 key 为 `${storagePrefix}:${username}`。 */
  storagePrefix: string
  /** 缓存可用上限；超过该时长即使有缓存也不展示。 */
  maxAgeMs: number
  /** 校验并归一化持久化数据；返回 null 表示数据不可用。 */
  validate: (value: unknown) => T | null
}

export type LoadMode =
  /** 手动刷新：绕过缓存，强制回源。 */
  | 'force'
  /** 后台校验：距离上次成功获取不足 minIntervalMs 时复用缓存，否则回源。 */
  | 'background'

export function createUserCache<T>(options: CacheOptions<T>) {
  const memory = new Map<string, CacheRecord<T>>()
  const inflight = new Map<string, Promise<CacheRecord<T>>>()
  const prefix = `${options.storagePrefix}:`

  function read(username: string): CacheRecord<T> | null {
    const now = Date.now()
    const hit = memory.get(username)
    if (hit !== undefined && now - hit.fetchedAt <= options.maxAgeMs) return hit
    try {
      const raw = localStorage.getItem(prefix + username)
      if (raw === null) return null
      const parsed = JSON.parse(raw) as { data?: unknown; fetchedAt?: unknown }
      if (typeof parsed.fetchedAt !== 'number' || !Number.isFinite(parsed.fetchedAt)) return null
      if (now - parsed.fetchedAt > options.maxAgeMs) return null
      const data = options.validate(parsed.data)
      if (data === null) return null
      const record = { data, fetchedAt: parsed.fetchedAt }
      memory.set(username, record)
      return record
    } catch {
      return null
    }
  }

  function write(username: string, data: T): CacheRecord<T> {
    const record = { data, fetchedAt: Date.now() }
    memory.set(username, record)
    try {
      localStorage.setItem(prefix + username, JSON.stringify(record))
    } catch {
      // 隐私模式或配额不足：内存缓存仍可用
    }
    return record
  }

  function clear(): void {
    memory.clear()
    inflight.clear()
    try {
      const stale: string[] = []
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)
        if (key !== null && key.startsWith(prefix)) stale.push(key)
      }
      stale.forEach((key) => localStorage.removeItem(key))
    } catch {
      // 同上
    }
  }

  async function load(
    username: string,
    mode: LoadMode,
    minIntervalMs: number,
    fetcher: (force: boolean) => Promise<T>,
  ): Promise<CacheRecord<T>> {
    if (mode === 'background') {
      const hit = read(username)
      if (hit !== null && Date.now() - hit.fetchedAt < minIntervalMs) return hit
    }
    const pending = inflight.get(username)
    if (pending !== undefined) return pending
    const request = (async () => write(username, await fetcher(mode === 'force')))()
    inflight.set(username, request)
    try {
      return await request
    } finally {
      inflight.delete(username)
    }
  }

  return { read, write, clear, load }
}
