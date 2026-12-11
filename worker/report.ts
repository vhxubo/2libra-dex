/**
 * 创作周报的数据层：把 2libra 的「通知 + 金币流水 + 我的帖子 / 评论 + 徽章 + 资料」
 * 拼成一份**原始事件流**，时间窗固定为最近 7 天（不含今天，东八区）。
 *
 * 为什么由 Worker 抓、前端再派生：
 * - 通知接口没有日期筛选，只能按 `created_at` 倒序翻页，翻到早于窗口起点就停；
 *   一次抓全 7 天，前端切「近 3 天 / 近 7 天」时不必重新请求。
 * - 金币流水支持 `start_date` / `end_date`，由上游过滤，页数天然可控。
 * - 今天的数据不完整（流水 T+1、通知实时但当天还在累积），统一排除，
 *   窗口结束日固定为「昨天」，避免同一份报告两次打开数字不一样。
 *
 * 帖子表现（浏览 / 回复 / 楼数）需要逐帖补全：列表接口不返回 `views`，
 * 详情接口带令牌读一次就可能给帖子 +1 浏览，所以这里用**匿名**请求读详情，
 * 既不污染浏览数，也不额外消耗用户的登录读配额。楼数取详情的
 * `extra.latest_comment_floor`（顶层楼层数，楼中楼只算回复），不再请求 `replies`。
 *
 * 词云文本只来自两处现成数据：帖子列表自带的 `content` 正文，以及金币流水的
 * `relate_comment` 评论。不为了词云去逐帖抓 `replies` 正文，也不读全站评论时间线。
 *
 * 一天只生成一次：窗口是 T+1 口径，当天再抓一遍数据也不会变，
 * 因此把生成结果按「用户名 + 自然日」缓存 2 天，当天后续请求直接复用。
 */

const API_BASE = 'https://2libra.com/api/v1'
/** 上游列表页大小：通知与流水都固定 50。 */
const UPSTREAM_PAGE_SIZE = 50
/** 通知最多翻 20 页（1000 条）；超出时标记 truncated，不静默截断。 */
const MAX_NOTIFICATION_PAGES = 20
/** 金币流水最多翻 10 页（500 笔）。 */
const MAX_COIN_PAGES = 10
/** 我的帖子最多翻 3 页（150 篇），正常一周远达不到。 */
const MAX_POST_PAGES = 3
/**
 * 我的评论最多翻 2 页（100 条）：评论接口是「按时间倒序的全量列表」，
 * 单个活跃账号可能上万条，**禁止全量爬取**。这里只沿时间倒序取到窗口起点为止，
 * 且一遇到早于窗口起点的记录就立即停止；2 页只是兜底上限，正常情况下 1 页就够。
 * 不做「逐帖抓 replies」的补充统计，避免把评论接口当数据源反复扫。
 */
const MAX_REPLY_PAGES = 2
/** 粉丝名单只取前 2 页（100 人），用于算新粉丝的回关率。 */
const MAX_FOLLOWER_PAGES = 2
/**
 * 逐帖补全浏览 / 楼数的上限：每篇只需 1 个匿名详情请求（views 与楼层同在详情里），
 * 7 天内正常发帖量远低于 40，超过时只补最近的 40 篇并在页面提示。
 */
const MAX_POST_STATS = 40
/** 限制报告生成时尚未读完响应的 2libra 请求数。 */
const REPORT_CONCURRENCY = 3
/** 给 Worker Free 的 50 次子请求上限留出余量。 */
export const REPORT_FETCH_LIMIT = 45
/** 报告窗口固定 7 天；前端在 3 / 7 天之间切换。 */
export const REPORT_WINDOW_DAYS = 7
/** 帖子正文入库上限：词云只需要文本，控住 KV 体积。 */
const MAX_POST_BODY_CHARS = 4000
/** 流水评论入库上限：`relate_comment` 可能很长，截一段足够分词。 */
const MAX_TRANSACTION_COMMENT_CHARS = 1000

const DAY_MS = 24 * 60 * 60 * 1000
/** 东八区偏移：上游所有「天」的口径都是 +08:00。 */
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
/** 当天报告缓存：只留「用户名 + 自然日」一份，跨天自然失效。v4 起带 degraded 标记，旧版缓存整体作废。 */
const REPORT_CACHE_PREFIX = 'report:day:v4:'
const REPORT_CACHE_TTL_SECONDS = 60 * 60 * 48

/** 周报的七个数据源；进度事件按这个集合展示「已完成 n / 7」。 */
export const REPORT_STAGES = [
  'profile',
  'badges',
  'notifications',
  'coins',
  'posts',
  'comments',
  'followers',
] as const
export type ReportStage = (typeof REPORT_STAGES)[number]

/**
 * 单个数据源的进度：
 * start 开始，progress 翻页 / 补帖子详情，done / error 结束。
 * label 是中文阶段名，前端直接展示，不再自行映射。
 */
export interface ReportProgressEvent {
  stage: ReportStage
  status: 'start' | 'progress' | 'done' | 'error'
  label: string
  /** 当前页码（从 1 开始）。 */
  page?: number
  /** 该数据源已扫到的条数。 */
  scanned?: number
  /** 需要補全的帖子总数（status=progress 且 stage=posts 时）。 */
  total?: number
  /** 已補全的帖子数。 */
  completed?: number
  /** 失败原因（status=error）。 */
  message?: string
}

