import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/features/auth/AuthContext'

/** 与 Worker 的 ActivityType 对齐：打赏支出、发出表情、收到表情。 */
export type ActivityType = 'reward' | 'reaction_out' | 'reaction_in'
export type ReactionKind = 'heart' | 'link' | 'other'
export type ActivityTargetKind = 'post' | 'comment' | 'rss_article' | 'other'

export interface ActivityKindSummary {
  kind: ActivityTargetKind
  count: number
  coins: number
}

export interface ActivityEmojiSummary {
  kind: ReactionKind
  /** heart / link 为 null（前端用固定文案），other 保留上游原值。 */
  emoji: string | null
  count: number
}

export interface ActivityPerson {
  id: string | null
  username: string | null
  avatarUrl: string | null
  count: number
  coins: number
}

export interface ActivityTarget {
  path: string | null
  title: string | null
  excerpt: string | null
  kind: ActivityTargetKind
  count: number
  coins: number
}

/** 多段请求合并后的完整互动数据。 */
export interface ActivityStats {
  /** 上游该 reason 的总笔数（精确值，不受分页影响）。 */
  totalCount: number
  /** 命中表情筛选的笔数。 */
  scannedCount: number
  /** 已扫描的全部笔数（含未命中表情筛选的），用于算进度。 */
  scannedAll: number
  scannedCoins: number
  /** 是否已扫描完全部流水。 */
  complete: boolean
  /** 因单次加载上限而提前结束时为 true，界面需要说明覆盖范围。 */
  truncated: boolean
  firstAt: string | null
  lastAt: string | null
  byKind: ActivityKindSummary[]
  byEmoji: ActivityEmojiSummary[]
  topRecipients: ActivityPerson[]
  topTargets: ActivityTarget[]
}

interface ActivityStatsChunk {
  type: ActivityType
  page: number
  nextPage: number | null
  totalPages: number
  totalCount: number
  scannedCount: number
  scannedAll?: number
  scannedCoins: number
  firstAt: string | null
  lastAt: string | null
  byKind: ActivityKindSummary[]
  byEmoji?: ActivityEmojiSummary[]
  topRecipients: ActivityPerson[]
  topTargets: ActivityTarget[]
}

export interface ActivityStatsFailure {
  message: string
  status: number
  code: string | null
}

/** 缓存可用时长：流水本身是 T+1 口径，5 分钟内不重复回源。 */
const CACHE_TTL_MS = 5 * 60 * 1000
/**
 * 最多续拉的段数。一段 40 页 = 2000 笔，60 段可覆盖 12 万笔，
 * 足够应付上万条记录的账号；到顶时标记 truncated，界面说明覆盖范围。
 */
const MAX_CHUNKS = 60

const cache = new Map<string, { data: ActivityStats; fetchedAt: number }>()

/** 测试专用：清空模块级缓存。 */
export function resetActivityStatsCache(): void {
  cache.clear()
}

const TYPE_PARAM: Readonly<Record<ActivityType, string>> = {
  reward: 'reward',
  reaction_out: 'reaction-out',
  reaction_in: 'reaction-in',
}

