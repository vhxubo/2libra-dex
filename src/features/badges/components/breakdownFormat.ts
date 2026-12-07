import type { ActivityTargetKind, ReactionKind } from '../useActivityStats'

export const numberFormat = new Intl.NumberFormat('zh-CN')

export const KIND_LABELS: Record<ActivityTargetKind, string> = {
  post: '帖子',
  comment: '评论',
  rss_article: '文章',
  other: '其他',
}

/** 构成行用完整说法，和徽章条件里的「打赏帖子 / 评论」对应。 */
export const KIND_BREAKDOWN_LABELS: Record<ActivityTargetKind, string> = {
  post: '帖子打赏',
  comment: '评论打赏',
  rss_article: '文章打赏',
  other: '其他打赏',
}

/** 表情构成里的固定说法；other 用上游原值兜底。 */
export const EMOJI_LABELS: Record<ReactionKind, string> = {
  heart: '❤️',
  link: '👍',
  other: '其他表情',
}

/** 详情里展示的榜单项数；接口每段返回 300 条，跨段合并后仍有足够余量。 */
export const VISIBLE_RANK = 5

export function formatCoins(value: number): string {
  return numberFormat.format(Math.round(value))
}

export function formatPercent(part: number, whole: number): number {
  if (whole <= 0) return 0
  return Math.min(100, Math.round((part / whole) * 100))
}

export function formatAverage(coins: number, count: number): string {
  if (count <= 0) return '0'
  const average = coins / count
  if (average >= 100) return formatCoins(average)
  return average.toFixed(1).replace(/\.0$/, '')
}

export function formatMonth(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** 时间跨度：同月只显示一个月份，跨月显示区间，缺失时为 null。 */
export function formatRange(first: string | null, last: string | null): string | null {
  if (first === null || last === null) return null
  return formatMonth(first) === formatMonth(last)
    ? formatMonth(first)
    : `${formatMonth(first)} 至 ${formatMonth(last)}`
}

/** 2libra 个人主页；榜单里的用户名都可以点开。 */
export function profileUrl(username: string): string {
  return `https://2libra.com/user/${encodeURIComponent(username)}/about`
}

export type RankMode = 'coins' | 'count'

/** 榜单主指标：打赏看金额，表态看次数。 */
export function primaryMetric(value: { count: number; coins: number }, mode: RankMode): string {
  return mode === 'coins' ? formatCoins(value.coins) : `${formatCoins(value.count)} 个`
}

export function secondaryMetric(value: { count: number; coins: number }, mode: RankMode): string {
  return mode === 'coins' ? `${formatCoins(value.count)} 笔` : `${formatCoins(value.coins)} 金币`
}
