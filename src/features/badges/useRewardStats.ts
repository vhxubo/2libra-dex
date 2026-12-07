import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/features/auth/AuthContext'

export type RewardTargetKind = 'post' | 'comment' | 'rss_article' | 'other'

export interface RewardKindSummary {
  kind: RewardTargetKind
  count: number
  coins: number
}

export interface RewardRecipient {
  id: string | null
  username: string | null
  avatarUrl: string | null
  count: number
  coins: number
}

export interface RewardTarget {
  path: string | null
  title: string | null
  excerpt: string | null
  kind: RewardTargetKind
  count: number
  coins: number
}

/** 多次请求合并后的完整打赏去向。 */
export interface RewardStats {
  /** 上游 send_reward 总笔数（精确值）。 */
  totalCount: number
  scannedCount: number
  scannedCoins: number
  /** 是否已扫描完全部流水。 */
  complete: boolean
  firstAt: string | null
  lastAt: string | null
  byKind: RewardKindSummary[]
  topRecipients: RewardRecipient[]
  topTargets: RewardTarget[]
}

interface RewardStatsChunk {
  page: number
  nextPage: number | null
  totalPages: number
  totalCount: number
  scannedCount: number
  scannedCoins: number
  firstAt: string | null
  lastAt: string | null
  byKind: RewardKindSummary[]
  topRecipients: RewardRecipient[]
  topTargets: RewardTarget[]
}

export interface RewardStatsFailure {
  message: string
  status: number
  code: string | null
}

/** 缓存可用时长：流水本身是 T+1 口径，5 分钟内不重复回源。 */
const CACHE_TTL_MS = 5 * 60 * 1000
/** 最多续拉的段数；一段 40 页（2000 笔），足够覆盖极端账号。 */
const MAX_CHUNKS = 10
const TOP_LIST_SIZE = 10

const cache = new Map<string, { data: RewardStats; fetchedAt: number }>()

/** 测试专用：清空模块级缓存。 */
export function resetRewardStatsCache(): void {
  cache.clear()
}

