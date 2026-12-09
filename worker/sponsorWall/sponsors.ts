/**
 * 赞助墙数据：翻 `GET /v1/me/notifications?type=get_reward` 的通知，
 * 按打赏人聚合金币与次数。
 *
 * 相比金币流水（`/v1/me/coins/transactions?reason=receive_reward`）的两点好处：
 * 1. 通知里的 `from_user.avatar_url` 就是当前头像，不用再对每个人查一次 `/v1/users/:name`，
 *    单次生成的子请求从「页数 + 2 × 人数」降到「页数 + 人数」；
 * 2. `total_pages` 直接可读，翻页边界不靠猜。
 *
 * 通知接口要求 `read:me` scope（流水要求 `read:economy`），见 README 的授权说明。
 */
import type { WallSponsor, WallStats } from './types'

const API_BASE = 'https://2libra.com/api/v1'
/** 通知接口的页大小上限就是 50。 */
const UPSTREAM_PAGE_SIZE = 50
/** 同一批并发请求的页数：太多会被上游限流，太少又拖长生成时间。 */
const FETCH_BATCH_SIZE = 5
/** 只取打赏通知，值固定。 */
const NOTIFICATION_TYPE = 'get_reward'

/** 令牌无效或过期（401）。 */
export class WallUnauthorizedError extends Error {}
/** 令牌缺少 read:me（403 insufficient_scope）。 */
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

interface RawNotificationPage {
  list?: unknown
  total?: unknown
  total_pages?: unknown
}

interface RawNotification {
  id?: unknown
  type?: unknown
  from_user_id?: unknown
  from_user?: unknown
  payload?: unknown
  created_at?: unknown
}

interface RawUser {
  id?: unknown
  username?: unknown
  avatar_url?: unknown
  is_pro?: unknown
}

interface RawPayload {
  amount?: unknown
  alias_username?: unknown
  alias_avatar_url?: unknown
  alias_is_pro?: unknown
}

interface KnownUser {
  id: string | null
  username: string | null
  avatarUrl: string | null
  isPro: boolean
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
  return { id, username, avatarUrl: asString(raw.avatar_url), isPro: raw.is_pro === true }
}

/**
 * 分身通知的 `from_user` 是 null，名字与头像只在 `payload.alias_*` 里；
 * 两者都取不到时退回 `from_user_id`，名字显示为「匿名」。
 */
function readSponsor(notification: RawNotification): KnownUser | null {
  const direct = readUser(notification.from_user)
  if (direct !== null) return direct
  const payload = isRecord(notification.payload) ? (notification.payload as RawPayload) : null
  const username = asString(payload?.alias_username)
  const avatarUrl = asString(payload?.alias_avatar_url)
  if (username === null && avatarUrl === null) return null
  return {
    id: asString(notification.from_user_id),
    username,
    avatarUrl,
    isPro: payload?.alias_is_pro === true,
  }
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
  if (status === 404) return '2libra 打赏通知暂不可用'
  if (status === 429) return '2libra 接口调用过于频繁，请稍后重试'
  if (status >= 500) return '2libra 服务暂时不可用，请稍后重试'
  return upstream ?? `2libra 打赏通知获取失败（HTTP ${status}）`
}

interface NotificationPage {
  list: unknown[]
  total: number
  totalPages: number
}

