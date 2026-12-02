/**
 * 徽章获取条件 → 个人介绍常量的归一化规则。
 *
 * 每个数值条件都拆成「常量 key + 阈值 + 比较符」：
 * - gte 对应「达到 / 及以上」；
 * - gt 对应「超过」（整数计数实际需要 target + 1 才达标）。
 * 无法从个人常量判断的条件（随机掉落、限时活动、人工授予、历史时间点）
 * 明确标成 unmeasurable，不猜测、也不算作已达标。
 */

export type ProgressComparator = 'gte' | 'gt'

export interface ProgressClause {
  /** achievement_count 中的常量 key。 */
  key: string
  /** 归一化阈值，保留条件文案里的原始数字。 */
  target: number
  comparator: ProgressComparator
  /** 条件文案里的口径说明，展示时优先于常量中文名。 */
  note?: string
}

export interface MeasuredRule {
  kind: 'all' | 'any'
  clauses: ProgressClause[]
  /** 常量只能近似反映条件时给出提示。 */
  caveat?: string
}

export interface UnmeasurableRule {
  kind: 'unmeasurable'
  /** 不能量化的原因，仅供维护者参考，不在界面展示。 */
  reason: string
}

export type BadgeProgressRule = MeasuredRule | UnmeasurableRule

export const BADGE_PROGRESS_RULES: Readonly<Record<string, BadgeProgressRule>> = {
  followers: { kind: 'all', clauses: [{ key: 'follower_count', target: 99, comparator: 'gte' }] },
  hot_and_cold: { kind: 'unmeasurable', reason: '签到与开盒时的随机掉落，个人常量无法判断' },
  year_streak: { kind: 'all', clauses: [{ key: 'max_streak', target: 365, comparator: 'gte' }] },
  grand_balance: {
    kind: 'all',
    clauses: [
      { key: 'craft_attr', target: 10, comparator: 'gte' },
      { key: 'diligence_attr', target: 10, comparator: 'gte' },
      { key: 'charm_attr', target: 10, comparator: 'gte' },
      { key: 'luck_attr', target: 10, comparator: 'gte' },
      { key: 'experience_attr', target: 10, comparator: 'gte' },
      { key: 'karma_attr', target: 10, comparator: 'gte' },
    ],
  },
  guardian: { kind: 'unmeasurable', reason: '由站点人工授予，个人常量无法判断' },
  all_rounder: {
    kind: 'all',
    clauses: [
      { key: 'craft_attr', target: 8, comparator: 'gte' },
      { key: 'diligence_attr', target: 8, comparator: 'gte' },
      { key: 'charm_attr', target: 8, comparator: 'gte' },
      { key: 'luck_attr', target: 8, comparator: 'gte' },
      { key: 'experience_attr', target: 8, comparator: 'gte' },
      { key: 'karma_attr', target: 8, comparator: 'gte' },
    ],
  },
  support: { kind: 'unmeasurable', reason: '赞助行为不在个人常量中' },
  night_owl: { kind: 'all', clauses: [{ key: 'night_post_count', target: 5, comparator: 'gte' }] },
  i_was_here: { kind: 'unmeasurable', reason: '发布评论时的随机掉落，个人常量无法判断' },
  lucker: {
    kind: 'all',
    clauses: [{ key: 'reward_pool_count', target: 50, comparator: 'gte', note: '金币池中奖次数' }],
  },
  level_10: { kind: 'all', clauses: [{ key: 'level', target: 10, comparator: 'gte' }] },
  seed_user: { kind: 'unmeasurable', reason: '需要 2026-01-01 前的发帖与评论记录，个人常量没有历史时间点' },
  chaos: { kind: 'unmeasurable', reason: '潘多拉事件随机获得，个人常量无法判断' },
  capybara: { kind: 'unmeasurable', reason: '签到时的随机掉落，个人常量无法判断' },
  horse_year: { kind: 'unmeasurable', reason: '需要指定时间区间内的登录记录，个人常量无法判断' },
  silicon_endorsed: { kind: 'unmeasurable', reason: '依赖点赞来源判定，个人常量无法判断' },
  rich: { kind: 'all', clauses: [{ key: 'coins', target: 300000, comparator: 'gt', note: '当前金币' }] },
  good_point: {
    kind: 'all',
    clauses: [{ key: 'link_reaction_in', target: 200, comparator: 'gt', note: '收到 👍' }],
  },
  guide: { kind: 'all', clauses: [{ key: 'invited_count', target: 10, comparator: 'gte' }] },
  do_me_a_favor: { kind: 'unmeasurable', reason: '在线人数刷新活动的概率奖励，个人常量无法判断' },
  go_scout_ahead: {
    kind: 'all',
    clauses: [{ key: 'top_floor_count', target: 100, comparator: 'gt', note: '前排评论数' }],
  },
  prankster: { kind: 'unmeasurable', reason: '愚人节当天限时互动获得，个人常量无法判断' },
  '20260601': { kind: 'unmeasurable', reason: '儿童节当天限时领取，个人常量无法判断' },
  mid_autumn: { kind: 'unmeasurable', reason: '中秋期间签到获得，个人常量无法判断' },
  on_time: { kind: 'unmeasurable', reason: '程序员节当天限时领取，个人常量无法判断' },
  '2libra_1': { kind: 'unmeasurable', reason: '需要指定日期的发帖记录，个人常量没有历史时间点' },
  justice: {
    kind: 'all',
    clauses: [{ key: 'review_count', target: 50, comparator: 'gt' }],
    caveat: '个人常量只提供「发起检定数」，与帖子和评论数之和可能不完全一致',
  },
  blogger: { kind: 'unmeasurable', reason: '个人博客收录属于站点审核行为，个人常量无法判断' },
  seek_balance: {
    kind: 'all',
    clauses: [
      { key: 'work_post_count', target: 10, comparator: 'gt', note: '工作区帖子数' },
      { key: 'life_post_count', target: 10, comparator: 'gt', note: '生活区帖子数' },
    ],
  },
  open_handed: {
    kind: 'all',
    clauses: [{ key: 'tip_out_coins', target: 5000, comparator: 'gt', note: '累计打赏金币数' }],
  },
  listen_to_me: { kind: 'all', clauses: [{ key: 'comment_count', target: 200, comparator: 'gt' }] },
  collector: {
    kind: 'all',
    clauses: [{ key: 'collected_count', target: 100, comparator: 'gt' }],
  },
  warm_hearted: {
    kind: 'all',
    clauses: [{ key: 'heart_reaction_out', target: 200, comparator: 'gt', note: '发送 ❤️' }],
  },
  storyteller: {
    kind: 'all',
    clauses: [{ key: 'long_post_count', target: 10, comparator: 'gt', note: '长文帖子数' }],
  },
}