class ActivityStatsRequestError extends Error {
  constructor(readonly failure: ActivityStatsFailure) {
    super(failure.message)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isChunk(value: unknown): value is ActivityStatsChunk {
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

function chunkUrl(type: ActivityType, page: number, emoji: ReactionKind | null): string {
  const params = new URLSearchParams({ type: TYPE_PARAM[type], page: String(page) })
  if (emoji !== null && emoji !== 'other') params.set('emoji', emoji)
  return `/api/auth/activity-stats?${params.toString()}`
}

async function fetchChunk(
  type: ActivityType,
  emoji: ReactionKind | null,
  page: number,
  signal: AbortSignal,
): Promise<ActivityStatsChunk> {
  const response = await fetch(chunkUrl(type, page, emoji), { signal, cache: 'no-store' })
  const body = (await response.json().catch(() => null)) as
    | (Record<string, unknown> & { message?: unknown; code?: unknown })
    | null
  if (!response.ok) {
    throw new ActivityStatsRequestError({
      message:
        typeof body?.message === 'string' && body.message.trim() !== ''
          ? body.message
          : `互动数据获取失败（HTTP ${response.status}）`,
      status: response.status,
      code: typeof body?.code === 'string' ? body.code : null,
    })
  }
  if (!isChunk(body)) {
    throw new ActivityStatsRequestError({ message: '互动数据格式异常', status: 0, code: null })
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

/** 打赏按金额排；表情互动每笔价格相近，按次数排更贴近「谁给的多」。 */
function compareEntries(
  type: ActivityType,
): (a: { count: number; coins: number }, b: { count: number; coins: number }) => number {
  return type === 'reward'
    ? (a, b) => b.coins - a.coins || b.count - a.count
    : (a, b) => b.count - a.count || b.coins - a.coins
}

function mergeKinds(
  type: ActivityType,
  current: ActivityKindSummary[],
  incoming: ActivityKindSummary[],
): ActivityKindSummary[] {
  const map = new Map<ActivityTargetKind, ActivityKindSummary>()
  for (const item of [...current, ...incoming]) {
    const existing = map.get(item.kind)
    if (existing === undefined) map.set(item.kind, { ...item })
    else {
      existing.count += item.count
      existing.coins += item.coins
    }
  }
  return [...map.values()].sort(compareEntries(type))
}

function mergeEmoji(
  current: ActivityEmojiSummary[],
  incoming: ActivityEmojiSummary[],
): ActivityEmojiSummary[] {
  const map = new Map<string, ActivityEmojiSummary>()
  for (const item of [...current, ...incoming]) {
    const key = `${item.kind}|${item.emoji ?? ''}`
    const existing = map.get(key)
    if (existing === undefined) map.set(key, { ...item })
    else existing.count += item.count
  }
  return [...map.values()].sort((a, b) => b.count - a.count)
}

/**
 * 按 key 合并两段榜单。
 * 这里**不做截断**：每段只保留前 CHUNK_LIST_LIMIT 条，若合并时再截到前 10，
 * 同一对象分散在多段时会被误删（每段都不进前 10，合计却是第一）。
 * 合并后的条数上限是段数 × 每段上限，展示时再取前 5 即可。
 */
function mergeRanked<T extends { count: number; coins: number }>(
  type: ActivityType,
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
  return [...map.values()].sort(compareEntries(type))
}

function personKey(person: ActivityPerson): string {
  return person.id ?? person.username ?? '__unknown__'
}

function targetKey(target: ActivityTarget): string {
  return target.path ?? target.title ?? '__unknown__'
}

function mergeChunk(type: ActivityType, current: ActivityStats, chunk: ActivityStatsChunk): ActivityStats {
  return {
    totalCount: Math.max(current.totalCount, chunk.totalCount),
    scannedCount: current.scannedCount + chunk.scannedCount,
    scannedAll: current.scannedAll + (chunk.scannedAll ?? chunk.scannedCount),
    scannedCoins: current.scannedCoins + chunk.scannedCoins,
    complete: false,
    truncated: false,
    firstAt: earlier(current.firstAt, chunk.firstAt),
    lastAt: later(current.lastAt, chunk.lastAt),
    byKind: mergeKinds(type, current.byKind, chunk.byKind),
    byEmoji: mergeEmoji(current.byEmoji, chunk.byEmoji ?? []),
    topRecipients: mergeRanked(
      type,
      current.topRecipients,
      chunk.topRecipients,
      personKey,
      (target, source) => {
        if (target.avatarUrl === null) target.avatarUrl = source.avatarUrl
      },
    ),
    topTargets: mergeRanked(type, current.topTargets, chunk.topTargets, targetKey, (target, source) => {
      if (target.title === null) target.title = source.title
      if (target.excerpt === null) target.excerpt = source.excerpt
    }),
  }
}

function emptyStats(): ActivityStats {
  return {
    totalCount: 0,
    scannedCount: 0,
    scannedAll: 0,
    scannedCoins: 0,
    complete: false,
    truncated: false,
    firstAt: null,
    lastAt: null,
    byKind: [],
    byEmoji: [],
    topRecipients: [],
    topTargets: [],
  }
}

async function loadAll(
  type: ActivityType,
  emoji: ReactionKind | null,
  signal: AbortSignal,
  onProgress: (progress: { scanned: number; total: number }) => void,
): Promise<ActivityStats> {
  let page = 1
  let stats = emptyStats()
  for (let index = 0; index < MAX_CHUNKS; index += 1) {
    let chunk: ActivityStatsChunk
    try {
      chunk = await fetchChunk(type, emoji, page, signal)
    } catch (error) {
      // 已经扫到一部分时，宁可给出「部分结果 + 覆盖说明」也不要整块失败；
      // 第一段就失败说明是权限或上游问题，照常抛出交给错误态处理。
      if (stats.scannedAll > 0) return { ...stats, truncated: true }
      throw error
    }
    stats = mergeChunk(type, stats, chunk)
    onProgress({
      scanned: stats.scannedAll,
      total: Math.max(stats.totalCount, stats.scannedAll),
    })
    if (chunk.nextPage === null) return { ...stats, complete: true }
    // nextPage 必须前进，否则说明上游分页字段异常，直接停下避免无限请求
    if (chunk.nextPage <= page) return stats
    page = chunk.nextPage
  }
  return { ...stats, truncated: true }
}

function toFailure(error: unknown): ActivityStatsFailure {
  if (error instanceof ActivityStatsRequestError) return error.failure
  return { message: '无法连接互动数据接口', status: 0, code: null }
}

interface Outcome {
  key: string
  data: ActivityStats | null
  error: ActivityStatsFailure | null
}

export interface ActivityStatsState {
  data: ActivityStats | null
  loading: boolean
  error: ActivityStatsFailure | null
  /** 多段续拉时的进度；未在加载或只有一段时为 null。 */
  progress: { scanned: number; total: number } | null
  refresh: () => void
}

function cacheKeyOf(username: string, type: ActivityType, emoji: ReactionKind | null): string {
  return `${username}|${type}|${emoji ?? ''}`
}

/**
 * 登录后按需拉取互动明细（打赏去向 / 发出的表情 / 收到的表情）。
 * 结果按「用户 + 类型 + 表情」在内存缓存 5 分钟；分段落盘由 Worker 完成，
 * 这里负责续拉与跨段合并。
 */
export function useActivityStats(
  enabled: boolean,
  type: ActivityType,
  emoji: ReactionKind | null = null,
): ActivityStatsState {
  const { status, user } = useAuth()
  const username = user?.username ?? null
  const key = username === null ? null : cacheKeyOf(username, type, emoji)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [progress, setProgress] = useState<{ scanned: number; total: number } | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!enabled || status !== 'authenticated' || username === null || key === null) return
    let cancelled = false
    const cached = cache.get(key)
    if (cached !== undefined && Date.now() - cached.fetchedAt <= CACHE_TTL_MS) {
      queueMicrotask(() => {
        if (!cancelled) {
          setOutcome({ key, data: cached.data, error: null })
          setProgress(null)
        }
      })
      return () => {
        cancelled = true
      }
    }
    const controller = new AbortController()
    void loadAll(type, emoji, controller.signal, (next) => {
      if (!cancelled) setProgress(next)
    })
      .then((data) => {
        if (cancelled) return
        cache.set(key, { data, fetchedAt: Date.now() })
        setOutcome({ key, data, error: null })
        setProgress(null)
      })
      .catch((error: unknown) => {
        if (cancelled || controller.signal.aborted) return
        setOutcome({ key, data: null, error: toFailure(error) })
        setProgress(null)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [enabled, status, username, key, type, emoji, nonce])

  const refresh = useCallback(() => {
    if (key === null) return
    cache.delete(key)
    setOutcome(null)
    setProgress(null)
    setNonce((value) => value + 1)
  }, [key])

  const active = enabled && key !== null && outcome?.key === key ? outcome : null
  const loading = enabled && status === 'authenticated' && active === null

  return {
    data: active?.data ?? null,
    loading,
    error: active?.error ?? null,
    progress: loading ? progress : null,
    refresh,
  }
}