async function fetchNotificationsPage(
  accessToken: string,
  page: number,
): Promise<NotificationPage> {
  let response: Response
  try {
    response = await fetch(
      `${API_BASE}/me/notifications?page=${page}&limit=${UPSTREAM_PAGE_SIZE}&type=${NOTIFICATION_TYPE}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    )
  } catch {
    throw new WallUnavailableError('无法连接 2libra 开放 API')
  }
  const envelope = (await response.json().catch(() => null)) as ApiEnvelope<RawNotificationPage> | null
  if (response.status === 401) throw new WallUnauthorizedError('2libra 登录态已过期')
  if (response.status === 403) {
    if (envelope?.code === 'insufficient_scope') {
      throw new WallScopeError('2libra 授权缺少读取通知的权限')
    }
    throw new WallUnavailableError(envelope?.m ?? '2libra 拒绝读取打赏通知', 403)
  }
  if (!response.ok) {
    throw new WallUnavailableError(unavailableMessage(response.status, envelope?.m), response.status)
  }
  const data = envelope?.d
  // 通知列表的字段名是 `list`（不是 `items`），这里两种都认，免得上游调整就整面墙 502
  const list = data?.list ?? (data as { items?: unknown } | undefined)?.items
  if (envelope === null || envelope.c !== 0 || !isRecord(data) || !Array.isArray(list)) {
    throw new WallUnavailableError('2libra 打赏通知格式异常', response.status)
  }
  const total = asNumber(data.total) ?? list.length
  const totalPages =
    asNumber(data.total_pages) ?? Math.max(1, Math.ceil(total / UPSTREAM_PAGE_SIZE))
  return {
    list,
    total: Math.max(0, total),
    totalPages: Math.max(1, Math.trunc(totalPages)),
  }
}

export interface ScanOptions {
  /** 用于排除「自己打赏自己」的通知。 */
  self: SelfIdentity
  /** 最多扫描的页数。 */
  maxPages: number
  onPage?: (info: { page: number; totalPages: number; sponsors: number }) => void
}

export interface ScanResult {
  sponsors: WallSponsor[]
  stats: WallStats
}

/** 扫完（或扫到上限为止）「收到的打赏」通知并聚合。 */
export async function scanSponsors(
  accessToken: string,
  { self, maxPages, onPage }: ScanOptions,
): Promise<ScanResult> {
  const first = await fetchNotificationsPage(accessToken, 1)
  const totalPages = first.totalPages
  const endPage = Math.min(totalPages, Math.max(1, maxPages))

  const people = new Map<string, WallSponsor>()
  const seen = new Set<string>()
  let totalCoins = 0
  let skippedSelf = 0

  const absorb = (list: unknown[]): void => {
    for (const item of list) {
      if (!isRecord(item)) continue
      const notification = item as RawNotification
      const id = asString(notification.id)
      // 翻页期间新增通知会把后面的记录往后挤，用 id 去重避免同一笔算两次
      if (id !== null) {
        if (seen.has(id)) continue
        seen.add(id)
      }
      // type 已在查询串里固定，这里再挡一次，避免上游忽略参数时混进别的通知
      if (asString(notification.type) !== NOTIFICATION_TYPE) continue
      const payload = isRecord(notification.payload)
        ? (notification.payload as RawPayload)
        : null
      const amount = asNumber(payload?.amount)
      if (amount === null || amount <= 0) continue

      const person = readSponsor(notification)
      if (person === null) continue
      if (sameUser(person, self)) {
        skippedSelf += 1
        continue
      }

      totalCoins += amount
      const key = person.id ?? person.username
      if (key === null) continue
      const createdAt = asString(notification.created_at)
      const existing = people.get(key)
      if (existing === undefined) {
        people.set(key, {
          id: person.id,
          username: person.username,
          avatarUrl: person.avatarUrl,
          isPro: person.isPro,
          coins: amount,
          count: 1,
          lastAt: createdAt,
        })
        continue
      }
      existing.coins += amount
      existing.count += 1
      // 旧通知里的头像可能是打赏那一刻的快照，遇到更新的就覆盖
      existing.avatarUrl ??= person.avatarUrl
      // Pro 状态取任一条通知里的最新值，不因旧记录为 false 而丢失
      if (person.isPro) existing.isPro = true
      if (createdAt !== null) {
        if (existing.lastAt === null || Date.parse(createdAt) > Date.parse(existing.lastAt)) {
          existing.lastAt = createdAt
        }
      }
    }
  }

  absorb(first.list)
  onPage?.({ page: 1, totalPages: endPage, sponsors: people.size })

  const remaining: number[] = []
  for (let page = 2; page <= endPage; page += 1) remaining.push(page)
  for (let index = 0; index < remaining.length; index += FETCH_BATCH_SIZE) {
    const batch = remaining.slice(index, index + FETCH_BATCH_SIZE)
    const pages = await Promise.all(batch.map((page) => fetchNotificationsPage(accessToken, page)))
    pages.forEach((page) => absorb(page.list))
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
