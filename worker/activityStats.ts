/**
 * 互动数据聚合：打赏支出（send_reward）、收到打赏（通知 `type=get_reward`）、
 * 发出表情（send_reaction）、收到表情（get_reaction）。
 *
 * 数据源分两条：
 * - 打赏支出与表情方向仍按 50 条一页翻 `GET /v1/me/coins/transactions`（`reason=` 过滤）；
 * - **收到打赏改读 `GET /v1/me/notifications?type=get_reward`**：通知里直接带打赏人
 *   当前头像、帖子标题、评论摘录与落点路径，不用再翻流水 + 逐人回查主页，
 *   与赞助墙口径完全一致（同一个接口、同一套聚合）。
 *   代价是 scope 从 `read:economy` 换成 `read:me`，前端授权时要一起申请。
 *
 * 为避开 Worker 子请求上限，一次调用只扫描一段连续页码（默认 40 页 = 2000 条），
 * 由前端按 `nextPage` 续拉并按「按 key 合并 + 重排」拼出完整结果。
 *
 * 每段返回的榜单条数上限（CHUNK_LIST_LIMIT）刻意取得比展示条数大得多：
 * 跨段合并要在前端做，若这里只给前 10，同一对象分散在多段时每段都进不了前 10，
 * 合计却可能是第一，合并结果就会漏掉它。
 */

const API_BASE = 'https://2libra.com/api/v1'
/** 上游流水页大小固定 50，且没有 limit 参数；通知接口的 limit 上限也是 50。 */
const UPSTREAM_PAGE_SIZE = 50
/** 收到打赏走通知接口，type 固定。 */
const NOTIFICATION_TYPE = 'get_reward'
/** 单次 Worker 调用最多扫描的流水页数：40 页 = 2000 笔，留在免费版 50 次子请求限制内。 */
export const ACTIVITY_PAGES_PER_CHUNK = 40
/** 同一批并发请求的页数，兼顾速度与上游限流。 */
const FETCH_BATCH_SIZE = 5
/** 每段每个榜单返回的条数；前端展示前 5，跨段合并后仍有足够余量。 */
export const CHUNK_LIST_LIMIT = 300

export type ActivityType = 'reward' | 'reward_in' | 'reaction_out' | 'reaction_in'
export type ReactionKind = 'heart' | 'link' | 'other'
export type RewardTargetKind = 'post' | 'comment' | 'rss_article' | 'other'

export interface ActivityKindSummary {
  kind: RewardTargetKind
  count: number
  coins: number
}

/** 表情构成；heart / link 归并成固定类型，other 保留上游原值（仅用于识别失败时的提示）。 */
export interface ActivityEmojiSummary {
  kind: ReactionKind
  emoji: string | null
  count: number
}

export interface ActivityPerson {
  id: string | null
  username: string | null
  avatarUrl: string | null
  /** 2Libra Pro 标识，用来在头像右下角叠加官方 Pro 徽标。 */
  isPro?: boolean
  count: number
  coins: number
}

export interface ActivityTarget {
  /** 站内路径，拼上 https://2libra.com 即可打开。 */
  path: string | null
  /** 帖子标题；评论互动时通常也是所属帖子的标题。 */
  title: string | null
  /** 评论摘录，帖子互动为 null。 */
  excerpt: string | null
  kind: RewardTargetKind
  count: number
  coins: number
}

export interface ActivityStatsChunk {
  type: ActivityType
  /** 本段起始页码（从 1 开始）。 */
  page: number
  /** 下一段起始页码；null 表示已扫描完。 */
  nextPage: number | null
  totalPages: number
  /** 上游该数据源的总条数（流水笔数 / 打赏通知条数，不受分页影响）。 */
  totalCount: number
  /** 命中表情筛选的笔数。 */
  scannedCount: number
  /** 本段扫到的全部笔数（不受表情筛选影响），用于前端算进度。 */
  scannedAll: number
  /** 命中部分的金额合计（取绝对值：打赏支出 / 表情花费 / 表情收入）。 */
  scannedCoins: number
  firstAt: string | null
  lastAt: string | null
  byKind: ActivityKindSummary[]
  /** 本段扫到的全部表情构成（不受表情筛选影响），只用于「识别不出目标表情」的提示。 */
  byEmoji: ActivityEmojiSummary[]
  topRecipients: ActivityPerson[]
  topTargets: ActivityTarget[]
}

/** 令牌无效或过期（401），调用方应刷新令牌后重试。 */
export class ActivityStatsUnauthorizedError extends Error {}