/** KV 只需这几个方法，避免为一个可选绑定引入 workers-types。 */
export interface ReportKV {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  delete?(key: string): Promise<void>
}

/** 令牌无效或过期（401），调用方应刷新令牌后重试。 */
export class ReportUnauthorizedError extends Error {}

/** 令牌缺少 scope（403 insufficient_scope），需要重新授权。 */
export class ReportScopeError extends Error {
  constructor(
    message: string,
    readonly requiredScope: string,
  ) {
    super(message)
  }
}

/** 上游不可达或返回异常。 */
export class ReportUnavailableError extends Error {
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

export interface ReportPerson {
  id: string | null
  username: string | null
  avatarUrl: string | null
  isPro: boolean
}

/** 通知：只保留报告要用的字段，原始 payload 形状因 type 而异。 */
export interface ReportNotification {
  id: string
  type: string
  at: string
  from: ReportPerson | null
  title: string | null
  excerpt: string | null
  path: string | null
  amount: number | null
  level: number | null
  badgeName: string | null
  reaction: string | null
}

/** 金币流水：`amount` 负数为支出，正数为收入。 */
export interface ReportTransaction {
  id: string
  at: string
  amount: number
  reason: string
  title: string | null
  path: string | null
  /** 展示用短摘录（最多 120 字）。 */
  comment: string | null
  /** 词云用：`relate_comment` 的较长原文，不截断到展示长度。 */
  commentText: string | null
  /** 标价与实际扣费的差额：正数是省下的，负数是溢价的。 */
  discount: { base: number; saved: number; extra: number } | null
  /** 流水里能识别的对手方（打赏收 / 支都有），没有则为 null。 */
  person: ReportPerson | null
}

export interface ReportPost {
  shortId: string
  title: string
  nodeName: string | null
  nodeSlug: string | null
  createdAt: string
  words: number
  /** 词云用：列表接口自带的正文纯文本（去 markdown / 链接 / 表情短码）。 */
  content: string
  /** 全部回复数（含楼中楼），来自列表 / 详情。 */
  commentCount: number
  /** 顶层楼层数；拿不到时为 null。 */
  floors: number | null
  /** 浏览量；拿不到时为 null。 */
  views: number | null
  path: string
}

export interface ReportComment {
  id: string
  postShortId: string | null
  postTitle: string | null
  nodeName: string | null
  createdAt: string
  words: number
  path: string | null
}

export interface ReportBadge {
  code: string
  name: string
  iconUrl: string | null
  iconUrlLarge: string | null
  achievedAt: string | null
  level: number
  description: string | null
}

export interface ReportFollower {
  username: string
  avatarUrl: string | null
  isPro: boolean
  /** 我是否已关注对方：决定「回关」还是「取关」。 */
  isFollowing: boolean
  followedAt: string | null
}

export interface ReportProfile {
  username: string
  displayName: string | null
  avatarUrl: string | null
  level: number | null
  isPro: boolean
  followerCount: number | null
  followingCount: number | null
  postCount: number | null
  commentCount: number | null
  homeView: number | null
  equippedBadges: Array<{ name: string; iconUrl: string | null }>
}

export interface ReportCoverage {
  /** 实际扫描到的记录数。 */
  scanned: number
  /** 因页数上限提前结束。 */
  truncated: boolean
  error: string | null
}

export interface UserReport {
  username: string
  generatedAt: string
  window: { start: string; end: string; days: number }
  profile: ReportProfile
  posts: ReportPost[]
  comments: ReportComment[]
  notifications: ReportNotification[]
  transactions: ReportTransaction[]
  badges: ReportBadge[]
  followers: ReportFollower[]
  /** 单个数据源降级时的人类可读原因；为空表示全部成功。 */
  errors: string[]
  /** 是否有数据源抓取失败（不含翻页截断）。异常报告才值得手动重新生成。 */
  degraded: boolean
  coverage: {
    notifications: ReportCoverage
    coins: ReportCoverage
    posts: ReportCoverage
    comments: ReportCoverage
    followers: ReportCoverage
  }
}

/* ------------------------------------------------------------------ *
 * 时间：所有「天」都按东八区切分，与上游 `start_date` / `end_date` 一致
 * ------------------------------------------------------------------ */

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 时间戳 → 东八区日期（YYYY-MM-DD）。 */
export function shanghaiDate(time: number): string {
  const shifted = new Date(time + SHANGHAI_OFFSET_MS)
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`
}

/** 东八区某日 00:00 的时间戳。 */
export function shanghaiDayStart(date: string): number {
  return Date.parse(`${date}T00:00:00+08:00`)
}

export function addDays(date: string, delta: number): string {
  return shanghaiDate(shanghaiDayStart(date) + delta * DAY_MS)
}

/** 报告窗口：结束日是昨天，向前共 7 天（含首尾）。 */
export function reportWindow(now: number = Date.now()): {
  start: string
  end: string
  days: number
} {
  const end = addDays(shanghaiDate(now), -1)
  return { start: addDays(end, -(REPORT_WINDOW_DAYS - 1)), end, days: REPORT_WINDOW_DAYS }
}

/* ------------------------------------------------------------------ *
 * 解析工具
 * ------------------------------------------------------------------ */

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

function asExcerpt(value: unknown): string | null {
  const text = asString(value)
  if (text === null) return null
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 120 ? `${flat.slice(0, 120)}…` : flat
}

function asSitePath(value: unknown): string | null {
  const path = asString(value)
  return path !== null && path.startsWith('/') && !path.startsWith('//') ? path : null
}

/** 从记录里按顺序取第一个非空字符串。 */
function pickString(record: Record<string, unknown> | null, keys: string[]): string | null {
  if (record === null) return null
  for (const key of keys) {
    const value = asString(record[key])
    if (value !== null) return value
  }
  return null
}

function pickNumber(record: Record<string, unknown> | null, keys: string[]): number | null {
  if (record === null) return null
  for (const key of keys) {
    const value = asNumber(record[key])
    if (value !== null) return value
  }
  return null
}

function readPerson(value: unknown): ReportPerson | null {
  if (!isRecord(value)) return null
  const id = asString(value.id)
  const username = asString(value.username)
  if (id === null && username === null) return null
  return {
    id,
    username,
    avatarUrl: asString(value.avatar_url),
    isPro: value.is_pro === true,
  }
}

function samePerson(person: ReportPerson, self: { id?: string; username?: string }): boolean {
  if (person.id !== null && self.id !== undefined && person.id === self.id) return true
  return (
    person.username !== null &&
    self.username !== undefined &&
    person.username.toLowerCase() === self.username.toLowerCase()
  )
}

/** 正文 / 评论原文 → 纯文本：去代码块、图片、链接地址、表情短码、HTML 与 markdown 符号。 */
export function plainText(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || raw === '') return ''
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/:[a-z0-9_+-]+:/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 中文按字计、西文按词计；与词云共用同一份清洗口径。 */
export function countWords(raw: string | null | undefined): number {
  const text = plainText(raw)
  const cjk = text.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0
  const latin = text
    .replace(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
    .match(/[A-Za-z0-9]+/g)?.length ?? 0
  return cjk + latin
}

/** 评论接口下发的是 `content_html`，剥标签后按同一口径计字数。 */
export function htmlToText(html: string | null | undefined): string {
  if (typeof html !== 'string' || html === '') return ''
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function unavailableMessage(what: string, status: number, upstream?: string): string {
  if (status === 404) return `2libra ${what}暂不可用`
  if (status === 429) return '2libra 接口调用过于频繁，请稍后重试'
  if (status >= 500) return '2libra 服务暂时不可用，请稍后重试'
  return upstream ?? `2libra ${what}获取失败（HTTP ${status}）`
}

/* ------------------------------------------------------------------ *
 * 上游请求
 * ------------------------------------------------------------------ */

interface RequestOptions {
  accessToken: string | null
  what: string
  requiredScope?: string
}

interface ReportBudget {
  remaining: number
}

type ReportGet = <T>(path: string, options: RequestOptions) => Promise<T>

function limitReportRequests(budget: ReportBudget, signal: AbortSignal): ReportGet {
  let active = 0
  const waiting: Array<() => void> = []
  return async <T>(path: string, options: RequestOptions): Promise<T> => {
    if (active < REPORT_CONCURRENCY) active += 1
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      signal.throwIfAborted()
      if (budget.remaining <= 0) throw new ReportUnavailableError('周报已达请求上限')
      budget.remaining -= 1
      return await apiGet<T>(path, options, signal)
    } finally {
      const next = waiting.shift()
      if (next === undefined) active -= 1
      else next()
    }
  }
}

async function apiGet<T>(path: string, options: RequestOptions, signal: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      headers:
        options.accessToken === null
          ? undefined
          : { Authorization: `Bearer ${options.accessToken}` },
      signal,
      redirect: 'error',
    })
  } catch (error) {
    // 客户端断开（SSE 关流）是 AbortError，不该伪装成"连不上 API"；
    // 其余异常（连接重置 / DNS / CF subrequest 超限等）记录原始原因后再兜底，
    // 否则线上日志里只剩一句笼统文案，无法定位。
    signal.throwIfAborted()
    const cause = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    console.error(`[report] 请求 2libra 失败 ${path}: ${cause}`)
    throw new ReportUnavailableError('无法连接 2libra 开放 API，请稍后重试')
  }
  const envelope = (await response.json().catch(() => null)) as ApiEnvelope<T> | null
  signal.throwIfAborted()
  if (response.status === 401) throw new ReportUnauthorizedError('2libra 登录态已过期')
  if (response.status === 403) {
    if (envelope?.code === 'insufficient_scope') {
      throw new ReportScopeError(
        `2libra 授权缺少读取${options.what}的权限`,
        options.requiredScope ?? 'read:me',
      )
    }
    throw new ReportUnavailableError(
      envelope?.m ?? `2libra 拒绝读取${options.what}`,
      403,
    )
  }
  if (!response.ok) {
    throw new ReportUnavailableError(
      unavailableMessage(options.what, response.status, envelope?.m),
      response.status,
    )
  }
  if (envelope === null || envelope.c !== 0 || envelope.d === undefined) {
    throw new ReportUnavailableError(`2libra ${options.what}格式异常`, response.status)
  }
  return envelope.d
}

interface RawPage {
  total?: unknown
  total_pages?: unknown
  page?: unknown
}

function pageInfo(data: RawPage, fallbackCount: number): { total: number; totalPages: number } {
  const total = asNumber(data.total) ?? fallbackCount
  const totalPages =
    asNumber(data.total_pages) ?? Math.max(1, Math.ceil(total / UPSTREAM_PAGE_SIZE))
  return { total: Math.max(0, total), totalPages: Math.max(1, totalPages) }
}

/* ------------------------------------------------------------------ *
 * 通知：没有日期筛选，倒序翻页到窗口起点为止
 * ------------------------------------------------------------------ */

interface RawNotification {
  id?: unknown
  type?: unknown
  from_user?: unknown
  from_user_id?: unknown
  payload?: unknown
  created_at?: unknown
}

function notificationFromRaw(value: unknown): ReportNotification | null {
  if (!isRecord(value)) return null
  const raw = value as RawNotification
  const id = asString(raw.id)
  const at = asString(raw.created_at)
  const type = asString(raw.type)
  if (id === null || at === null || type === null) return null
  if (Number.isNaN(Date.parse(at))) return null

  const payload = isRecord(raw.payload) ? raw.payload : null
  let from = readPerson(raw.from_user)
  if (from === null) {
    const username = pickString(payload, ['alias_username'])
    const avatarUrl = pickString(payload, ['alias_avatar_url'])
    if (username !== null || avatarUrl !== null) {
      from = {
        id: asString(raw.from_user_id),
        username,
        avatarUrl,
        isPro: payload?.alias_is_pro === true,
      }
    }
  }

  return {
    id,
    type,
    at,
    from,
    title: pickString(payload, ['postTitle', 'post_title', 'title', 'postTitleText']),
    excerpt: asExcerpt(
      pickString(payload, [
        'commentText',
        'comment_text',
        'content',
        'text',
        'message',
        'body',
      ]),
    ),
    path: asSitePath(pickString(payload, ['path', 'url', 'link'])),
    amount: pickNumber(payload, ['amount', 'coins', 'reward']),
    level: pickNumber(payload, ['level', 'to_level', 'new_level', 'level_to']),
    badgeName: pickString(payload, ['badge_name', 'badgeName', 'name', 'badge']),
    reaction: pickString(payload, ['reaction_type', 'emoji', 'reaction']),
  }
}

async function fetchNotifications(
  accessToken: string,
  startUtc: number,
  get: ReportGet,
  onPage?: (page: number, scanned: number) => void,
): Promise<{ items: ReportNotification[]; coverage: ReportCoverage }> {
  const items: ReportNotification[] = []
  let truncated = false
  let page = 1
  let done = false
  while (!done && page <= MAX_NOTIFICATION_PAGES) {
    const data = await get<RawPage & { list?: unknown; items?: unknown }>(
      `/me/notifications?page=${page}&limit=${UPSTREAM_PAGE_SIZE}`,
      { accessToken, what: '通知', requiredScope: 'read:me' },
    )
    const list = Array.isArray(data.list) ? data.list : Array.isArray(data.items) ? data.items : []
    const totalPages = pageInfo(data, list.length).totalPages
    let reachedOlder = false
    for (const entry of list) {
      const notification = notificationFromRaw(entry)
      if (notification === null) continue
      if (Date.parse(notification.at) < startUtc) {
        reachedOlder = true
        continue
      }
      items.push(notification)
    }
    if (reachedOlder || list.length === 0 || page >= totalPages) done = true
    onPage?.(page, items.length)
    page += 1
  }
  if (!done) truncated = true
  return {
    items,
    coverage: { scanned: items.length, truncated, error: null },
  }
}

/* ------------------------------------------------------------------ *
 * 金币流水：上游支持日期区间，直接按窗口拉
 * ------------------------------------------------------------------ */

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
  discount_info?: unknown
}

function transactionFromRaw(
  value: unknown,
  self: { id?: string; username?: string },
): ReportTransaction | null {
  if (!isRecord(value)) return null
  const raw = value as RawTransaction
  const id = asString(raw.id)
  const at = asString(raw.created_at)
  const reason = asString(raw.reason)
  const amount = asNumber(raw.amount)
  if (id === null || at === null || reason === null || amount === null) return null
  if (Number.isNaN(Date.parse(at))) return null

  let discount: ReportTransaction['discount'] = null
  if (isRecord(raw.discount_info)) {
    const base = asNumber(raw.discount_info.base_amount)
    if (base !== null && base > 0) {
      const actual = Math.abs(amount)
      const diff = base - actual
      discount = {
        base,
        saved: diff > 0 ? diff : 0,
        extra: diff < 0 ? -diff : 0,
      }
    }
  }

  // 打赏流水的对手方：reward_user / from_user 里那个「不是我」的人。
  const candidates = [readPerson(raw.reward_user), readPerson(raw.from_user)].filter(
    (person): person is ReportPerson => person !== null && !samePerson(person, self),
  )
  const commentText = plainText(asString(raw.relate_comment))

  return {
    id,
    at,
    amount,
    reason,
    title: asString(raw.relate_title),
    path: asSitePath(raw.relate_path),
    comment: asExcerpt(commentText),
    commentText: commentText === '' ? null : commentText.slice(0, MAX_TRANSACTION_COMMENT_CHARS),
    discount,
    person: candidates[0] ?? null,
  }
}

async function fetchTransactions(
  accessToken: string,
  window: { start: string; end: string },
  self: { id?: string; username?: string },
  get: ReportGet,
  onPage?: (page: number, scanned: number) => void,
): Promise<{ items: ReportTransaction[]; coverage: ReportCoverage }> {
  const items: ReportTransaction[] = []
  let truncated = false
  let page = 1
  let done = false
  while (!done && page <= MAX_COIN_PAGES) {
    const data = await get<RawPage & { items?: unknown }>(
      `/me/coins/transactions?start_date=${window.start}&end_date=${window.end}&page=${page}`,
      { accessToken, what: '金币流水', requiredScope: 'read:economy' },
    )
    const list = Array.isArray(data.items) ? data.items : []
    const totalPages = pageInfo(data, list.length).totalPages
    for (const entry of list) {
      const transaction = transactionFromRaw(entry, self)
      if (transaction !== null) items.push(transaction)
    }
    if (list.length === 0 || page >= totalPages) done = true
    onPage?.(page, items.length)
    page += 1
  }
  if (!done) truncated = true
  return { items, coverage: { scanned: items.length, truncated, error: null } }
}

/* ------------------------------------------------------------------ *
 * 我的帖子 / 评论：倒序翻页到窗口起点
 * ------------------------------------------------------------------ */

interface RawPost {
  short_id?: unknown
  title?: unknown
  content?: unknown
  created_at?: unknown
  comment_count?: unknown
  node?: unknown
}

function postFromRaw(value: unknown): ReportPost | null {
  if (!isRecord(value)) return null
  const raw = value as RawPost
  const shortId = asString(raw.short_id)
  const createdAt = asString(raw.created_at)
  if (shortId === null || createdAt === null) return null
  if (Number.isNaN(Date.parse(createdAt))) return null
  const node = isRecord(raw.node) ? raw.node : null
  const nodeSlug = asString(node?.slug)
  const content = plainText(asString(raw.content))
  return {
    shortId,
    title: asString(raw.title) ?? '（无标题）',
    nodeName: asString(node?.name),
    nodeSlug,
    createdAt,
    words: countWords(content),
    content: content.slice(0, MAX_POST_BODY_CHARS),
    commentCount: asNumber(raw.comment_count) ?? 0,
    floors: null,
    views: null,
    path: nodeSlug === null ? `/post/${shortId}` : `/post/${nodeSlug}/${shortId}`,
  }
}

/** 可选读：失败（401 / 403 / 上游异常）时返回 null，不打断整份报告。 */
async function apiGetOptional<T>(get: ReportGet, path: string, options: RequestOptions): Promise<T | null> {
  try {
    return await get<T>(path, options)
  } catch (error) {
    if (
      error instanceof ReportUnauthorizedError ||
      error instanceof ReportScopeError ||
      error instanceof ReportUnavailableError
    ) {
      return null
    }
    throw error
  }
}

interface RawPostDetail {
  views?: unknown
  comment_count?: unknown
  extra?: { latest_comment_floor?: unknown }
}

interface PostStats {
  views: number | null
  commentCount: number | null
  floors: number | null
}

/**
 * 补一篇帖子的浏览与楼层数：详情接口一次给全。
 * 请求走匿名：带令牌读详情可能给帖子 +1 浏览，周报不应该改自己的数据。
 * `extra.latest_comment_floor` 是顶层楼层数（楼中楼只增加 comment_count，不增加楼层）。
 */
async function fetchPostStats(shortId: string, get: ReportGet): Promise<PostStats> {
  const id = encodeURIComponent(shortId)
  const detail = await apiGetOptional<RawPostDetail>(get, `/topics/${id}`, {
    accessToken: null,
    what: '帖子详情',
  })
  return {
    views: asNumber(detail?.views),
    commentCount: asNumber(detail?.comment_count),
    floors: asNumber(detail?.extra?.latest_comment_floor),
  }
}

/** 小并发池：按顺序返回，失败由调用方兜底。 */
async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
  onProgress?: (completed: number, total: number) => void,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  let completed = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      results[index] = await fn(items[index])
      completed += 1
      onProgress?.(completed, items.length)
    }
  })
  await Promise.all(workers)
  return results
}

async function fetchPosts(
  accessToken: string,
  username: string,
  startUtc: number,
  get: ReportGet,
  onPage?: (page: number, scanned: number) => void,
): Promise<{ items: ReportPost[]; coverage: ReportCoverage }> {
  const items: ReportPost[] = []
  let truncated = false
  let page = 1
  let done = false
  while (!done && page <= MAX_POST_PAGES) {
    const data = await get<RawPage & { posts?: unknown }>(
      `/users/${encodeURIComponent(username)}/topics?page=${page}&limit=${UPSTREAM_PAGE_SIZE}`,
      { accessToken, what: '我的帖子' },
    )
    const list = Array.isArray(data.posts) ? data.posts : []
    const totalPages = pageInfo(data, list.length).totalPages
    let older = 0
    for (const entry of list) {
      const post = postFromRaw(entry)
      if (post === null) continue
      if (Date.parse(post.createdAt) < startUtc) {
        older += 1
        continue
      }
      items.push(post)
    }
    // 整页都早于窗口起点才停：置顶帖可能把旧帖排在最前面，不能见到一条旧的就收工。
    if (list.length === 0 || older === list.length || page >= totalPages) done = true
    onPage?.(page, items.length)
    page += 1
  }
  if (!done) truncated = true

  return { items, coverage: { scanned: items.length, truncated, error: null } }
}

async function enrichPosts(
  items: ReportPost[],
  get: ReportGet,
  remaining: number,
  onStats: (completed: number, total: number) => void,
): Promise<{ warnings: string[]; failed: number }> {
  const warnings: string[] = []
  const target = items.slice(0, Math.min(MAX_POST_STATS, remaining))
  if (items.length > target.length) {
    warnings.push(`帖子表现最多补全最近 ${target.length} 篇的浏览与楼数（请求额度）`)
  }
  let failed = 0
  const stats = await mapWithLimit(target, REPORT_CONCURRENCY, async (post) => {
    const result = await fetchPostStats(post.shortId, get)
    if (result.views === null && result.floors === null) failed += 1
    return result
  }, onStats)
  stats.forEach((stat, index) => {
    const post = target[index]
    if (stat.views !== null) post.views = stat.views
    if (stat.floors !== null) post.floors = stat.floors
    if (stat.commentCount !== null) post.commentCount = stat.commentCount
  })
  if (failed > 0) {
    warnings.push(`${failed} 篇帖子的浏览或楼数获取失败，已按缺失展示`)
  }

  return { warnings, failed }
}

interface RawReply {
  id?: unknown
  content_html?: unknown
  content?: unknown
  created_at?: unknown
  post?: unknown
}

function commentFromRaw(value: unknown): ReportComment | null {
  if (!isRecord(value)) return null
  const raw = value as RawReply
  const id = asString(raw.id)
  const createdAt = asString(raw.created_at)
  if (id === null || createdAt === null) return null
  if (Number.isNaN(Date.parse(createdAt))) return null
  const post = isRecord(raw.post) ? raw.post : null
  const postShortId = asString(post?.short_id)
  const node = post !== null && isRecord(post.node) ? post.node : null
  const nodeSlug = asString(node?.slug)
  const text = htmlToText(asString(raw.content_html) ?? asString(raw.content))
  return {
    id,
    postShortId,
    postTitle: asString(post?.title),
    nodeName: asString(node?.name),
    createdAt,
    words: countWords(text),
    path:
      postShortId === null
        ? null
        : nodeSlug === null
          ? `/post/${postShortId}?commentId=${id}`
          : `/post/${nodeSlug}/${postShortId}?commentId=${id}`,
  }
}

async function fetchComments(
  accessToken: string,
  username: string,
  startUtc: number,
  get: ReportGet,
  onPage?: (page: number, scanned: number) => void,
): Promise<{ items: ReportComment[]; coverage: ReportCoverage }> {
  const items: ReportComment[] = []
  let truncated = false
  let page = 1
  let done = false
  while (!done && page <= MAX_REPLY_PAGES) {
    const data = await get<RawPage & { items?: unknown }>(
      `/users/${encodeURIComponent(username)}/replies?page=${page}&limit=${UPSTREAM_PAGE_SIZE}`,
      { accessToken, what: '我的评论' },
    )
    const list = Array.isArray(data.items) ? data.items : []
    const totalPages = pageInfo(data, list.length).totalPages
    for (const entry of list) {
      const comment = commentFromRaw(entry)
      if (comment === null) continue
      // 倒序列表：一旦遇到早于窗口起点的记录，后面的都更早，立刻收工，不再翻页。
      if (Date.parse(comment.createdAt) < startUtc) {
        done = true
        break
      }
      items.push(comment)
    }
    if (list.length === 0 || page >= totalPages) done = true
    onPage?.(page, items.length)
    page += 1
  }
  if (!done) truncated = true
  return { items, coverage: { scanned: items.length, truncated, error: null } }
}

/* ------------------------------------------------------------------ *
 * 资料 / 徽章 / 粉丝
 * ------------------------------------------------------------------ */

function profileFromRaw(value: unknown, fallbackUsername: string): ReportProfile {
  const raw = isRecord(value) ? value : {}
  const equipped = Array.isArray(raw.equipped_badges) ? raw.equipped_badges : []
  return {
    username: asString(raw.username) ?? fallbackUsername,
    displayName: asString(raw.display_name),
    avatarUrl: asString(raw.avatar_url),
    level: asNumber(raw.level),
    isPro: raw.is_pro === true,
    followerCount: asNumber(raw.follower_count),
    followingCount: asNumber(raw.following_count),
    postCount: asNumber(raw.post_count),
    commentCount: asNumber(raw.comment_count),
    homeView: asNumber(raw.home_view),
    equippedBadges: equipped.flatMap((item) => {
      if (!isRecord(item)) return []
      const badge = isRecord(item.badge) ? item.badge : null
      const name = asString(badge?.name)
      if (name === null) return []
      return [{ name, iconUrl: asString(badge?.icon_url_large) ?? asString(badge?.icon_url) }]
    }),
  }
}

function badgeFromRaw(value: unknown): ReportBadge | null {
  if (!isRecord(value)) return null
  const badge = isRecord(value.badge) ? value.badge : null
  const code = asString(badge?.code)
  const name = asString(badge?.name)
  if (code === null || name === null) return null
  return {
    code,
    name,
    iconUrl: asString(badge?.icon_url),
    iconUrlLarge: asString(badge?.icon_url_large),
    achievedAt: asString(value.achieved_at),
    level: asNumber(badge?.level) ?? 0,
    description: asString(badge?.description),
  }
}

async function fetchBadges(
  accessToken: string,
  username: string,
  get: ReportGet,
): Promise<ReportBadge[]> {
  const data = await get<unknown[]>(`/users/${encodeURIComponent(username)}/badges`, {
    accessToken,
    what: '徽章',
  })
  return data.flatMap((item) => {
    const badge = badgeFromRaw(item)
    return badge === null ? [] : [badge]
  })
}

function followerFromRaw(value: unknown): ReportFollower | null {
  if (!isRecord(value)) return null
  const username = asString(value.username)
  if (username === null) return null
  return {
    username,
    avatarUrl: asString(value.avatar_url),
    isPro: value.is_pro === true,
    isFollowing: value.is_following === true,
    followedAt: asString(value.followed_at),
  }
}

async function fetchFollowers(
  accessToken: string,
  get: ReportGet,
  onPage?: (page: number, scanned: number) => void,
): Promise<{ items: ReportFollower[]; coverage: ReportCoverage }> {
  const items: ReportFollower[] = []
  let truncated = false
  let page = 1
  let done = false
  while (!done && page <= MAX_FOLLOWER_PAGES) {
    const data = await get<RawPage & { items?: unknown }>(
      `/me/follows/followers?page=${page}&limit=${UPSTREAM_PAGE_SIZE}`,
      { accessToken, what: '粉丝名单', requiredScope: 'read:me' },
    )
    const list = Array.isArray(data.items) ? data.items : []
    const totalPages = pageInfo(data, list.length).totalPages
    for (const entry of list) {
      const follower = followerFromRaw(entry)
      if (follower !== null) items.push(follower)
    }
    if (list.length === 0 || page >= totalPages) done = true
    onPage?.(page, items.length)
    page += 1
  }
  if (!done) truncated = true
  return { items, coverage: { scanned: items.length, truncated, error: null } }
}

/* ------------------------------------------------------------------ *
 * 当天报告缓存：一天只生成一次
 * ------------------------------------------------------------------ */

/** KV key：`report:day:v3:{用户名}:{YYYY-MM-DD}`（东八区自然日；v3 起带正文与流水评论文本）。 */
export function reportCacheKey(username: string, date: string): string {
  return `${REPORT_CACHE_PREFIX}${username.toLowerCase()}:${date}`
}

/** 只做「够用就好」的结构校验：缓存被写坏或来自旧版本时直接丢掉重新生成。 */
function isUserReport(value: unknown): value is UserReport {
  if (!isRecord(value)) return false
  const window = value.window
  return (
    typeof value.username === 'string' &&
    isRecord(window) &&
    typeof window.start === 'string' &&
    typeof window.end === 'string' &&
    isRecord(value.profile) &&
    Array.isArray(value.posts) &&
    Array.isArray(value.comments) &&
    Array.isArray(value.notifications) &&
    Array.isArray(value.transactions) &&
    Array.isArray(value.badges) &&
    Array.isArray(value.followers) &&
    Array.isArray(value.errors) &&
    isRecord(value.coverage)
  )
}

/** 读当天的报告；KV 未绑定、未命中或内容损坏时返回 null。 */
export async function readCachedReport(
  kv: ReportKV | undefined,
  username: string,
  date: string,
): Promise<UserReport | null> {
  if (kv === undefined) return null
  let raw: string | null
  try {
    raw = await kv.get(reportCacheKey(username, date))
  } catch {
    return null
  }
  if (raw === null || raw === '') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isUserReport(parsed)) return null
  // 老缓存没有 degraded 字段时按「正常」处理；缓存前缀升版后正常不会有这种数据。
  return { ...parsed, degraded: parsed.degraded === true }
}

/** 写当天的报告；失败只影响下次是否重算，不影响本次响应。 */
export async function writeCachedReport(
  kv: ReportKV | undefined,
  username: string,
  date: string,
  report: UserReport,
): Promise<void> {
  if (kv === undefined) return
  try {
    await kv.put(reportCacheKey(username, date), JSON.stringify(report), {
      expirationTtl: REPORT_CACHE_TTL_SECONDS,
    })
  } catch {
    // 忽略：下次请求重新生成即可
  }
}

/* ------------------------------------------------------------------ *
 * 组装
 * ------------------------------------------------------------------ */

export interface FetchReportOptions {
  now?: number
  budget?: ReportBudget
  /** 进度回调：每个数据源开始 / 翻页 / 完成 / 失败时触发；回调抛错不影响抓取。 */
  onProgress?: (event: ReportProgressEvent) => void
  /** 客户端断开时中止上游请求。 */
  signal?: AbortSignal
}

interface Settled<T> {
  value: T
  error: string | null
}

/**
 * 七个核心数据源共享请求池，各源按顺序翻页以判断窗口边界。
 * 核心数据齐备后，才使用剩余请求预算补帖子详情。
 * 单个源失败仍降级到 coverage.error，只有登录态 / scope 问题会让整份失败。
 */
export async function fetchUserReport(
  username: string,
  accessToken: string,
  self: { id?: string; username?: string },
  options: FetchReportOptions = {},
): Promise<UserReport> {
  const now = options.now ?? Date.now()
  const window = reportWindow(now)
  const startUtc = shanghaiDayStart(window.start)
  const abort = new AbortController()
  const signal = options.signal === undefined ? abort.signal : AbortSignal.any([abort.signal, options.signal])
  const budget = options.budget ?? { remaining: REPORT_FETCH_LIMIT }
  const get = limitReportRequests(budget, signal)
  const emit = (event: ReportProgressEvent): void => {
    try {
      options.onProgress?.(event)
    } catch {
      // 进度只用于展示，绝不让它打断数据抓取
    }
  }

  /**
   * 包一层进度上报与降级。required 为 true 时错误直接抛出（没有资料出不了一份报告），
   * 其余源失败时返回 fallback，并把原因留到组装阶段写进 errors。
   */
  const stage = async <T>(
    key: ReportStage,
    label: string,
    fallback: T,
    run: (progress: (extra: Partial<ReportProgressEvent>) => void) => Promise<T>,
    required = false,
    deferDone = false,
  ): Promise<Settled<T>> => {
    emit({ stage: key, status: 'start', label })
    try {
      const value = await run((extra) =>
        emit({ stage: key, status: 'progress', label, ...extra }),
      )
      if (!deferDone) emit({ stage: key, status: 'done', label })
      return { value, error: null }
    } catch (error) {
      const message = error instanceof Error ? error.message : '获取失败'
      emit({ stage: key, status: 'error', label, message })
      if (signal.aborted) throw error
      if (
        required ||
        error instanceof ReportUnauthorizedError ||
        error instanceof ReportScopeError
      ) {
        throw error
      }
      return { value: fallback, error: `${label}：${message}` }
    }
  }

  const emptyCoverage = (): ReportCoverage => ({ scanned: 0, truncated: false, error: null })

  const stages = [
    stage('profile', '账号资料', null as unknown, () =>
      get<unknown>(`/users/${encodeURIComponent(username)}`, {
        accessToken,
        what: '用户资料',
      }),
    true),
    stage('badges', '徽章', [] as ReportBadge[], () =>
      fetchBadges(accessToken, username, get),
    ),
    stage('notifications', '通知', {
      items: [] as ReportNotification[],
      coverage: emptyCoverage(),
    }, (progress) =>
      fetchNotifications(accessToken, startUtc, get, (page, scanned) =>
        progress({ page, scanned }),
      ),
    ),
    stage('coins', '金币流水', {
      items: [] as ReportTransaction[],
      coverage: emptyCoverage(),
    }, (progress) =>
      fetchTransactions(accessToken, window, self, get, (page, scanned) =>
        progress({ page, scanned }),
      ),
    ),
    stage('posts', '我的帖子', {
      items: [] as ReportPost[],
      coverage: emptyCoverage(),
    }, (progress) =>
      fetchPosts(
        accessToken,
        username,
        startUtc,
        get,
        (page, scanned) => progress({ page, scanned }),
      ),
    false, true),
    stage('comments', '我的评论', {
      items: [] as ReportComment[],
      coverage: emptyCoverage(),
    }, (progress) =>
      fetchComments(accessToken, username, startUtc, get, (page, scanned) =>
        progress({ page, scanned }),
      ),
    ),
    stage('followers', '粉丝名单', {
      items: [] as ReportFollower[],
      coverage: emptyCoverage(),
    }, (progress) =>
      fetchFollowers(accessToken, get, (page, scanned) => progress({ page, scanned })),
    ),
  ] as const
  const [
    profileResult,
    badgesResult,
    notificationsResult,
    coinsResult,
    postsResult,
    commentsResult,
    followersResult,
  ] = await Promise.all(stages).catch(async (error: unknown) => {
    abort.abort()
    await Promise.allSettled(stages)
    throw error
  })
  signal.throwIfAborted()

  // 先完成所有核心数据源，再把剩余预算用于逐帖详情。
  const postStats = await enrichPosts(postsResult.value.items, get, budget.remaining, (completed, total) =>
    emit({ stage: 'posts', status: 'progress', label: '我的帖子', completed, total }),
  )
  if (postsResult.error === null) emit({ stage: 'posts', status: 'done', label: '我的帖子' })

  const profile = profileFromRaw(profileResult.value, username)
  const badges = badgesResult.value
  const notifications = {
    items: notificationsResult.value.items,
    coverage: { ...notificationsResult.value.coverage, error: notificationsResult.error },
  }
  const coins = {
    items: coinsResult.value.items,
    coverage: { ...coinsResult.value.coverage, error: coinsResult.error },
  }
  const posts = {
    items: postsResult.value.items,
    coverage: { ...postsResult.value.coverage, error: postsResult.error },
  }
  const comments = {
    items: commentsResult.value.items,
    coverage: { ...commentsResult.value.coverage, error: commentsResult.error },
  }
  const followers = {
    items: followersResult.value.items,
    coverage: { ...followersResult.value.coverage, error: followersResult.error },
  }
  const sourceFailures = [
    badgesResult.error,
    notificationsResult.error,
    coinsResult.error,
    postsResult.error,
    commentsResult.error,
    followersResult.error,
  ].filter((error): error is string => error !== null)
  const failures = [...sourceFailures, ...postStats.warnings]

  return {
    username,
    generatedAt: new Date(now).toISOString(),
    window,
    profile,
    posts: posts.items,
    comments: comments.items,
    notifications: notifications.items,
    transactions: coins.items,
    badges,
    followers: followers.items,
    errors: failures,
    degraded: sourceFailures.length > 0 || postStats.failed > 0,
    coverage: {
      notifications: notifications.coverage,
      coins: coins.coverage,
      posts: posts.coverage,
      comments: comments.coverage,
      followers: followers.coverage,
    },
  }
}
