/**
 * 赞助墙数据：翻 `GET /v1/me/coins/transactions?reason=receive_reward` 的流水，
 * 按打赏人聚合金币与次数（口径与「互动明细 → 收到的打赏」一致）。
 *
 * 与 activityStats 的差别：那边是前端分块续拉、只出榜单；这边要在一次请求内扫完并出图，
 * 所以页数有上限（默认 40 页 = 2000 笔），超出的部分不进墙，用 truncated 标记出来。
 */
import type { WallSponsor, WallStats } from './types'

const API_BASE = 'https://2libra.com/api/v1'
/** 上游流水页大小固定 50，没有 limit 参数。 */
const UPSTREAM_PAGE_SIZE = 50
/** 同一批并发请求的页数：太多会被上游限流，太少又拖长生成时间。 */
const FETCH_BATCH_SIZE = 5
/** 头像回查的并发数。 */
const HYDRATE_CONCURRENCY = 6

/** 令牌无效或过期（401）。 */
export class WallUnauthorizedError extends Error {}
/** 令牌缺少 read:economy（403 insufficient_scope）。 */
export class WallScopeError extends Error {}
/** 上游不可达或返回异常。 */
export class WallUnavailableError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message)
  }
}

interface ApiEnvelope<T> {
  c: number
  m?: string
  code?: string
  d?: T
}

interface RawTransactionPage {
  items?: unknown
  total?: unknown
  total_pages?: unknown
}

interface RawUser {
  id?: unknown
  username?: unknown
  avatar_url?: unknown
}

interface KnownUser {
  id: string | null
  username: string | null
  avatarUrl: string | null
}

