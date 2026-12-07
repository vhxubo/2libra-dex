/**
 * 打赏（金币流水 reason=send_reward）聚合。
 *
 * 开放 API 没有「打赏列表 / 打赏聚合」端点，只能按 50 条一页翻 `GET /v1/me/coins/transactions`。
 * 为避开 Worker 子请求上限，一次调用只扫描一段连续页码（默认 40 页 = 2000 笔），
 * 由前端按 `nextPage` 续拉并按「按 key 合并 + 重排取前 N」拼出完整结果。
 */

const API_BASE = 'https://2libra.com/api/v1'
/** 上游流水页大小固定 50，且没有 limit 参数。 */
const UPSTREAM_PAGE_SIZE = 50
/** 单次 Worker 调用最多扫描的流水页数：40 页 = 2000 笔，留在免费版 50 次子请求限制内。 */
export const REWARD_PAGES_PER_CHUNK = 40
/** 同一批并发请求的页数，兼顾速度与上游限流。 */
const FETCH_BATCH_SIZE = 5
/** 每个榜单返回的条数；前端只展示前 5，留出合并余量。 */
const TOP_LIST_SIZE = 10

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
  /** 站内路径，拼上 https://2libra.com 即可打开。 */
  path: string | null
  /** 帖子标题；评论打赏时通常也是所属帖子的标题。 */
  title: string | null
  /** 评论摘录，帖子打赏为 null。 */
  excerpt: string | null
  kind: RewardTargetKind
  count: number
  coins: number
}

export interface RewardStatsChunk {
  /** 本段起始页码（从 1 开始）。 */
  page: number
  /** 下一段起始页码；null 表示已扫描完。 */
  nextPage: number | null
  totalPages: number
  /** 上游返回的 send_reward 总笔数（精确值，不受分页影响）。 */
  totalCount: number
  scannedCount: number
  scannedCoins: number
  firstAt: string | null
  lastAt: string | null
  byKind: RewardKindSummary[]
  topRecipients: RewardRecipient[]
  topTargets: RewardTarget[]
}

/** 令牌无效或过期（401），调用方应刷新令牌后重试。 */
export class RewardStatsUnauthorizedError extends Error {}

/** 令牌有效但缺少 read:economy（403 insufficient_scope），需要重新授权。 */
export class RewardStatsScopeError extends Error {}

/** 上游不可达或返回异常；status 为上游 HTTP 状态（0 表示网络层失败）。 */
export class RewardStatsUnavailableError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly code?: string,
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

