/**
 * 用户个人数据缓存：内存 + localStorage。
 *
 * - 只保存成功响应，按缓存 key（通常是用户名）隔离；localStorage 不可用时静默降级为纯内存。
 * - 读取时不因 TTL 过期直接丢弃旧数据（stale-while-revalidate），超过 maxAgeMs 才不展示。
 * - 同 key 并发请求合并，避免路由来回切换打到上游。
 */
export interface CacheRecord<T> {
  data: T
  fetchedAt: number
}

interface CacheOptions<T> {
  /** localStorage key 前缀，最终 key 为 `${storagePrefix}:${key}`。 */
  storagePrefix: string
  /** 缓存可用上限；超过该时长即使有缓存也不展示。 */
  maxAgeMs: number
  /**
   * 自定义「新鲜」判断：返回 true 表示这份缓存不需要回源（例如按自然日失效）。
   * 未提供时等同于「未超过 maxAgeMs」。
   */
  isFresh?: (record: CacheRecord<T>, now: number) => boolean
  /** 校验并归一化持久化数据；返回 null 表示数据不可用。 */
  validate: (value: unknown) => T | null
}

export type LoadMode =
  /** 手动刷新：绕过缓存，强制回源。 */
  | 'force'
  /** 后台校验：已有新鲜缓存时直接复用，否则回源。 */
  | 'background'

export function createUserCache<T>(options: CacheOptions<T>) {
  const memory = new Map<string, CacheRecord<T>>()
  const inflight = new Map<string, Promise<CacheRecord<T>>>()
  const prefix = `${options.storagePrefix}:`

  function read(key: string): CacheRecord<T> | null {
    const now = Date.now()
    const hit = memory.get(key)
    if (hit !== undefined && now - hit.fetchedAt <= options.maxAgeMs) return hit
    try {
      const raw = localStorage.getItem(prefix + key)
      if (raw === null) return null
      const parsed = JSON.parse(raw) as { data?: unknown; fetchedAt?: unknown }
      if (typeof parsed.fetchedAt !== 'number' || !Number.isFinite(parsed.fetchedAt)) return null
      if (now - parsed.fetchedAt > options.maxAgeMs) return null
      const data = options.validate(parsed.data)
      if (data === null) return null
      const record = { data, fetchedAt: parsed.fetchedAt }
      memory.set(key, record)
      return record
    } catch {
      return null
    }
  }

  /** 只返回「新鲜」的缓存：调用方据此决定是否回源。 */
  function readFresh(key: string): CacheRecord<T> | null {
    const record = read(key)
    if (record === null) return null
    if (options.isFresh === undefined) return record
    return options.isFresh(record, Date.now()) ? record : null
  }

  function write(key: string, data: T): CacheRecord<T> {
    const record = { data, fetchedAt: Date.now() }
    memory.set(key, record)
    try {
      localStorage.setItem(prefix + key, JSON.stringify(record))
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
    key: string,
    mode: LoadMode,
    minIntervalMs: number,
    fetcher: (force: boolean) => Promise<T>,
  ): Promise<CacheRecord<T>> {
    if (mode === 'background') {
      const hit = readFresh(key)
      // minIntervalMs <= 0 表示「有新鲜缓存就够」，不再叠加时间节流
      if (hit !== null && (minIntervalMs <= 0 || Date.now() - hit.fetchedAt < minIntervalMs)) {
        return hit
      }
    }
    const pending = inflight.get(key)
    if (pending !== undefined) return pending
    const request = (async () => write(key, await fetcher(mode === 'force')))()
    inflight.set(key, request)
    try {
      return await request
    } finally {
      inflight.delete(key)
    }
  }

  return { read, readFresh, write, clear, load }
}
