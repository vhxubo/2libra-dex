/**
 * 互动统计页（/interactions）的派生口径：打赏与表情两个方向各一份。
 *
 * 数据来自金币流水（打赏支出 `send_reward`、表情 `send_reaction` / `get_reaction`）
 * 与打赏通知（收到的打赏 `type=get_reward`），
 * 上游是 T+1 落库：今天发生的互动当天统计不到，所以页面上的「数据截至」固定为前一天，
 * 缓存也按自然日对齐。
 */
import type {
  ActivityPerson,
  ActivityStats,
  ActivityTarget,
} from '@/features/economy/useActivityStats'
import { formatAverage, formatPercent, formatRange, type RankMode } from '@/features/economy/format'

/** 榜单默认展示的条数：比徽章详情里的前 5 条看得更远。 */
export const RANK_LIMIT = 20

export interface DirectionSummary {
  /** 打赏金额 / 表情流水的金币合计（流水金额取绝对值）。 */
  coins: number
  /** 上游该原因的流水总笔数；上游没给时退回已扫描笔数。 */
  count: number
  /** 本次实际扫描到的笔数。 */
  scannedCount: number
  /** 平均每笔金币，已格式化。 */
  average: string
  /** 时间跨度：同月为 `YYYY-MM`，跨月为 `YYYY-MM 至 YYYY-MM`。 */
  range: string | null
  /** 最近一笔的日期（YYYY-MM-DD），没有记录时为 null。 */
  latestDate: string | null
  /** 是否已扫描完全部流水。 */
  complete: boolean
  /** 已扫描笔数占流水总笔数的百分比。 */
  coverage: number
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 时间戳转浏览器本地日期（YYYY-MM-DD）；流水时间带时区，按本地日切分才符合直觉。 */
export function localDate(value: string | null): string | null {
  if (value === null) return null
  const time = Date.parse(value)
  if (Number.isNaN(time)) return null
  const date = new Date(time)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/**
 * 金币流水最新能统计到的日期：永远是前一天。
 * 不依赖数据本身（长期不互动的账号最后一笔可能很早），而是由 T+1 口径决定。
 */
export function ledgerCutoff(now: Date = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  return `${day.getFullYear()}-${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`
}

export function summarizeDirection(stats: ActivityStats): DirectionSummary {
  const count = stats.totalCount > 0 ? stats.totalCount : stats.scannedCount
  return {
    coins: stats.scannedCoins,
    count,
    scannedCount: stats.scannedCount,
    average: formatAverage(stats.scannedCoins, count),
    range: formatRange(stats.firstAt, stats.lastAt),
    latestDate: localDate(stats.lastAt),
    complete: stats.complete,
    coverage: formatPercent(stats.scannedCount, Math.max(count, stats.scannedCount)),
  }
}

/** 主指标：打赏看金币，表情互动看次数。 */
export function metricValue(value: { count: number; coins: number }, mode: RankMode): number {
  return mode === 'coins' ? value.coins : value.count
}

/** 同值时用另一项兜底，保证顺序稳定。 */
function compareByMode(mode: RankMode) {
  return (a: { count: number; coins: number }, b: { count: number; coins: number }) =>
    metricValue(b, mode) - metricValue(a, mode) ||
    (mode === 'coins' ? b.count - a.count : b.coins - a.coins)
}

/**
 * 落点排名：帖子 / 评论。接口每段已经排好序，这里重新排一次是为了不依赖调用顺序
 * （合并后的榜单也要保证有序），并统一按方向的主指标取前 N。
 */
export function rankTargets(
  stats: ActivityStats,
  limit = RANK_LIMIT,
  mode: RankMode = 'coins',
): ActivityTarget[] {
  return [...stats.topTargets].sort(compareByMode(mode)).slice(0, limit)
}

/**
 * 对手方排名：只有「收到的打赏 / 收到的表情」拿得到对方，
 * 支出侧流水不记录被打赏 / 被表态的人，调用后返回空数组。
 */
export function rankPeople(
  stats: ActivityStats,
  limit = RANK_LIMIT,
  mode: RankMode = 'coins',
): ActivityPerson[] {
  return [...stats.topRecipients].sort(compareByMode(mode)).slice(0, limit)
}