/**
 * 令牌缺少所需 scope（403 insufficient_scope），需要重新授权。
 * 打赏支出 / 表情需要 `read:economy`，收到的打赏需要 `read:me`。
 */
export class ActivityStatsScopeError extends Error {
  constructor(
    message: string,
    readonly requiredScope = 'read:economy',
  ) {
    super(message)
  }
}

/** 上游不可达或返回异常；status 为上游 HTTP 状态（0 表示网络层失败）。 */
export class ActivityStatsUnavailableError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly code?: string,
  ) {
    super(message)
  }
}

/** 流水 reason 与活动类型的对应关系。 */
const REASON_BY_TYPE: Readonly<Record<ActivityType, string>> = {
  reward: 'send_reward',
  reward_in: 'receive_reward',
  reaction_out: 'send_reaction',
  reaction_in: 'get_reaction',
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

interface RawNotificationPage {
  /** 通知列表的字段名是 `list`，不是 `items`。 */
  list?: unknown
  items?: unknown
  total?: unknown
  total_pages?: unknown
}

interface RawNotification {
  id?: unknown
  type?: unknown
  from_user?: unknown
  from_user_id?: unknown
  payload?: unknown
  created_at?: unknown
}

interface RawNotificationPayload {
  amount?: unknown
  path?: unknown
  postTitle?: unknown
  commentText?: unknown
  rewardType?: unknown
  /** 分身通知的 `from_user` 是 null，名字与头像只在这里。 */
  alias_username?: unknown
  alias_avatar_url?: unknown
  alias_is_pro?: unknown
}

interface RawTransaction {
  id?: unknown
  amount?: unknown
  reason?: unknown
  relate_title?: unknown
  relate_path?: unknown
  relate_comment?: unknown
  emoji?: unknown
  created_at?: unknown
  /** 打赏人：收到的打赏里就是给我打赏的人。 */
  reward_user?: unknown
  /** 触发方：收到表情、收到打赏时是对方。 */
  from_user?: unknown
}

interface RawUser {
  id?: unknown
  username?: unknown
  avatar_url?: unknown
  is_pro?: unknown
}

interface KnownUser {
  id: string | null
  username: string | null
  avatarUrl: string | null
  isPro: boolean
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

function unavailableMessage(what: string, status: number, upstream?: string): string {
  if (status === 404) return `2libra ${what}暂不可用`
  if (status === 429) return '2libra 接口调用过于频繁，请稍后重试'
  if (status >= 500) return '2libra 服务暂时不可用，请稍后重试'
  return upstream ?? `2libra ${what}获取失败（HTTP ${status}）`
}

function readUser(value: unknown): KnownUser | null {
  if (!isRecord(value)) return null
  const raw = value as RawUser
  const id = asString(raw.id)
  const username = asString(raw.username)
  if (id === null && username === null) return null
  return { id, username, avatarUrl: asString(raw.avatar_url), isPro: raw.is_pro === true }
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
 * 表情口径：个人常量把表态分成 heart（❤️）与 link（👍）两类，
 * 但流水里的 `emoji` 可能是 unicode 字符、也可能是 `:code:` 短码，统一按别名归并。
 */
const HEART_ALIASES = new Set(['heart', 'red_heart', 'love', '❤', '❤️', '♥', '♥️'])
const LINK_ALIASES = new Set([
  'link',
  'thumbsup',
  'thumbs_up',
  '+1',
  'good',
  'good_point',
  'point',
  'agree',
  'like',
  '👍',
  '👍🏻',
  '👍🏼',
  '👍🏽',
  '👍🏾',
  '👍🏿',
])

/** 归一化表情：去空白、去 `:` 包裹、转小写；`❤️` 这类带变体选择符的去掉 VS16。 */
function normalizeEmoji(value: string): string {
  return value
    .trim()
    .replace(/^:|:$/g, '')
    .replace(/\uFE0F/g, '')
    .toLowerCase()
}

/** 把上游表情值归类成 heart / link / other。 */
export function classifyReactionEmoji(emoji: string | null): ReactionKind {
  if (emoji === null) return 'other'
  const key = normalizeEmoji(emoji)
  if (HEART_ALIASES.has(key)) return 'heart'
  if (LINK_ALIASES.has(key)) return 'link'
  return 'other'
}

/**
 * 流水本身不带互动类型，只能从落点推断：
 * 评论互动会带 `relate_comment`（或路径里的 commentId 锚点），文章/RSS 走独立路径前缀。
 */
export function classifyTarget(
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

export interface ActivityAccumulator {
  /** 扫到的全部记录数（含未命中表情筛选的）。 */
  scannedAll: number
  count: number
  coins: number
  kinds: Map<RewardTargetKind, { count: number; coins: number }>
  emojis: Map<string, ActivityEmojiSummary>
  people: Map<string, ActivityPerson>
  targets: Map<string, ActivityTarget>
  firstAt: string | null
  lastAt: string | null
}

export function createActivityAccumulator(): ActivityAccumulator {
  return {
    scannedAll: 0,
    count: 0,
    coins: 0,
    kinds: new Map(),
    emojis: new Map(),
    people: new Map(),
    targets: new Map(),
    firstAt: null,
    lastAt: null,
  }
}

function trackTime(accumulator: ActivityAccumulator, createdAt: string | null): void {
  if (createdAt === null) return
  const time = Date.parse(createdAt)
  if (Number.isNaN(time)) return
  const first = accumulator.firstAt === null ? Number.NaN : Date.parse(accumulator.firstAt)
  const last = accumulator.lastAt === null ? Number.NaN : Date.parse(accumulator.lastAt)
  if (Number.isNaN(first) || time < first) accumulator.firstAt = createdAt
  if (Number.isNaN(last) || time > last) accumulator.lastAt = createdAt
}

/**
 * 把一页流水累加进聚合结果。
 * 打赏只认支出（负数）；表情流水不按金额方向过滤 —— 发出是支出、收到是收入，
 * 金额都按绝对值计入「金币」，避免把 0 金币的表情互动丢掉。
 */
export function accumulateActivity(
  accumulator: ActivityAccumulator,
  raw: unknown,
  type: ActivityType,
  self: SelfIdentity,
  emojiFilter: ReactionKind | null = null,
): void {
  if (!isRecord(raw)) return
  const item = raw as RawTransaction
  const reason = asString(item.reason)
  if (reason !== null && reason !== REASON_BY_TYPE[type]) return
  const amount = asFiniteNumber(item.amount)
  if (amount === null) return
  // 打赏支出记负数、收入记正数；方向不对的记录（退款、冲正等）不计入统计
  if (type === 'reward' && amount >= 0) return
  if (type === 'reward_in' && amount <= 0) return
  const coins = Math.abs(amount)
  accumulator.scannedAll += 1

  // 表情构成不受筛选影响：面板只统计目标表情（❤️ / 👍），这份明细用于
  // 「扫到了表态流水但识别不出目标表情」时给出提示。
  if (type === 'reaction_out' || type === 'reaction_in') {
    const emoji = asString(item.emoji)
    const kind = classifyReactionEmoji(emoji)
    const key = kind === 'other' ? (emoji === null ? '__unknown__' : normalizeEmoji(emoji)) : kind
    const entry = accumulator.emojis.get(key)
    if (entry === undefined) {
      accumulator.emojis.set(key, { kind, emoji: kind === 'other' ? emoji : null, count: 1 })
    } else {
      entry.count += 1
    }
    if (emojiFilter !== null && kind !== emojiFilter) return
  }

  accumulator.count += 1
  accumulator.coins += coins

  const path = asSitePath(item.relate_path)
  const title = asString(item.relate_title)
  const excerpt = asExcerpt(item.relate_comment)
  const kind = classifyTarget(path, excerpt, title)

  const kindEntry = accumulator.kinds.get(kind) ?? { count: 0, coins: 0 }
  kindEntry.count += 1
  kindEntry.coins += coins
  accumulator.kinds.set(kind, kindEntry)

  // 只有「收到」类流水带对手方：收到表情时 from_user 是给表情的人，
  // 收到打赏时则是给我打赏的人（站内展示用 from_user，文档里叫 reward_user，两个都认）。
  // 打赏支出与发出表情只记落点（帖子或评论），流水里没有被打赏 / 被表态的人，
  // 硬凑只会得到一条「未标注对象」，所以拿不到人就不建条目，由前端整块隐藏。
  if (type === 'reaction_in' || type === 'reward_in') {
    const person = readUser(item.from_user) ?? readUser(item.reward_user)
    const personKey = person === null ? null : (person.id ?? person.username)
    if (person !== null && personKey !== null && !sameUser(person, self)) {
      const personEntry = accumulator.people.get(personKey)
      if (personEntry === undefined) {
        accumulator.people.set(personKey, {
          id: person.id,
          username: person.username,
          avatarUrl: person.avatarUrl,
          isPro: person.isPro,
          count: 1,
          coins,
        })
      } else {
        personEntry.count += 1
        personEntry.coins += coins
        // Pro 可能中途开通：任一段看到 is_pro 就补上
        if (person.isPro) personEntry.isPro = true
      }
    }
  }

  const targetKey = path ?? (title === null ? '__unknown__' : `title:${title}`)
  const targetEntry = accumulator.targets.get(targetKey)
  if (targetEntry === undefined) {
    accumulator.targets.set(targetKey, { path, title, excerpt, kind, count: 1, coins })
  } else {
    targetEntry.count += 1
    targetEntry.coins += coins
    // 同一落点多次互动时补全第一次缺失的标题 / 摘录
    if (targetEntry.title === null) targetEntry.title = title
    if (targetEntry.excerpt === null) targetEntry.excerpt = excerpt
  }

  trackTime(accumulator, asString(item.created_at))
}

/** 打赏（含收到的打赏）按金额排；表情互动每笔价格相近，按次数排更贴近「谁给的多」。 */
function rankEntries<T extends { coins: number; count: number }>(
  items: T[],
  type: ActivityType,
): T[] {
  const byCoins = type === 'reward' || type === 'reward_in'
  return items.sort((a, b) =>
    byCoins ? b.coins - a.coins || b.count - a.count : b.count - a.count || b.coins - a.coins,
  )
}

function summarize(
  accumulator: ActivityAccumulator,
  type: ActivityType,
  meta: {
    page: number
    nextPage: number | null
    totalPages: number
    totalCount: number
  },
): ActivityStatsChunk {
  const byKind = [...accumulator.kinds.entries()]
    .map(([kind, value]) => ({ kind, count: value.count, coins: value.coins }))
    .sort((a, b) => b.count - a.count || b.coins - a.coins)

  const byEmoji = [...accumulator.emojis.values()]
    .map((entry) => ({ ...entry }))
    .sort((a, b) => b.count - a.count)

  const topRecipients = rankEntries([...accumulator.people.values()], type)
    .slice(0, CHUNK_LIST_LIMIT)
    .map((person) => ({ ...person }))

  const topTargets = rankEntries([...accumulator.targets.values()], type)
    .slice(0, CHUNK_LIST_LIMIT)
    .map((target) => ({ ...target }))

  return {
    type,
    ...meta,
    scannedCount: accumulator.count,
    scannedAll: accumulator.scannedAll,
    scannedCoins: accumulator.coins,
    firstAt: accumulator.firstAt,
    lastAt: accumulator.lastAt,
    byKind,
    byEmoji,
    topRecipients,
    topTargets,
  }
}

interface ActivityPage {
  /** 已归一化成与金币流水同形的记录。 */
  items: unknown[]
  total: number
  totalPages: number
}

/**
 * 通知项 → 与金币流水同形的记录，后面的聚合逻辑不用分叉。
 * 字段对应：`payload.amount` → `amount`，`payload.path/title/commentText` → `relate_*`，
 * `from_user`（或分身的 `payload.alias_*`）→ `from_user`。
 */
function rewardFromNotification(value: unknown): RawTransaction | null {
  if (!isRecord(value)) return null
  const notification = value as RawNotification
  // type 已在查询串里固定，这里再挡一次，避免上游忽略参数时混进别的通知
  if (asString(notification.type) !== NOTIFICATION_TYPE) return null
  const payload = isRecord(notification.payload)
    ? (notification.payload as RawNotificationPayload)
    : null
  const amount = asFiniteNumber(payload?.amount)
  if (payload === null || amount === null) return null

  let person = readUser(notification.from_user)
  if (person === null) {
    const username = asString(payload.alias_username)
    const avatarUrl = asString(payload.alias_avatar_url)
    if (username !== null || avatarUrl !== null) {
      person = {
        id: asString(notification.from_user_id),
        username,
        avatarUrl,
        isPro: payload?.alias_is_pro === true,
      }
    }
  }

  return {
    id: asString(notification.id),
    reason: 'receive_reward',
    amount,
    relate_title: asString(payload.postTitle),
    relate_path: asString(payload.path),
    relate_comment: asString(payload.commentText),
    created_at: asString(notification.created_at),
    // 还原成上游原始字段名，聚合侧统一走 readUser
    from_user:
      person === null
        ? null
        : { id: person.id, username: person.username, avatar_url: person.avatarUrl, is_pro: person.isPro },
  }
}

/** 收到的打赏走通知接口，其余方向仍走金币流水。 */
function usesNotifications(type: ActivityType): boolean {
  return type === 'reward_in'
}

async function fetchActivityPage(
  accessToken: string,
  type: ActivityType,
  page: number,
): Promise<ActivityPage> {
  const notifications = usesNotifications(type)
  const what = notifications ? '打赏通知' : '金币流水'
  const url = notifications
    ? `${API_BASE}/me/notifications?page=${page}&limit=${UPSTREAM_PAGE_SIZE}&type=${NOTIFICATION_TYPE}`
    : `${API_BASE}/me/coins/transactions?reason=${encodeURIComponent(REASON_BY_TYPE[type])}&page=${page}`

  let response: Response
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  } catch {
    throw new ActivityStatsUnavailableError('无法连接 2libra 开放 API')
  }
  const envelope = (await response.json().catch(() => null)) as ApiEnvelope<
    RawTransactionPage & RawNotificationPage
  > | null
  if (response.status === 401) throw new ActivityStatsUnauthorizedError('2libra 登录态已过期')
  if (response.status === 403) {
    if (envelope?.code === 'insufficient_scope') {
      throw new ActivityStatsScopeError(
        `2libra 授权缺少读取${what}的权限`,
        notifications ? 'read:me' : 'read:economy',
      )
    }
    throw new ActivityStatsUnavailableError(
      envelope?.m ?? `2libra 拒绝读取${what}`,
      403,
      envelope?.code,
    )
  }
  if (!response.ok) {
    throw new ActivityStatsUnavailableError(
      unavailableMessage(what, response.status, envelope?.m),
      response.status,
      envelope?.code,
    )
  }
  const data = envelope?.d
  const list = notifications ? (data?.list ?? data?.items) : data?.items
  if (envelope === null || envelope.c !== 0 || !isRecord(data) || !Array.isArray(list)) {
    throw new ActivityStatsUnavailableError(
      `2libra ${what}格式异常`,
      response.status,
      envelope?.code,
    )
  }
  const items = notifications
    ? list.map(rewardFromNotification).filter((item): item is RawTransaction => item !== null)
    : list
  const total = asFiniteNumber(data.total) ?? list.length
  const totalPages =
    asFiniteNumber(data.total_pages) ?? Math.max(1, Math.ceil(total / UPSTREAM_PAGE_SIZE))
  return {
    items,
    total: Math.max(0, total),
    totalPages: Math.max(1, totalPages),
  }
}

export interface ActivityStatsOptions {
  type?: ActivityType
  /** 只统计某一类表情；null 表示不过滤（打赏固定为 null）。 */
  emoji?: ReactionKind | null
  /** 本段起始页码，从 1 开始。 */
  page?: number
  /** 用于把「自己」从互动对象里排除（`get_reaction` 的 from_user 理论上不会是自己）。 */
  self?: SelfIdentity
}

/**
 * 扫描从 startPage 开始的一段连续页并聚合（收到打赏读通知，其余读流水）。
 * 返回 `nextPage` 让前端续拉；单段最多 ACTIVITY_PAGES_PER_CHUNK 页。
 */
export async function fetchActivityStatsChunk(
  accessToken: string,
  options: ActivityStatsOptions = {},
): Promise<ActivityStatsChunk> {
  const type = options.type ?? 'reward'
  const startPage = options.page ?? 1
  const emojiFilter = type === 'reward' ? null : (options.emoji ?? null)
  const self = options.self ?? {}

  const first = await fetchActivityPage(accessToken, type, startPage)
  const totalPages = first.totalPages
  const endPage = Math.min(totalPages, startPage + ACTIVITY_PAGES_PER_CHUNK - 1)
  const accumulator = createActivityAccumulator()
  first.items.forEach((item) => accumulateActivity(accumulator, item, type, self, emojiFilter))

  const remaining: number[] = []
  for (let page = startPage + 1; page <= endPage; page += 1) remaining.push(page)
  for (let index = 0; index < remaining.length; index += FETCH_BATCH_SIZE) {
    const batch = remaining.slice(index, index + FETCH_BATCH_SIZE)
    const pages = await Promise.all(
      batch.map((page) => fetchActivityPage(accessToken, type, page)),
    )
    pages.forEach((page) =>
      page.items.forEach((item) => accumulateActivity(accumulator, item, type, self, emojiFilter)),
    )
  }

  return summarize(accumulator, type, {
    page: startPage,
    nextPage: endPage < totalPages ? endPage + 1 : null,
    totalPages,
    totalCount: first.total,
  })
}
