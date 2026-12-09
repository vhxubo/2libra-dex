import { useCallback, useEffect, useSyncExternalStore, useState } from 'react'
import { useAuth } from '@/features/auth/AuthContext'
import { createUserCache } from '@/lib/userDataCache'

/** 与 Worker 的 ActivityType 对齐：打赏支出、收到打赏、发出表情、收到表情。 */
export type ActivityType = 'reward' | 'reward_in' | 'reaction_out' | 'reaction_in'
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
  /** 2Libra Pro 标识，用于头像右下角的官方 Pro 徽标。 */
  isPro?: boolean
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
  /**
   * 中途某段请求失败、只拿到部分结果时为 true。
   * 这类结果仍会展示，但不算「当天已完成」，下次打开会重新扫一遍。
   */
  interrupted: boolean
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

/**
 * 缓存与账号绑定、按自然日失效：同一账号当天成功拉取过一次，之后打开面板不再回源。
 * 流水本身是 T+1 口径，一天一次足够；7 天是「旧数据还能不能拿来垫底展示」的兜底上限。
 */
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
/**
 * 最多续拉的段数。一段 40 页 = 2000 笔，60 段可覆盖 12 万笔，
 * 足够应付上万条记录的账号；到顶时标记 truncated，界面说明覆盖范围。
 */
const MAX_CHUNKS = 60

interface Progress {
  scanned: number
  total: number
}

/** 本地自然日标识：跨零点即失效，而不是「距上次拉取满 24 小时」。 */
function localDayOf(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

function isSameLocalDay(a: number, b: number): boolean {
  return localDayOf(a) === localDayOf(b)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string'
}

function isCountEntry(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.count) && isFiniteNumber(value.coins)
}

/** 取出带 count/coins 的条目，供更细的字段校验继续读取。 */
function countEntry(value: unknown): Record<string, unknown> | null {
  return isCountEntry(value) ? (value as Record<string, unknown>) : null
}

function isKindEntry(value: unknown): boolean {
  const entry = countEntry(value)
  return entry !== null && typeof entry.kind === 'string'
}

function isEmojiEntry(value: unknown): boolean {
  const entry = countEntry(value)
  return entry !== null && typeof entry.kind === 'string' && isNullableString(entry.emoji)
}

function isPersonEntry(value: unknown): boolean {
  const entry = countEntry(value)
  return (
    entry !== null &&
    isNullableString(entry.id) &&
    isNullableString(entry.username) &&
    isNullableString(entry.avatarUrl) &&
    (entry.isPro === undefined || typeof entry.isPro === 'boolean')
  )
}

function isTargetEntry(value: unknown): boolean {
  const entry = countEntry(value)
  return (
    entry !== null &&
    isNullableString(entry.path) &&
    isNullableString(entry.title) &&
    isNullableString(entry.excerpt) &&
    typeof entry.kind === 'string'
  )
}

/** localStorage 可能被别的标签页或旧版本写坏，读出来重新校验，不合格直接丢弃。 */
function normalizeStats(value: unknown): ActivityStats | null {
  if (!isRecord(value)) return null
  const valid =
    isFiniteNumber(value.totalCount) &&
    isFiniteNumber(value.scannedCount) &&
    isFiniteNumber(value.scannedAll) &&
    isFiniteNumber(value.scannedCoins) &&
    typeof value.complete === 'boolean' &&
    typeof value.truncated === 'boolean' &&
    typeof value.interrupted === 'boolean' &&
    isNullableString(value.firstAt) &&
    isNullableString(value.lastAt) &&
    Array.isArray(value.byKind) &&
    value.byKind.every(isKindEntry) &&
    Array.isArray(value.byEmoji) &&
    value.byEmoji.every(isEmojiEntry) &&
    Array.isArray(value.topRecipients) &&
    value.topRecipients.every(isPersonEntry) &&
    Array.isArray(value.topTargets) &&
    value.topTargets.every(isTargetEntry)
  return valid ? (value as unknown as ActivityStats) : null
}

const cache = createUserCache<ActivityStats>({
  storagePrefix: '2libra:activity-stats',
  maxAgeMs: CACHE_MAX_AGE_MS,
  // 当天拉过且不是「中途失败的部分结果」才算新鲜，不再回源
  isFresh: (record, now) => isSameLocalDay(record.fetchedAt, now) && !record.data.interrupted,
  validate: normalizeStats,
})

/** 正在统计的进度按 key 广播：请求可能比弹窗活得久，重新打开也能接上进度。 */
const progressByKey = new Map<string, Progress>()
const progressListeners = new Map<string, Set<(progress: Progress | null) => void>>()

function publishProgress(key: string, progress: Progress | null): void {
  if (progress === null) progressByKey.delete(key)
  else progressByKey.set(key, progress)
  progressListeners.get(key)?.forEach((listener) => listener(progress))
}

function subscribeProgress(key: string, listener: (progress: Progress | null) => void): () => void {
  const listeners = progressListeners.get(key) ?? new Set<(progress: Progress | null) => void>()
  listeners.add(listener)
  progressListeners.set(key, listeners)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) progressListeners.delete(key)
  }
}

/** 测试专用：清空模块级缓存、进度与在途请求。 */
export function resetActivityStatsCache(): void {
  cache.clear()
  progressByKey.clear()
  progressListeners.clear()
}

