/**
 * 周报的派生口径：把 Worker 抓回来的 7 天原始事件流按「近 3 天 / 近 7 天」
 * 重新切窗口，算出产出、帖子表现、沟通、关系、节奏与金币六块，以及一句话概览。
 *
 * 全部只统计窗口内的事件，不做任何快照差分 / 增量 / 净增：
 * 上游没有按天的历史，累计值没有可靠的基线。
 *
 * 所有按天聚合都固定用东八区：上游的金币流水 `start_date` / `end_date`
 * 就是东八区口径，这里跟着走才不会出现「跨零点归到前一天」的错位。
 */
import type {
  ReportBadge,
  ReportComment,
  ReportPerson,
  ReportPost,
  ReportTransaction,
  UserReport,
} from './types'

export type ReportWindowDays = 3 | 7

const DAY_MS = 24 * 60 * 60 * 1000
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 时间戳 → 东八区日期（YYYY-MM-DD）。 */
export function shanghaiDate(time: number): string {
  const shifted = new Date(time + SHANGHAI_OFFSET_MS)
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`
}

/** 时间戳 → 东八区小时（0-23）。 */
export function shanghaiHour(time: number): number {
  return new Date(time + SHANGHAI_OFFSET_MS).getUTCHours()
}

export function addDays(date: string, delta: number): string {
  return shanghaiDate(Date.parse(`${date}T00:00:00+08:00`) + delta * DAY_MS)
}

/** `2026-12-10` → `12/10`。 */
export function dateLabel(date: string): string {
  const [, month, day] = date.split('-')
  return `${Number(month)}/${Number(day)}`
}

/** `2026-12-10` → `12 月 10 日`。 */
export function fullDateLabel(date: string): string {
  const [, month, day] = date.split('-')
  return `${Number(month)} 月 ${Number(day)} 日`
}

/** 数值带符号：+3 / -12 / 0。 */
export function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

/** ISO 时间 → 东八区「12 月 10 日」；解析失败返回空串。 */
export function isoDayLabel(iso: string | null): string {
  const time = iso === null ? Number.NaN : Date.parse(iso)
  return Number.isNaN(time) ? '' : fullDateLabel(shanghaiDate(time))
}

function timeOf(iso: string | null): number {
  if (iso === null) return Number.NaN
  return Date.parse(iso)
}

/* ------------------------------------------------------------------ *
 * 通知分类
 * ------------------------------------------------------------------ */

/** 别人回复我：`reply` 与「回复 + @」二选一，不会同时出现。 */
const REPLY_TYPES = new Set(['reply', 'reply_mention'])
const REACTION_TYPES = new Set(['reaction'])
const FAVORITE_TYPES = new Set(['favorite', 'comment_pin'])
const REWARD_TYPES = new Set(['get_reward'])

export interface ReceivedSummary {
  replies: number
  mentions: number
  reactions: number
  favorites: number
  follows: number
  rewards: number
  rewardCoins: number
  /** 回应过我的人（去重）：回复 / @ / 表情 / 打赏 / 关注都算。 */
  responders: number
}

/* ------------------------------------------------------------------ *
 * 金币原因字典（与 2libra web 的 COINS_CHANGE_REASON_MAP 文案一致）
 * ------------------------------------------------------------------ */

export const REASON_LABELS: Readonly<Record<string, string>> = {
  post: '发帖',
  comment: '评论',
  edit_post: '编辑帖子',
  edit_comment: '编辑评论',
  add_postscript: '添加附言',
  edit_postscript: '编辑附言',
  send_reaction: '发送表情',
  send_reward: '发送打赏',
  send_red_packet: '发送红包',
  reward_pool_create: '创建金币池',
  reward_pool_supplement: '金币池补充',
  bet_create: '创建竞猜',
  bet_participate: '参与竞猜',
  bet_invalid_penalty: '竞猜无效处罚',
  restricted_auction_win_deduct: '竞拍获胜扣除',
  restricted_auction_loser_penalty: '竞拍失败扣除',
  pin_post: '置顶',
  pin_comment: '评论置顶',
  avatar: '修改头像',
  image_upload: '图片上传',
  update_readme: '更新介绍',
  create_alias: '创建分身',
  pandora_extend: '潘多拉延期',
  content_check: '内容检定',
  attribute_check: '属性检定',
  makeup: '补签',
  showcase_bid_freeze: '橱窗出价冻结',
  get_reaction: '收到表情',
  receive_reward: '收到打赏',
  receive_red_packet: '收到红包',
  reward_pool: '金币池',
  reward_pool_refund: '金币池返还',
  bet_win: '竞猜获胜',
  bet_fee: '竞猜收益',
  bet_invalid_refund: '竞猜无效返还',
  restricted_auction_author_income: '竞拍作者收益',
  get_pin_comment: '评论被置顶',
  register: '注册',
  checkin: '签到',
  weekly_balance_reward: '每周平衡值奖励',
  daily_active_reward: '每日活跃奖励',
  inviteGain: '注册邀请',
  pro_sponsor: 'Pro 赞助赠送',
  showcase_bid_refund: '橱窗冻结退回',
  system: '系统操作',
  pandora: '潘多拉',
  suggestNode: '生成节点',
  contentFormat: '内容排版',
  badge_equip: '徽章',
  bet_lose: '竞猜失败',
  restricted_auction_win_fee: '竞拍手续费',
}

export function reasonLabel(reason: string): string {
  return REASON_LABELS[reason] ?? '其他'
}

/* ------------------------------------------------------------------ *
 * 每日序列
 * ------------------------------------------------------------------ */

export interface DailyPoint {
  date: string
  label: string
  posts: number
  comments: number
  words: number
  repliesReceived: number
  reactionsReceived: number
  follows: number
  coinsIn: number
  coinsOut: number
  /** 当天有发帖或评论。 */
  active: boolean
}

export interface ReportRange {
  start: string
  end: string
  days: ReportWindowDays
}

export function windowRange(report: UserReport, days: ReportWindowDays): ReportRange {
  const end = report.window.end
  return { start: addDays(end, -(days - 1)), end, days }
}

function inRange(iso: string | null, range: ReportRange): boolean {
  const time = timeOf(iso)
  if (Number.isNaN(time)) return false
  const date = shanghaiDate(time)
  return date >= range.start && date <= range.end
}

function emptyDay(date: string): DailyPoint {
  return {
    date,
    label: dateLabel(date),
    posts: 0,
    comments: 0,
    words: 0,
    repliesReceived: 0,
    reactionsReceived: 0,
    follows: 0,
    coinsIn: 0,
    coinsOut: 0,
    active: false,
  }
}

export function buildDailySeries(report: UserReport, range: ReportRange): DailyPoint[] {
  const days: DailyPoint[] = []
  for (let index = 0; index < range.days; index += 1) {
    days.push(emptyDay(addDays(range.start, index)))
  }
  const byDate = new Map(days.map((day) => [day.date, day]))
  const dayOf = (iso: string | null): DailyPoint | null => {
    const time = timeOf(iso)
    if (Number.isNaN(time)) return null
    return byDate.get(shanghaiDate(time)) ?? null
  }

  for (const post of report.posts) {
    const day = dayOf(post.createdAt)
    if (day === null) continue
    day.posts += 1
    day.words += post.words
  }
  for (const comment of report.comments) {
    const day = dayOf(comment.createdAt)
    if (day === null) continue
    day.comments += 1
    day.words += comment.words
  }
  for (const notification of report.notifications) {
    const day = dayOf(notification.at)
    if (day === null) continue
    if (REPLY_TYPES.has(notification.type)) day.repliesReceived += 1
    else if (REACTION_TYPES.has(notification.type)) day.reactionsReceived += 1
    else if (notification.type === 'follow') day.follows += 1
  }
  for (const transaction of report.transactions) {
    const day = dayOf(transaction.at)
    if (day === null) continue
    if (transaction.amount >= 0) day.coinsIn += transaction.amount
    else day.coinsOut += Math.abs(transaction.amount)
  }
  for (const day of days) day.active = day.posts + day.comments > 0
  return days
}

/* ------------------------------------------------------------------ *
 * 产出与节奏
 * ------------------------------------------------------------------ */

export interface HourHeatmap {
  /** 行 = 窗口内的日期（升序），列 = 东八区 0-23 点。 */
  rows: Array<{ date: string; label: string; hours: number[] }>
  max: number
  total: number
  /** 最活跃的时段（0-23），无数据时为 null。 */
  peakHour: number | null
}

export interface OutputSummary {
  posts: number
  comments: number
  words: number
  activeDays: number
  longestStreak: number
  postList: ReportPost[]
  commentList: ReportComment[]
  nodes: Array<{ name: string; slug: string | null; count: number; words: number }>
  heatmap: HourHeatmap
  series: DailyPoint[]
}

function buildHeatmap(
  range: ReportRange,
  posts: ReportPost[],
  comments: ReportComment[],
): HourHeatmap {
  const rows: HourHeatmap['rows'] = []
  for (let index = 0; index < range.days; index += 1) {
    const date = addDays(range.start, index)
    rows.push({ date, label: dateLabel(date), hours: Array.from({ length: 24 }, () => 0) })
  }
  const rowOf = new Map(rows.map((row) => [row.date, row]))
  const add = (iso: string): void => {
    const time = timeOf(iso)
    if (Number.isNaN(time)) return
    const row = rowOf.get(shanghaiDate(time))
    if (row === undefined) return
    row.hours[shanghaiHour(time)] += 1
  }
  posts.forEach((post) => add(post.createdAt))
  comments.forEach((comment) => add(comment.createdAt))

  let max = 0
  let total = 0
  const byHour = Array.from({ length: 24 }, () => 0)
  for (const row of rows) {
    row.hours.forEach((value, hour) => {
      if (value > max) max = value
      total += value
      byHour[hour] += value
    })
  }
  let peakHour: number | null = null
  let peak = 0
  byHour.forEach((value, hour) => {
    if (value > peak) {
      peak = value
      peakHour = hour
    }
  })
  return { rows, max, total, peakHour }
}

function longestStreak(series: DailyPoint[]): number {
  let best = 0
  let current = 0
  for (const day of series) {
    if (day.active) {
      current += 1
      if (current > best) best = current
    } else {
      current = 0
    }
  }
  return best
}

export function summarizeOutput(
  report: UserReport,
  range: ReportRange,
  series: DailyPoint[],
): OutputSummary {
  const postList = report.posts
    .filter((post) => inRange(post.createdAt, range))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const commentList = report.comments
    .filter((comment) => inRange(comment.createdAt, range))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

  const nodeMap = new Map<string, { name: string; slug: string | null; count: number; words: number }>()
  for (const post of postList) {
    const key = post.nodeSlug ?? post.nodeName ?? '未分类'
    const entry = nodeMap.get(key) ?? {
      name: post.nodeName ?? '未分类',
      slug: post.nodeSlug,
      count: 0,
      words: 0,
    }
    entry.count += 1
    entry.words += post.words
    nodeMap.set(key, entry)
  }

  return {
    posts: postList.length,
    comments: commentList.length,
    words: postList.reduce((sum, post) => sum + post.words, 0) +
      commentList.reduce((sum, comment) => sum + comment.words, 0),
    activeDays: series.filter((day) => day.active).length,
    longestStreak: longestStreak(series),
    postList,
    commentList,
    nodes: [...nodeMap.values()].sort((a, b) => b.count - a.count || b.words - a.words),
    heatmap: buildHeatmap(range, postList, commentList),
    series,
  }
}

/* ------------------------------------------------------------------ *
 * 帖子表现：正文（字数）与回复数，按时间与分区交叉
 * ------------------------------------------------------------------ */

export interface PostPerformanceCell {
  posts: number
  replies: number
}

export interface PostPerformanceSummary {
  /** 窗口内的帖子，按发布时间倒序。 */
  posts: ReportPost[]
  totalReplies: number
  /** 帖子正文总字数（不含评论）。 */
  totalWords: number
  /** 篇均回复（保留一位小数）。 */
  averageReplies: number
  /** 至少收到一条回复的帖子数。 */
  repliedPosts: number
  /** 有回复的帖子占比（百分比，保留一位小数）；没有发帖时为 null。 */
  repliedRate: number | null
  /** 回复最多的帖子；没有发帖时为 null。 */
  topPost: ReportPost | null
  byNode: Array<{
    name: string
    slug: string | null
    posts: number
    replies: number
  }>
  /** 行 = 分区，列 = 窗口内的日期；单元格同时带两种口径，前端切换。 */
  matrix: {
    dates: Array<{ date: string; label: string }>
    rows: Array<{ name: string; slug: string | null; cells: PostPerformanceCell[] }>
  }
}

function emptyCell(): PostPerformanceCell {
  return { posts: 0, replies: 0 }
}

function addPostToCell(cell: PostPerformanceCell, post: ReportPost): void {
  cell.posts += 1
  cell.replies += post.commentCount
}

const MATRIX_NODE_ROWS = 7

export function summarizePostPerformance(
  report: UserReport,
  range: ReportRange,
): PostPerformanceSummary {
  const posts = report.posts
    .filter((post) => inRange(post.createdAt, range))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

  const dates = Array.from({ length: range.days }, (_, index) => {
    const date = addDays(range.start, index)
    return { date, label: dateLabel(date) }
  })
  const dateIndex = new Map(dates.map((entry, index) => [entry.date, index]))

  interface NodeAccumulator {
    name: string
    slug: string | null
    cells: PostPerformanceCell[]
    total: PostPerformanceCell
  }
  const nodes = new Map<string, NodeAccumulator>()
  let totalReplies = 0
  let totalWords = 0
  let repliedPosts = 0
  let topPost: ReportPost | null = null

  for (const post of posts) {
    const key = post.nodeSlug ?? post.nodeName ?? '__none__'
    const entry = nodes.get(key) ?? {
      name: post.nodeName ?? '未分类',
      slug: post.nodeSlug,
      cells: dates.map(() => emptyCell()),
      total: emptyCell(),
    }
    const index = dateIndex.get(shanghaiDate(Date.parse(post.createdAt)))
    if (index !== undefined) addPostToCell(entry.cells[index], post)
    addPostToCell(entry.total, post)
    nodes.set(key, entry)

    totalReplies += post.commentCount
    totalWords += post.words
    if (post.commentCount > 0) repliedPosts += 1
    if (topPost === null || post.commentCount > topPost.commentCount) topPost = post
  }

  const ranked = [...nodes.values()].sort(
    (a, b) => b.total.replies - a.total.replies || b.total.posts - a.total.posts,
  )
  const visible = ranked.slice(0, MATRIX_NODE_ROWS)
  const rest = ranked.slice(MATRIX_NODE_ROWS)
  const rows = visible.map((node) => ({ name: node.name, slug: node.slug, cells: node.cells }))
  if (rest.length > 0) {
    const merged = dates.map(() => emptyCell())
    for (const node of rest) {
      node.cells.forEach((cell, index) => {
        const target = merged[index]
        target.posts += cell.posts
        target.replies += cell.replies
      })
    }
    rows.push({ name: '其他分区', slug: null, cells: merged })
  }

  return {
    posts,
    totalReplies,
    totalWords,
    averageReplies: posts.length === 0 ? 0 : Math.round((totalReplies / posts.length) * 10) / 10,
    repliedPosts,
    repliedRate: posts.length === 0 ? null : Math.round((repliedPosts / posts.length) * 1000) / 10,
    topPost,
    byNode: ranked.map((node) => ({
      name: node.name,
      slug: node.slug,
      posts: node.total.posts,
      replies: node.total.replies,
    })),
    matrix: { dates, rows },
  }
}

/* ------------------------------------------------------------------ *
 * 沟通：互动对象与亲密度
 * ------------------------------------------------------------------ */

export interface IntimatePerson {
  key: string
  id: string | null
  username: string | null
  avatarUrl: string | null
  isPro: boolean
  score: number
  /** 归一化到 0-100 的亲密度。 */
  intimacy: number
  tier: string
  received: {
    replies: number
    mentions: number
    reactions: number
    favorites: number
    follows: number
    rewards: number
    rewardCoins: number
  }
  sent: { rewards: number; rewardCoins: number }
  mutualFollow: boolean
  /** 有来有往：互关，或我打赏过对方。 */
  bidirectional: boolean
  lastAt: string | null
  /** 展示用的短标签，如「回复 3」「打赏 120」。 */
  tags: string[]
}

export interface CommunicationSummary {
  received: ReceivedSummary
  people: IntimatePerson[]
  /** 关系网络的中心节点（自己）。 */
  self: { username: string; avatarUrl: string | null; isPro: boolean }
  /** 有来有往的人数。 */
  bidirectional: number
  /** 双向占比（0-100）。 */
  bidirectionalRatio: number
  totalPeople: number
  /** 互动总次数（不含打赏金额）。 */
  totalInteractions: number
}

const PERSON_WEIGHT = {
  reply: 3,
  mention: 3,
  reaction: 1,
  favorite: 2,
  follow: 2,
  reward: 2,
} as const

function emptyReceived(): ReceivedSummary {
  return {
    replies: 0,
    mentions: 0,
    reactions: 0,
    favorites: 0,
    follows: 0,
    rewards: 0,
    rewardCoins: 0,
    responders: 0,
  }
}

interface MutablePerson extends Omit<IntimatePerson, 'intimacy' | 'tier' | 'tags' | 'score'> {
  score: number
}

function personKey(person: ReportPerson): string {
  return person.id ?? person.username ?? '__unknown__'
}

function tierOf(intimacy: number): string {
  if (intimacy >= 70) return '灵魂搭子'
  if (intimacy >= 40) return '常来往'
  if (intimacy >= 15) return '有互动'
  return '点头之交'
}

function buildTags(person: MutablePerson): string[] {
  const tags: string[] = []
  if (person.received.replies > 0) tags.push(`回复 ${person.received.replies}`)
  if (person.received.mentions > 0) tags.push(`@ ${person.received.mentions}`)
  if (person.received.reactions > 0) tags.push(`表态 ${person.received.reactions}`)
  if (person.received.favorites > 0) tags.push(`收藏 ${person.received.favorites}`)
  if (person.received.rewards > 0) tags.push(`打赏我 ${person.received.rewardCoins}`)
  if (person.sent.rewards > 0) tags.push(`我打赏 ${person.sent.rewardCoins}`)
  if (person.mutualFollow) tags.push('互关')
  return tags.slice(0, 4)
}

export function summarizeCommunication(
  report: UserReport,
  range: ReportRange,
): CommunicationSummary {
  const received = emptyReceived()
  const people = new Map<string, MutablePerson>()
  const responders = new Set<string>()
  let totalInteractions = 0

  const ensure = (person: ReportPerson): MutablePerson | null => {
    if (person.username !== null && person.username.toLowerCase() === report.username.toLowerCase()) {
      return null
    }
    const key = personKey(person)
    if (key === '__unknown__') return null
    const existing = people.get(key)
    if (existing !== undefined) {
      if (existing.avatarUrl === null) existing.avatarUrl = person.avatarUrl
      if (person.isPro) existing.isPro = true
      return existing
    }
    const created: MutablePerson = {
      key,
      id: person.id,
      username: person.username,
      avatarUrl: person.avatarUrl,
      isPro: person.isPro,
      score: 0,
      received: {
        replies: 0,
        mentions: 0,
        reactions: 0,
        favorites: 0,
        follows: 0,
        rewards: 0,
        rewardCoins: 0,
      },
      sent: { rewards: 0, rewardCoins: 0 },
      mutualFollow: false,
      bidirectional: false,
      lastAt: null,
    }
    people.set(key, created)
    return created
  }

  for (const notification of report.notifications) {
    if (!inRange(notification.at, range)) continue
    const person = notification.from
    const entry = person === null ? null : ensure(person)
    if (notification.type === 'reply' || notification.type === 'reply_mention') {
      received.replies += 1
      totalInteractions += 1
      if (person !== null) responders.add(personKey(person))
      if (entry !== null) {
        entry.received.replies += 1
        entry.score += PERSON_WEIGHT.reply
      }
    } else if (notification.type === 'mention') {
      received.mentions += 1
      totalInteractions += 1
      if (person !== null) responders.add(personKey(person))
      if (entry !== null) {
        entry.received.mentions += 1
        entry.score += PERSON_WEIGHT.mention
      }
    } else if (REACTION_TYPES.has(notification.type)) {
      received.reactions += 1
      totalInteractions += 1
      if (person !== null) responders.add(personKey(person))
      if (entry !== null) {
        entry.received.reactions += 1
        entry.score += PERSON_WEIGHT.reaction
      }
    } else if (FAVORITE_TYPES.has(notification.type)) {
      received.favorites += 1
      totalInteractions += 1
      if (person !== null) responders.add(personKey(person))
      if (entry !== null) {
        entry.received.favorites += 1
        entry.score += PERSON_WEIGHT.favorite
      }
    } else if (notification.type === 'follow') {
      received.follows += 1
      totalInteractions += 1
      if (person !== null) responders.add(personKey(person))
      if (entry !== null) {
        entry.received.follows += 1
        entry.score += PERSON_WEIGHT.follow
      }
    } else if (REWARD_TYPES.has(notification.type)) {
      const coins = notification.amount ?? 0
      received.rewards += 1
      received.rewardCoins += coins
      totalInteractions += 1
      if (person !== null) responders.add(personKey(person))
      if (entry !== null) {
        entry.received.rewards += 1
        entry.received.rewardCoins += coins
        entry.score += PERSON_WEIGHT.reward + Math.min(8, coins / 20)
      }
    }
    if (entry !== null) {
      const at = notification.at
      if (entry.lastAt === null || Date.parse(at) > Date.parse(entry.lastAt)) entry.lastAt = at
    }
  }

  // 我打赏给对方：金币流水是唯一可靠的「发出」证据（回复目标作者接口不返回）。
  for (const transaction of report.transactions) {
    if (transaction.reason !== 'send_reward') continue
    if (!inRange(transaction.at, range)) continue
    if (transaction.person === null) continue
    const entry = ensure(transaction.person)
    if (entry === null) continue
    const coins = Math.abs(transaction.amount)
    entry.sent.rewards += 1
    entry.sent.rewardCoins += coins
    entry.score += PERSON_WEIGHT.reward + Math.min(8, coins / 20)
    if (entry.lastAt === null || Date.parse(transaction.at) > Date.parse(entry.lastAt)) {
      entry.lastAt = transaction.at
    }
  }

  // 互关：粉丝名单里 is_following 为 true，说明我也关注了对方。
  const mutual = new Set(
    report.followers
      .filter((follower) => follower.isFollowing)
      .map((follower) => follower.username.toLowerCase()),
  )
  for (const entry of people.values()) {
    if (entry.username !== null && mutual.has(entry.username.toLowerCase())) {
      entry.mutualFollow = true
      entry.score += 3
    }
    entry.bidirectional = entry.mutualFollow || entry.sent.rewards > 0
  }

  const ranked = [...people.values()].sort((a, b) => b.score - a.score)
  const maxScore = ranked[0]?.score ?? 0
  const list: IntimatePerson[] = ranked.map((entry) => {
    const intimacy = maxScore <= 0 ? 0 : Math.max(1, Math.round((entry.score / maxScore) * 100))
    return {
      ...entry,
      intimacy,
      tier: tierOf(intimacy),
      tags: buildTags(entry),
    }
  })
  const bidirectional = list.filter((person) => person.bidirectional).length
  received.responders = responders.size
  return {
    received,
    people: list,
    self: {
      username: report.profile.username,
      avatarUrl: report.profile.avatarUrl,
      isPro: report.profile.isPro,
    },
    bidirectional,
    bidirectionalRatio:
      list.length === 0 ? 0 : Math.round((bidirectional / list.length) * 100),
    totalPeople: list.length,
    totalInteractions,
  }
}

/* ------------------------------------------------------------------ *
 * 关系：新增粉丝 / 回关率
 * ------------------------------------------------------------------ */

export interface FollowerEvent {
  username: string
  avatarUrl: string | null
  isPro: boolean
  /** 对方关注我的日期（东八区口径来自 followedAt / 通知时间）。 */
  at: string
  /** 我是否已回关；粉丝名单未覆盖时为 null。 */
  followedBack: boolean | null
}

export interface RelationshipSummary {
  newFollowers: FollowerEvent[]
  /** 窗口内新增粉丝数（按对方的关注日期落窗口）。 */
  newFollowerCount: number
  /** 回关率（0-100）：只在名单覆盖到的人里算。 */
  followBackRate: number | null
  followBackCount: number
  followBackKnown: number
  /** 当前粉丝总数（累计值，不做净增）。 */
  followerTotal: number | null
}

/**
 * 新粉丝直接看「对方关注的日期」：
 * 粉丝名单自带 `followedAt`，落在窗口内就算新增；名单被截断时，
 * 再用 `type=follow` 通知补上漏掉的人（通知时间就是关注时间）。
 */
export function summarizeRelationship(
  report: UserReport,
  range: ReportRange,
): RelationshipSummary {
  const followerIndex = new Map(
    report.followers.map((follower) => [follower.username.toLowerCase(), follower]),
  )
  const seen = new Set<string>()
  const newFollowers: FollowerEvent[] = []

  for (const follower of report.followers) {
    if (!inRange(follower.followedAt, range)) continue
    const key = follower.username.toLowerCase()
    seen.add(key)
    newFollowers.push({
      username: follower.username,
      avatarUrl: follower.avatarUrl,
      isPro: follower.isPro,
      at: follower.followedAt as string,
      followedBack: follower.isFollowing,
    })
  }

  for (const notification of report.notifications) {
    if (notification.type !== 'follow') continue
    if (!inRange(notification.at, range)) continue
    const person = notification.from
    if (person === null || person.username === null) continue
    const key = person.username.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const known = followerIndex.get(key)
    newFollowers.push({
      username: person.username,
      avatarUrl: person.avatarUrl ?? known?.avatarUrl ?? null,
      isPro: person.isPro || known?.isPro === true,
      at: notification.at,
      followedBack: known === undefined ? null : known.isFollowing,
    })
  }

  newFollowers.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const known = newFollowers.filter((follower) => follower.followedBack !== null)
  const followedBack = known.filter((follower) => follower.followedBack === true).length

  return {
    newFollowers,
    newFollowerCount: newFollowers.length,
    followBackRate: known.length === 0 ? null : Math.round((followedBack / known.length) * 100),
    followBackCount: followedBack,
    followBackKnown: known.length,
    followerTotal: report.profile.followerCount,
  }
}

/* ------------------------------------------------------------------ *
 * 金币
 * ------------------------------------------------------------------ */

export interface CoinReason {
  reason: string
  label: string
  direction: 'in' | 'out' | 'both'
  count: number
  coins: number
}

export interface RewardPerson {
  key: string
  username: string | null
  avatarUrl: string | null
  isPro: boolean
  count: number
  coins: number
}

export interface RewardTarget {
  key: string
  title: string
  path: string | null
  count: number
  coins: number
}

export interface CoinSummary {
  income: number
  expense: number
  net: number
  /** 因徽章属性 / 潘多拉修正少扣的金币。 */
  saved: number
  /** 实际扣费高于标价的溢价部分。 */
  extra: number
  reasons: CoinReason[]
  /** 打赏支出：流水给不出「打赏给谁」，只按笔数与落点内容汇总。 */
  tipsOut: {
    coins: number
    count: number
    average: number
    targets: RewardTarget[]
  }
  tipsIn: {
    coins: number
    count: number
    /** 通知里没有打赏人（系统 / 分身缺字段）的笔数。 */
    unknown: number
    people: RewardPerson[]
  }
  transactions: ReportTransaction[]
}

const INCOME_REASONS = new Set([
  'get_reaction',
  'receive_reward',
  'receive_red_packet',
  'reward_pool',
  'reward_pool_refund',
  'bet_win',
  'bet_fee',
  'bet_invalid_refund',
  'restricted_auction_author_income',
  'get_pin_comment',
  'register',
  'checkin',
  'weekly_balance_reward',
  'daily_active_reward',
  'inviteGain',
  'pro_sponsor',
  'showcase_bid_refund',
])

const EXPENSE_REASONS = new Set([
  'post',
  'comment',
  'edit_post',
  'edit_comment',
  'add_postscript',
  'edit_postscript',
  'send_reaction',
  'send_reward',
  'send_red_packet',
  'reward_pool_create',
  'reward_pool_supplement',
  'bet_create',
  'bet_participate',
  'bet_invalid_penalty',
  'restricted_auction_win_deduct',
  'restricted_auction_loser_penalty',
  'pin_post',
  'pin_comment',
  'avatar',
  'image_upload',
  'update_readme',
  'create_alias',
  'pandora_extend',
  'content_check',
  'attribute_check',
  'makeup',
  'showcase_bid_freeze',
  'suggestNode',
  'contentFormat',
  'badge_equip',
  'bet_lose',
  'restricted_auction_win_fee',
])

function reasonDirection(reason: string, amount: number): 'in' | 'out' | 'both' {
  if (INCOME_REASONS.has(reason)) return 'in'
  if (EXPENSE_REASONS.has(reason)) return 'out'
  if (amount >= 0) return 'in'
  return 'out'
}

export function summarizeCoins(report: UserReport, range: ReportRange): CoinSummary {
  const transactions = report.transactions
    .filter((transaction) => inRange(transaction.at, range))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

  let income = 0
  let expense = 0
  let saved = 0
  let extra = 0
  const reasons = new Map<string, CoinReason>()
  const tipsInPeople = new Map<string, RewardPerson>()
  const tipsOutTargets = new Map<string, RewardTarget>()
  let tipsOutCoins = 0
  let tipsOutCount = 0
  let tipsInCoins = 0
  let tipsInCount = 0
  let tipsInUnknown = 0

  for (const transaction of transactions) {
    const coins = Math.abs(transaction.amount)
    if (transaction.amount >= 0) income += transaction.amount
    else expense += coins
    if (transaction.discount !== null) {
      saved += transaction.discount.saved
      extra += transaction.discount.extra
    }

    const entry = reasons.get(transaction.reason) ?? {
      reason: transaction.reason,
      label: reasonLabel(transaction.reason),
      direction: reasonDirection(transaction.reason, transaction.amount),
      count: 0,
      coins: 0,
    }
    entry.count += 1
    entry.coins += coins
    reasons.set(transaction.reason, entry)

    if (transaction.reason === 'send_reward') {
      tipsOutCoins += coins
      tipsOutCount += 1
      // 打赏流水拿不到「给谁」（reward_user / from_user 常常为空），只按内容落点聚合。
      const targetKey = transaction.path ?? transaction.title ?? '__unknown__'
      if (transaction.title !== null || transaction.path !== null) {
        const target = tipsOutTargets.get(targetKey) ?? {
          key: targetKey,
          title: transaction.title ?? transaction.comment ?? '未标注内容',
          path: transaction.path,
          count: 0,
          coins: 0,
        }
        target.count += 1
        target.coins += coins
        tipsOutTargets.set(targetKey, target)
      }
    }
  }

  /*
   * 收到打赏改从**打赏通知**取人，不再读流水的 `person`：
   * `receive_reward` 只说明「有金币进账」，它的 reward_user / from_user 并不保证是打赏人
   * （金币池分账、红包、系统补发也会落到同一 reason 上，字段里是发起方或内容作者），
   * 直接按流水归属会凭空出现「从没打赏过的人」。通知 `type=get_reward` 才是真实打赏事件，
   * 与互动统计页、赞助墙、徽章明细同一口径。
   */
  for (const notification of report.notifications) {
    if (notification.type !== 'get_reward') continue
    if (!inRange(notification.at, range)) continue
    const coins = Math.max(0, notification.amount ?? 0)
    tipsInCount += 1
    tipsInCoins += coins
    const person = notification.from
    if (person === null) {
      tipsInUnknown += 1
      continue
    }
    if (
      person.username !== null &&
      person.username.toLowerCase() === report.username.toLowerCase()
    ) {
      continue
    }
    const key = personKey(person)
    if (key === '__unknown__') {
      tipsInUnknown += 1
      continue
    }
    const existing = tipsInPeople.get(key) ?? {
      key,
      username: person.username,
      avatarUrl: person.avatarUrl,
      isPro: person.isPro,
      count: 0,
      coins: 0,
    }
    existing.count += 1
    existing.coins += coins
    if (person.isPro) existing.isPro = true
    if (existing.avatarUrl === null) existing.avatarUrl = person.avatarUrl
    tipsInPeople.set(key, existing)
  }

  return {
    income,
    expense,
    net: income - expense,
    saved,
    extra,
    reasons: [...reasons.values()].sort((a, b) => b.coins - a.coins),
    tipsOut: {
      coins: tipsOutCoins,
      count: tipsOutCount,
      average: tipsOutCount === 0 ? 0 : Math.round(tipsOutCoins / tipsOutCount),
      targets: [...tipsOutTargets.values()].sort((a, b) => b.coins - a.coins).slice(0, 6),
    },
    tipsIn: {
      coins: tipsInCoins,
      count: tipsInCount,
      unknown: tipsInUnknown,
      people: [...tipsInPeople.values()].sort((a, b) => b.coins - a.coins).slice(0, 8),
    },
    transactions,
  }
}

/* ------------------------------------------------------------------ *
 * 徽章与等级
 * ------------------------------------------------------------------ */

export interface BadgeLevelSummary {
  earned: ReportBadge[]
  total: number
  equipped: Array<{ name: string; iconUrl: string | null }>
  level: number | null
  levelUps: Array<{ at: string; level: number | null }>
}

export function summarizeBadgesAndLevel(
  report: UserReport,
  range: ReportRange,
): BadgeLevelSummary {
  const earned = report.badges
    .filter((badge) => inRange(badge.achievedAt, range))
    .sort((a, b) => Date.parse(b.achievedAt ?? '') - Date.parse(a.achievedAt ?? ''))
  const levelUps = report.notifications
    .filter((notification) => notification.type === 'level_up' && inRange(notification.at, range))
    .map((notification) => ({ at: notification.at, level: notification.level }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return {
    earned,
    total: report.badges.length,
    equipped: report.profile.equippedBadges,
    level: report.profile.level,
    levelUps,
  }
}

/* ------------------------------------------------------------------ *
 * 组装
 * ------------------------------------------------------------------ */

export interface ReportView {
  days: ReportWindowDays
  range: ReportRange
  overview: string
  output: OutputSummary
  performance: PostPerformanceSummary
  communication: CommunicationSummary
  relationship: RelationshipSummary
  coins: CoinSummary
  badges: BadgeLevelSummary
  /** 数据不完整时的提示（数据源降级 / 翻页截断）。 */
  warnings: string[]
}

/** 一句话概览：本周发了 X 帖、Y 条评论，被 Z 人回应，净收益多少金币。 */
export function buildOverview(
  days: ReportWindowDays,
  output: OutputSummary,
  received: ReceivedSummary,
  coins: CoinSummary,
): string {
  const parts = [`这 ${days} 天发了 ${output.posts} 帖、${output.comments} 条评论`]
  parts.push(received.responders > 0 ? `被 ${received.responders} 人回应` : '还没有人回应')
  if (coins.net > 0) parts.push(`净赚 ${Math.round(coins.net)} 金币`)
  else if (coins.net < 0) parts.push(`净支出 ${Math.abs(Math.round(coins.net))} 金币`)
  else parts.push('金币收支打平')
  return `${parts.join('，')}。`
}

function buildWarnings(report: UserReport): string[] {
  const warnings: string[] = [...report.errors]
  if (report.coverage.notifications.truncated) {
    warnings.push('通知只回溯到 20 页（1000 条），更早的互动未纳入统计')
  }
  if (report.coverage.coins.truncated) {
    warnings.push('金币流水只扫描到 10 页（500 笔），收支合计可能偏小')
  }
  if (report.coverage.posts.truncated) warnings.push('帖子列表未翻完，产出统计可能偏少')
  if (report.coverage.comments.truncated) warnings.push('评论只取最近 100 条（按时间倒序），更早的评论未纳入字数与时段统计')
  if (report.coverage.followers.truncated) {
    warnings.push('粉丝名单只取了前 100 人，回关率按已覆盖部分计算')
  }
  return warnings
}

export function deriveReport(report: UserReport, days: ReportWindowDays): ReportView {
  // 兼容旧缓存：老版本的帖子没有 commentCount 归一化，undefined 会让合计变成 NaN。
  const safe: UserReport = {
    ...report,
    posts: report.posts.map((post) => ({
      ...post,
      commentCount:
        typeof post.commentCount === 'number' && Number.isFinite(post.commentCount)
          ? post.commentCount
          : 0,
      words: typeof post.words === 'number' && Number.isFinite(post.words) ? post.words : 0,
    })),
  }
  const range = windowRange(safe, days)
  const series = buildDailySeries(safe, range)
  const output = summarizeOutput(safe, range, series)
  const performance = summarizePostPerformance(safe, range)
  const communication = summarizeCommunication(safe, range)
  const relationship = summarizeRelationship(safe, range)
  const coins = summarizeCoins(safe, range)
  const badges = summarizeBadgesAndLevel(safe, range)
  return {
    days,
    range,
    overview: buildOverview(days, output, communication.received, coins),
    output,
    performance,
    communication,
    relationship,
    coins,
    badges,
    warnings: buildWarnings(safe),
  }
}