export interface SelfIdentity {
  id?: string
  username?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function readUser(value: unknown): KnownUser | null {
  if (!isRecord(value)) return null
  const raw = value as RawUser
  const id = asString(raw.id)
  const username = asString(raw.username)
  if (id === null && username === null) return null
  return { id, username, avatarUrl: asString(raw.avatar_url) }
}

function sameUser(user: KnownUser, self: SelfIdentity): boolean {
  if (user.id !== null && self.id !== undefined && user.id === self.id) return true
  return (
    user.username !== null &&
    self.username !== undefined &&
    user.username.toLowerCase() === self.username.toLowerCase()
  )
}

function unavailableMessage(status: number, upstream?: string): string {
  if (status === 404) return '2libra 金币流水暂不可用'
  if (status === 429) return '2libra 接口调用过于频繁，请稍后重试'
  if (status >= 500) return '2libra 服务暂时不可用，请稍后重试'
  return upstream ?? `2libra 金币流水获取失败（HTTP ${status}）`
}

interface TransactionPage {
  items: unknown[]
  total: number
  totalPages: number
}

async function fetchTransactionsPage(
  accessToken: string,
  page: number,
  reason = 'receive_reward',
): Promise<TransactionPage> {
  let response: Response
  try {
    response = await fetch(
      `${API_BASE}/me/coins/transactions?reason=${encodeURIComponent(reason)}&page=${page}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    )
  } catch {
    throw new WallUnavailableError('无法连接 2libra 开放 API')
  }
  const envelope = (await response.json().catch(() => null)) as ApiEnvelope<RawTransactionPage> | null
  if (response.status === 401) throw new WallUnauthorizedError('2libra 登录态已过期')
  if (response.status === 403) {
    if (envelope?.code === 'insufficient_scope') {
      throw new WallScopeError('2libra 授权缺少读取金币流水的权限')
    }
    throw new WallUnavailableError(envelope?.m ?? '2libra 拒绝读取金币流水', 403)
  }
  if (!response.ok) {
    throw new WallUnavailableError(unavailableMessage(response.status, envelope?.m), response.status)
  }
  const data = envelope?.d
  if (envelope === null || envelope.c !== 0 || !isRecord(data) || !Array.isArray(data.items)) {
    throw new WallUnavailableError('2libra 金币流水格式异常', response.status)
  }
  const total = asNumber(data.total) ?? data.items.length
  const totalPages =
    asNumber(data.total_pages) ?? Math.max(1, Math.ceil(total / UPSTREAM_PAGE_SIZE))
  return {
    items: data.items,
    total: Math.max(0, total),
    totalPages: Math.max(1, Math.trunc(totalPages)),
  }
}

export interface ScanOptions {
  /** 用于排除「自己打赏自己」的流水。 */
  self: SelfIdentity
  /** 最多扫描的流水页数。 */
  maxPages: number
  onPage?: (info: { page: number; totalPages: number; sponsors: number }) => void
}

export interface ScanResult {
  sponsors: WallSponsor[]
  stats: WallStats
}

/** 扫完（或扫到上限为止）「收到的打赏」流水并聚合。 */
export async function scanSponsors(
  accessToken: string,
  { self, maxPages, onPage }: ScanOptions,
): Promise<ScanResult> {
  const first = await fetchTransactionsPage(accessToken, 1)
  const totalPages = first.totalPages
  const endPage = Math.min(totalPages, Math.max(1, maxPages))

  const people = new Map<string, WallSponsor>()
  const seen = new Set<string>()
  let totalCoins = 0
  let skippedSelf = 0

  const absorb = (items: unknown[]): void => {
    for (const item of items) {
      if (!isRecord(item)) continue
      const id = asString(item.id)
      // 翻页期间新增流水会把后面的记录往后挤，用 id 去重避免同一笔算两次
      if (id !== null) {
        if (seen.has(id)) continue
        seen.add(id)
      }
      if (asString(item.reason) !== 'receive_reward') continue
      const amount = asNumber(item.amount)
      if (amount === null || amount <= 0) continue

      const person = readUser(item.from_user) ?? readUser(item.reward_user)
      if (person === null) continue
      if (sameUser(person, self)) {
        skippedSelf += 1
        continue
      }

      totalCoins += amount
      const key = person.id ?? person.username
      if (key === null) continue
      const createdAt = asString(item.created_at)
      const existing = people.get(key)
      if (existing === undefined) {
        people.set(key, {
          id: person.id,
          username: person.username,
          avatarUrl: person.avatarUrl,
          coins: amount,
          count: 1,
          lastAt: createdAt,
        })
        continue
      }
      existing.coins += amount
      existing.count += 1
      existing.avatarUrl ??= person.avatarUrl
      if (createdAt !== null) {
        if (existing.lastAt === null || Date.parse(createdAt) > Date.parse(existing.lastAt)) {
          existing.lastAt = createdAt
        }
      }
    }
  }

  absorb(first.items)
  onPage?.({ page: 1, totalPages: endPage, sponsors: people.size })

  const remaining: number[] = []
  for (let page = 2; page <= endPage; page += 1) remaining.push(page)
  for (let index = 0; index < remaining.length; index += FETCH_BATCH_SIZE) {
    const batch = remaining.slice(index, index + FETCH_BATCH_SIZE)
    const pages = await Promise.all(batch.map((page) => fetchTransactionsPage(accessToken, page)))
    pages.forEach((page) => absorb(page.items))
    const lastPage = batch[batch.length - 1] ?? 1
    onPage?.({ page: lastPage, totalPages: endPage, sponsors: people.size })
  }

  const sponsors = [...people.values()].sort(
    (a, b) =>
      b.coins - a.coins ||
      b.count - a.count ||
      Date.parse(b.lastAt ?? '') - Date.parse(a.lastAt ?? ''),
  )

  return {
    sponsors,
    stats: {
      totalCoins,
      totalTransactions: first.total,
      scannedPages: endPage,
      totalPages,
      truncated: endPage < totalPages,
      skippedSelf,
    },
  }
}

/**
 * 用公开的用户主页接口把头像补成「当前真实头像」。
 *
 * 流水里的 `from_user.avatar_url` 是打赏发生时的快照，用户之后换过头像就是旧的，
 * 个别流水里还会整个缺失。`GET /v1/users/:name` 匿名可读，返回当前值，
 * 因此对要展示的人各查一次，查不到再退回流水快照。
 */
export async function hydrateAvatars(
  sponsors: WallSponsor[],
  accessToken: string,
  concurrency = HYDRATE_CONCURRENCY,
): Promise<{ checked: number; updated: number; failed: number }> {
  const queue = sponsors.filter((sponsor) => sponsor.username !== null)
  const checked = queue.length
  let updated = 0
  let failed = 0

  const fetchProfile = async (
    username: string,
    anonymous = false,
  ): Promise<Record<string, unknown> | null> => {
    let response: Response
    try {
      response = await fetch(`${API_BASE}/users/${encodeURIComponent(username)}`, {
        // 读端点匿名也能用：令牌万一失效就退回匿名再试一次，别让整面墙掉成占位图
        headers: anonymous ? {} : { Authorization: `Bearer ${accessToken}` },
      })
    } catch {
      return null
    }
    if (response.status === 401 && !anonymous) return fetchProfile(username, true)
    if (!response.ok) return null
    const payload = (await response.json().catch(() => null)) as ApiEnvelope<unknown> | null
    return payload?.c === 0 && isRecord(payload.d) ? payload.d : null
  }

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (;;) {
      const sponsor = queue.shift()
      if (sponsor === undefined) return
      const username = sponsor.username
      if (username === null) continue
      const profile = await fetchProfile(username)
      if (profile === null) {
        failed += 1
        continue
      }
      const avatarUrl = asString(profile.avatar_url)
      if (avatarUrl !== null && avatarUrl !== sponsor.avatarUrl) {
        sponsor.avatarUrl = avatarUrl
        updated += 1
      }
      // 用户主页里的 username 是权威写法（大小写可能与流水快照不同）
      const canonical = asString(profile.username)
      if (canonical !== null) sponsor.username = canonical
    }
  })
  await Promise.all(workers)

  return { checked, updated, failed }
}