interface RawTransaction {
  id?: unknown
  amount?: unknown
  reason?: unknown
  relate_title?: unknown
  relate_path?: unknown
  relate_comment?: unknown
  created_at?: unknown
  reward_user?: unknown
  from_user?: unknown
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

interface SelfIdentity {
  id?: string
  username?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** 评论摘录可能很长，只保留可展示的一段，避免把整条评论塞进聚合结果。 */
function asExcerpt(value: unknown): string | null {
  const text = asString(value)
  if (text === null) return null
  return text.length > 120 ? `${text.slice(0, 120)}…` : text
}

/** 只接受站内相对路径，前端会拼上 https://2libra.com 打开。 */
function asSitePath(value: unknown): string | null {
  const path = asString(value)
  return path !== null && path.startsWith('/') && !path.startsWith('//') ? path : null
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function unavailableMessage(status: number, upstream?: string): string {
  if (status === 404) return '2libra 金币流水暂不可用'
  if (status === 429) return '2libra 接口调用过于频繁，请稍后重试'
  if (status >= 500) return '2libra 服务暂时不可用，请稍后重试'
  return upstream ?? `2libra 金币流水获取失败（HTTP ${status}）`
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

/**
 * 流水本身不带打赏类型，只能从落点推断：
 * 评论打赏会带 `relate_comment`（或路径里的 commentId 锚点），文章/RSS 走独立路径前缀。
 */
export function classifyReward(
  path: string | null,
  comment: string | null,
  title: string | null,
): RewardTargetKind {
  if (comment !== null) return 'comment'
  if (path !== null) {
    if (/(?:[?&#]commentId=|#comment|^\/comment\/)/i.test(path)) return 'comment'
    if (/^\/(?:rss|article|blog)\b/i.test(path)) return 'rss_article'
    if (/^\/(?:post|topic)\//i.test(path)) return 'post'
    return 'other'
  }
  return title !== null ? 'post' : 'other'
}

export interface RewardAccumulator {
  count: number
  coins: number
  kinds: Map<RewardTargetKind, { count: number; coins: number }>
  recipients: Map<string, RewardRecipient>
  targets: Map<string, RewardTarget>
  firstAt: string | null
  lastAt: string | null
}

export function createRewardAccumulator(): RewardAccumulator {
  return {
    count: 0,
    coins: 0,
    kinds: new Map(),
    recipients: new Map(),
    targets: new Map(),
    firstAt: null,
    lastAt: null,
  }
}

function trackTime(accumulator: RewardAccumulator, createdAt: string | null): void {
  if (createdAt === null) return
  const time = Date.parse(createdAt)
  if (Number.isNaN(time)) return
  const first = accumulator.firstAt === null ? Number.NaN : Date.parse(accumulator.firstAt)
  const last = accumulator.lastAt === null ? Number.NaN : Date.parse(accumulator.lastAt)
  if (Number.isNaN(first) || time < first) accumulator.firstAt = createdAt
  if (Number.isNaN(last) || time > last) accumulator.lastAt = createdAt
}

/** 把一页流水累加进聚合结果；非 send_reward、金额非负或字段异常的记录直接跳过。 */
export function accumulateReward(
  accumulator: RewardAccumulator,
  raw: unknown,
  self: SelfIdentity,
): void {
  if (!isRecord(raw)) return
  const item = raw as RawTransaction
  const reason = asString(item.reason)
  if (reason !== null && reason !== 'send_reward') return
  const amount = asFiniteNumber(item.amount)
  // send_reward 一定是支出（负数）；正数/0 不属于打赏，避免把其它流水算进来。
  if (amount === null || amount >= 0) return
  const coins = -amount

  accumulator.count += 1
  accumulator.coins += coins

  const path = asSitePath(item.relate_path)
  const title = asString(item.relate_title)
  const excerpt = asExcerpt(item.relate_comment)
  const kind = classifyReward(path, excerpt, title)

  const kindEntry = accumulator.kinds.get(kind) ?? { count: 0, coins: 0 }
  kindEntry.count += 1
  kindEntry.coins += coins
  accumulator.kinds.set(kind, kindEntry)

  // reward_user 是打赏落点的用户；万一下发的是「自己」，宁可归入未标注也不要把自己算成被打赏对象。
  let recipient = readUser(item.reward_user)
  if (recipient !== null && sameUser(recipient, self)) recipient = null
  if (recipient === null) {
    const from = readUser(item.from_user)
    if (from !== null && !sameUser(from, self)) recipient = from
  }
  const recipientKey =
    recipient === null ? '__unknown__' : (recipient.id ?? recipient.username ?? '__unknown__')
  const recipientEntry = accumulator.recipients.get(recipientKey)
  if (recipientEntry === undefined) {
    accumulator.recipients.set(recipientKey, {
      id: recipient?.id ?? null,
      username: recipient?.username ?? null,
      avatarUrl: recipient?.avatarUrl ?? null,
      count: 1,
      coins,
    })
  } else {
    recipientEntry.count += 1
    recipientEntry.coins += coins
  }

  const targetKey = path ?? (title === null ? '__unknown__' : `title:${title}`)
  const targetEntry = accumulator.targets.get(targetKey)
  if (targetEntry === undefined) {
    accumulator.targets.set(targetKey, { path, title, excerpt, kind, count: 1, coins })
  } else {
    targetEntry.count += 1
    targetEntry.coins += coins
    // 同一落点多次打赏时补全第一次缺失的标题 / 摘录
    if (targetEntry.title === null) targetEntry.title = title
    if (targetEntry.excerpt === null) targetEntry.excerpt = excerpt
  }

  trackTime(accumulator, asString(item.created_at))
}

function sortByCoins<T extends { coins: number; count: number }>(items: T[]): T[] {
  return items.sort((a, b) => b.coins - a.coins || b.count - a.count)
}

function summarize(
  accumulator: RewardAccumulator,
  meta: {
    page: number
    nextPage: number | null
    totalPages: number
    totalCount: number
  },
): RewardStatsChunk {
  const byKind = [...accumulator.kinds.entries()]
    .map(([kind, value]) => ({ kind, count: value.count, coins: value.coins }))
    .sort((a, b) => b.coins - a.coins || b.count - a.count)

  const topRecipients = sortByCoins([...accumulator.recipients.values()])
    .slice(0, TOP_LIST_SIZE)
    .map((recipient) => ({ ...recipient }))

  const topTargets = sortByCoins([...accumulator.targets.values()])
    .slice(0, TOP_LIST_SIZE)
    .map((target) => ({ ...target }))

  return {
    ...meta,
    scannedCount: accumulator.count,
    scannedCoins: accumulator.coins,
    firstAt: accumulator.firstAt,
    lastAt: accumulator.lastAt,
    byKind,
    topRecipients,
    topTargets,
  }
}

interface TransactionPage {
  items: unknown[]
  total: number
  totalPages: number
}

async function fetchTransactionsPage(
  accessToken: string,
  page: number,
): Promise<TransactionPage> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/me/coins/transactions?reason=send_reward&page=${page}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  } catch {
    throw new RewardStatsUnavailableError('无法连接 2libra 开放 API')
  }
  const envelope = (await response.json().catch(() => null)) as ApiEnvelope<RawTransactionPage> | null
  if (response.status === 401) throw new RewardStatsUnauthorizedError('2libra 登录态已过期')
  if (response.status === 403) {
    if (envelope?.code === 'insufficient_scope') {
      throw new RewardStatsScopeError('2libra 授权缺少读取金币流水的权限')
    }
    throw new RewardStatsUnavailableError(
      envelope?.m ?? '2libra 拒绝读取金币流水',
      403,
      envelope?.code,
    )
  }
  if (!response.ok) {
    throw new RewardStatsUnavailableError(
      unavailableMessage(response.status, envelope?.m),
      response.status,
      envelope?.code,
    )
  }
  const data = envelope?.d
  if (envelope === null || envelope.c !== 0 || !isRecord(data) || !Array.isArray(data.items)) {
    throw new RewardStatsUnavailableError('2libra 金币流水格式异常', response.status, envelope?.code)
  }
  const total = asFiniteNumber(data.total) ?? data.items.length
  const totalPages =
    asFiniteNumber(data.total_pages) ?? Math.max(1, Math.ceil(total / UPSTREAM_PAGE_SIZE))
  return {
    items: data.items,
    total: Math.max(0, total),
    totalPages: Math.max(1, totalPages),
  }
}

/**
 * 扫描从 startPage 开始的一段连续流水页并聚合。
 * `self` 用于把「自己」从打赏对象里排除（兜底使用 from_user 时避免把自己算成收款人）。
 */
export async function fetchRewardStatsChunk(
  accessToken: string,
  startPage = 1,
  self: SelfIdentity = {},
): Promise<RewardStatsChunk> {
  const first = await fetchTransactionsPage(accessToken, startPage)
  const totalPages = first.totalPages
  const endPage = Math.min(totalPages, startPage + REWARD_PAGES_PER_CHUNK - 1)
  const accumulator = createRewardAccumulator()
  first.items.forEach((item) => accumulateReward(accumulator, item, self))

  const remaining: number[] = []
  for (let page = startPage + 1; page <= endPage; page += 1) remaining.push(page)
  for (let index = 0; index < remaining.length; index += FETCH_BATCH_SIZE) {
    const batch = remaining.slice(index, index + FETCH_BATCH_SIZE)
    const pages = await Promise.all(batch.map((page) => fetchTransactionsPage(accessToken, page)))
    pages.forEach((page) => page.items.forEach((item) => accumulateReward(accumulator, item, self)))
  }

  return summarize(accumulator, {
    page: startPage,
    nextPage: endPage < totalPages ? endPage + 1 : null,
    totalPages,
    totalCount: first.total,
  })
}