const TYPE_PARAM: Readonly<Record<ActivityType, string>> = {
  reward: 'reward',
  reward_in: 'reward-in',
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
): Promise<ActivityStatsChunk> {
  const response = await fetch(chunkUrl(type, page, emoji), { cache: 'no-store' })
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

/** 打赏（含收到的打赏）按金额排；表情互动每笔价格相近，按次数排更贴近「谁给的多」。 */
function compareEntries(
  type: ActivityType,
): (a: { count: number; coins: number }, b: { count: number; coins: number }) => number {
  const byCoins = type === 'reward' || type === 'reward_in'
  return byCoins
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
    interrupted: false,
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
        if (source.isPro) target.isPro = true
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
    interrupted: false,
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
  onProgress: (progress: Progress) => void,
): Promise<ActivityStats> {
  let page = 1
  let stats = emptyStats()
  for (let index = 0; index < MAX_CHUNKS; index += 1) {
    let chunk: ActivityStatsChunk
    try {
      chunk = await fetchChunk(type, emoji, page)
    } catch (error) {
      // 已经扫到一部分时，宁可给出「部分结果 + 覆盖说明」也不要整块失败；
      // 第一段就失败说明是权限或上游问题，照常抛出交给错误态处理。
      // 标记 interrupted：这份结果可以展示，但不当作「当天已完成」缓存，下次打开会重扫。
      if (stats.scannedAll > 0) return { ...stats, truncated: true, interrupted: true }
      throw error
    }
    stats = mergeChunk(type, stats, chunk)
    onProgress({
      scanned: stats.scannedAll,
      total: Math.max(stats.totalCount, stats.scannedAll),
    })
    if (chunk.nextPage === null) return { ...stats, complete: true }
    // nextPage 必须前进，否则说明上游分页字段异常，直接停下避免无限请求
    if (chunk.nextPage <= page) return { ...stats, truncated: true }
    page = chunk.nextPage
  }
  // 到顶：账号流水确实超过 12 万笔，重扫也只会得到同样的结果，按「当天已完成」缓存
  return { ...stats, truncated: true }
}

/**
 * 拉取一整份互动明细。请求不跟随弹窗卸载而中断：
 * 结果要落进当天缓存，中途放弃会让下次打开重新扫一遍，与「一天一次」相悖。
 */
function fetchStats(
  key: string,
  type: ActivityType,
  emoji: ReactionKind | null,
): Promise<ActivityStats> {
  return loadAll(type, emoji, (progress) => publishProgress(key, progress)).finally(() =>
    publishProgress(key, null),
  )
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
  progress: Progress | null
  refresh: () => void
}

/** 缓存 key：账号 + 类型 + 表情，三者任一不同都算另一份数据。 */
function cacheKeyOf(username: string, type: ActivityType, emoji: ReactionKind | null): string {
  return `${username}:${type}:${emoji ?? '-'}`
}

/**
 * 登录后按需拉取互动明细（打赏去向 / 发出的表情 / 收到的表情）。
 * 结果按「账号 + 类型 + 表情」在内存 + localStorage 缓存，当天命中即不再回源，
 * 跨标签页共享；分段落盘由 Worker 完成，这里负责续拉与跨段合并。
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
  const [refreshing, setRefreshing] = useState(false)

  const request = useCallback(
    (mode: 'background' | 'force'): Promise<Outcome> | null => {
      if (key === null) return null
      return cache
        .load(key, mode, 0, () => fetchStats(key, type, emoji))
        .then((record): Outcome => ({ key, data: record.data, error: null }))
        .catch((error: unknown): Outcome => ({ key, data: null, error: toFailure(error) }))
    },
    [key, type, emoji],
  )

  // 进度订阅独立于请求：请求可能由上一次挂载发起，重新打开时照样能看到进度
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      key === null ? () => {} : subscribeProgress(key, onStoreChange),
    [key],
  )
  const getProgress = useCallback(
    () => (key === null ? null : (progressByKey.get(key) ?? null)),
    [key],
  )
  const progress = useSyncExternalStore(subscribe, getProgress)

  useEffect(() => {
    if (!enabled || status !== 'authenticated' || key === null) return
    let cancelled = false
    // 先展示已有缓存（可能是前几天的），再按自然日校验：当天已拉过则不再回源
    const cached = cache.read(key)
    if (cached !== null) {
      queueMicrotask(() => {
        if (!cancelled) setOutcome({ key, data: cached.data, error: null })
      })
    }
    void request('background')?.then((next) => {
      if (cancelled) return
      // 有旧数据时后台失败静默保留，不打断浏览
      if (next.data === null && cached !== null) return
      setOutcome(next)
    })
    return () => {
      cancelled = true
    }
  }, [enabled, status, key, request])

  const refresh = useCallback(() => {
    if (key === null) return
    setRefreshing(true)
    const pending = request('force')
    if (pending === null) {
      setRefreshing(false)
      return
    }
    void pending.then((next) => {
      setOutcome((previous) =>
        next.data === null && previous?.key === key && previous.data !== null ? previous : next,
      )
      setRefreshing(false)
    })
  }, [key, request])

  const active = enabled && key !== null && outcome?.key === key ? outcome : null
  const loading = enabled && status === 'authenticated' && (active === null || refreshing)

  return {
    data: active?.data ?? null,
    loading,
    error: active?.error ?? null,
    progress: loading ? progress : null,
    refresh,
  }
}