class RewardStatsRequestError extends Error {
  constructor(readonly failure: RewardStatsFailure) {
    super(failure.message)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isChunk(value: unknown): value is RewardStatsChunk {
  if (!isRecord(value)) return false
  return (
    typeof value.totalCount === 'number' &&
    typeof value.scannedCount === 'number' &&
    typeof value.scannedCoins === 'number' &&
    Array.isArray(value.byKind) &&
    Array.isArray(value.topRecipients) &&
    Array.isArray(value.topTargets) &&
    (value.nextPage === null || typeof value.nextPage === 'number')
  )
}

async function fetchChunk(page: number, signal: AbortSignal): Promise<RewardStatsChunk> {
  const response = await fetch(`/api/auth/reward-stats?page=${page}`, {
    signal,
    cache: 'no-store',
  })
  const body = (await response.json().catch(() => null)) as
    | (Record<string, unknown> & { message?: unknown; code?: unknown })
    | null
  if (!response.ok) {
    throw new RewardStatsRequestError({
      message:
        typeof body?.message === 'string' && body.message.trim() !== ''
          ? body.message
          : `打赏数据获取失败（HTTP ${response.status}）`,
      status: response.status,
      code: typeof body?.code === 'string' ? body.code : null,
    })
  }
  if (!isChunk(body)) {
    throw new RewardStatsRequestError({ message: '打赏数据格式异常', status: 0, code: null })
  }
  return body
}

function earlier(a: string | null, b: string | null): string | null {
  if (a === null) return b
  if (b === null) return a
  return Date.parse(a) <= Date.parse(b) ? a : b
}

function later(a: string | null, b: string | null): string | null {
  if (a === null) return b
  if (b === null) return a
  return Date.parse(a) >= Date.parse(b) ? a : b
}

function mergeKinds(
  current: RewardKindSummary[],
  incoming: RewardKindSummary[],
): RewardKindSummary[] {
  const map = new Map<RewardTargetKind, RewardKindSummary>()
  for (const item of [...current, ...incoming]) {
    const existing = map.get(item.kind)
    if (existing === undefined) map.set(item.kind, { ...item })
    else {
      existing.count += item.count
      existing.coins += item.coins
    }
  }
  return [...map.values()].sort((a, b) => b.coins - a.coins || b.count - a.count)
}

interface CountedCoins {
  count: number
  coins: number
}

function mergeRanked<T extends CountedCoins>(
  current: T[],
  incoming: T[],
  keyOf: (item: T) => string,
  fillMissing?: (target: T, source: T) => void,
): T[] {
  const map = new Map<string, T>()
  for (const item of [...current, ...incoming]) {
    const key = keyOf(item)
    const existing = map.get(key)
    if (existing === undefined) {
      map.set(key, { ...item })
    } else {
      existing.count += item.count
      existing.coins += item.coins
      fillMissing?.(existing, item)
    }
  }
  return [...map.values()]
    .sort((a, b) => b.coins - a.coins || b.count - a.count)
    .slice(0, TOP_LIST_SIZE)
}

function recipientKey(recipient: RewardRecipient): string {
  return recipient.id ?? recipient.username ?? '__unknown__'
}

function targetKey(target: RewardTarget): string {
  return target.path ?? target.title ?? '__unknown__'
}

function mergeChunk(current: RewardStats, chunk: RewardStatsChunk): RewardStats {
  return {
    totalCount: Math.max(current.totalCount, chunk.totalCount),
    scannedCount: current.scannedCount + chunk.scannedCount,
    scannedCoins: current.scannedCoins + chunk.scannedCoins,
    complete: false,
    firstAt: earlier(current.firstAt, chunk.firstAt),
    lastAt: later(current.lastAt, chunk.lastAt),
    byKind: mergeKinds(current.byKind, chunk.byKind),
    topRecipients: mergeRanked(current.topRecipients, chunk.topRecipients, recipientKey, (target, source) => {
      if (target.avatarUrl === null) target.avatarUrl = source.avatarUrl
    }),
    topTargets: mergeRanked(current.topTargets, chunk.topTargets, targetKey, (target, source) => {
      if (target.title === null) target.title = source.title
      if (target.excerpt === null) target.excerpt = source.excerpt
    }),
  }
}

function emptyStats(): RewardStats {
  return {
    totalCount: 0,
    scannedCount: 0,
    scannedCoins: 0,
    complete: false,
    firstAt: null,
    lastAt: null,
    byKind: [],
    topRecipients: [],
    topTargets: [],
  }
}

async function loadAll(
  signal: AbortSignal,
  onProgress: (progress: { scanned: number; total: number }) => void,
): Promise<RewardStats> {
  let page = 1
  let stats = emptyStats()
  for (let index = 0; index < MAX_CHUNKS; index += 1) {
    const chunk = await fetchChunk(page, signal)
    stats = mergeChunk(stats, chunk)
    onProgress({ scanned: stats.scannedCount, total: Math.max(stats.totalCount, stats.scannedCount) })
    if (chunk.nextPage === null) return { ...stats, complete: true }
    page = chunk.nextPage
  }
  return stats
}

function toFailure(error: unknown): RewardStatsFailure {
  if (error instanceof RewardStatsRequestError) return error.failure
  return { message: '无法连接打赏数据接口', status: 0, code: null }
}

interface Outcome {
  username: string
  data: RewardStats | null
  error: RewardStatsFailure | null
  loading: boolean
}

export interface RewardStatsState {
  data: RewardStats | null
  loading: boolean
  error: RewardStatsFailure | null
  /** 多段续拉时的进度；未在加载或只有一段时为 null。 */
  progress: { scanned: number; total: number } | null
  refresh: () => void
}

/**
 * 登录后按需拉取打赏去向（仅在「慷慨解囊」详情里启用）。
 * 结果按用户名在内存缓存 5 分钟；分段落盘由 Worker 完成，这里负责续拉与合并。
 */
export function useRewardStats(enabled: boolean): RewardStatsState {
  const { status, user } = useAuth()
  const username = user?.username ?? null
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [progress, setProgress] = useState<{ scanned: number; total: number } | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!enabled || status !== 'authenticated' || username === null) return
    let cancelled = false
    const cached = cache.get(username)
    if (cached !== undefined && Date.now() - cached.fetchedAt <= CACHE_TTL_MS) {
      queueMicrotask(() => {
        if (!cancelled) {
          setOutcome({ username, data: cached.data, error: null, loading: false })
          setProgress(null)
        }
      })
      return () => {
        cancelled = true
      }
    }
    const controller = new AbortController()
    void loadAll(controller.signal, (next) => {
      if (!cancelled) setProgress(next)
    })
      .then((data) => {
        if (cancelled) return
        cache.set(username, { data, fetchedAt: Date.now() })
        setOutcome({ username, data, error: null, loading: false })
        setProgress(null)
      })
      .catch((error: unknown) => {
        if (cancelled || controller.signal.aborted) return
        setOutcome({ username, data: null, error: toFailure(error), loading: false })
        setProgress(null)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [enabled, status, username, nonce])

  const refresh = useCallback(() => {
    if (username === null) return
    cache.delete(username)
    setOutcome(null)
    setProgress(null)
    setNonce((value) => value + 1)
  }, [username])

  const active = enabled && outcome?.username === username ? outcome : null
  const loading = enabled && status === 'authenticated' && active === null

  return {
    data: active?.data ?? null,
    loading,
    error: active?.error ?? null,
    progress: loading ? progress : null,
    refresh,
  }
}