export type ProgressValues = Readonly<Record<string, number>>
export type ProgressLabels = Readonly<Record<string, string>>

export interface ClauseProgress {
  key: string
  label: string
  note?: string
  value: number
  target: number
  comparator: ProgressComparator
  matched: boolean
  /** 0～1；「超过」条件在 value > target 时才算 100%。 */
  ratio: number
}

export interface BadgeProgress {
  status: 'measured' | 'unmeasurable'
  matched: boolean
  ratio: number
  clauses: ClauseProgress[]
  /** 仅供维护者参考，界面不展示「为什么测不了」。 */
  reason?: string
  caveat?: string
}

/** 上游没给中文名、或仍下发机器 key 时，界面使用的中文兜底文案。 */
const FALLBACK_LABELS: Readonly<Record<string, string>> = {
  night_post_count: '凌晨 2-6 点发帖数',
}

/** 形如 snake_case 的 key 不是可展示文案。 */
const MACHINE_KEY_PATTERN = /^[a-z][a-z0-9_]*$/

function resolveLabel(key: string, labels: ProgressLabels): string {
  const label = labels[key]
  if (label !== undefined && label.trim() !== '' && !MACHINE_KEY_PATTERN.test(label)) {
    return label
  }
  return FALLBACK_LABELS[key] ?? (label !== undefined && label.trim() !== '' ? label : key)
}

function evaluateClause(
  clause: ProgressClause,
  values: ProgressValues,
  labels: ProgressLabels,
): ClauseProgress {
  const value = values[clause.key] ?? 0
  const matched = clause.comparator === 'gt' ? value > clause.target : value >= clause.target
  const required = clause.comparator === 'gt' ? clause.target + 1 : clause.target
  const ratio = required <= 0 ? (matched ? 1 : 0) : Math.min(1, Math.max(0, value / required))
  return {
    key: clause.key,
    label: resolveLabel(clause.key, labels),
    note: clause.note,
    value,
    target: clause.target,
    comparator: clause.comparator,
    matched,
    ratio,
  }
}

/** 用个人常量逐条匹配某一枚徽章；未下发的常量按 0 处理。 */
export function evaluateBadgeProgress(
  badgeId: string,
  values: ProgressValues,
  labels: ProgressLabels = {},
): BadgeProgress {
  const rule = BADGE_PROGRESS_RULES[badgeId]
  if (rule === undefined || rule.kind === 'unmeasurable') {
    return {
      status: 'unmeasurable',
      matched: false,
      ratio: 0,
      clauses: [],
      reason: rule?.reason ?? '暂无可用的归一化匹配规则',
    }
  }
  const clauses = rule.clauses.map((clause) => evaluateClause(clause, values, labels))
  const matched =
    rule.kind === 'all' ? clauses.every((clause) => clause.matched) : clauses.some((clause) => clause.matched)
  const ratio =
    clauses.length === 0
      ? 0
      : rule.kind === 'all'
        ? Math.min(...clauses.map((clause) => clause.ratio))
        : Math.max(...clauses.map((clause) => clause.ratio))
  return {
    status: 'measured',
    matched,
    ratio,
    clauses,
    caveat: rule.caveat,
  }
}
