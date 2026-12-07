import type { ActivityType, ReactionKind } from './useActivityStats'

export type ReactionBadgeId = 'warm_hearted' | 'good_point'

/** 与徽章条件口径一致的个人常量 key（送出 ❤️ / 收到 👍 的累计值）。 */
export const REACTION_TOTAL_KEY: Readonly<Record<ReactionBadgeId, string>> = {
  warm_hearted: 'heart_reaction_out',
  good_point: 'link_reaction_in',
}

export interface ReactionConfig {
  type: ActivityType
  emoji: ReactionKind
  /** 面板标题。 */
  heading: string
  /** 汇总行左侧文案。 */
  totalLabel: string
  loginPrompt: string
  scopeHint: string
  /** 构成标题：送出看「去向」，收到看「来源」。 */
  kindTitle: string
  targetTitle: string
  peopleTitle: string
  emptyHint: string
  footnote: string
}

export const REACTION_CONFIG: Readonly<Record<ReactionBadgeId, ReactionConfig>> = {
  warm_hearted: {
    type: 'reaction_out',
    emoji: 'heart',
    heading: '❤️ 送给了谁',
    totalLabel: '累计送出 ❤️',
    loginPrompt: '登录后可以看清每一个 ❤️ 送给了谁、哪些帖子收到的 ❤️ 最多。',
    scopeHint: '需要额外授权读取金币流水；只读流水，不会发起任何表态。',
    kindTitle: '去向构成',
    targetTitle: '送出最多的地方',
    peopleTitle: '送给最多的人',
    emptyHint: '还没有送出 ❤️。在帖子或评论上表态后，这里会显示每一个的去向。',
    footnote:
      '按金币流水（send_reaction）统计，T+1 更新，今天及未同步的表态不计入；同一帖子或评论的多次表态会合并。点击用户名可在 2libra 查看对方主页。',
  },
  good_point: {
    type: 'reaction_in',
    emoji: 'link',
    heading: '👍 是谁给的',
    totalLabel: '累计收到 👍',
    loginPrompt: '登录后可以看清每一个 👍 来自谁、哪些帖子收到的 👍 最多。',
    scopeHint: '需要额外授权读取金币流水；只读流水，不会发起任何表态。',
    kindTitle: '来源构成',
    targetTitle: '收到最多的地方',
    peopleTitle: '谁给的最多',
    emptyHint: '还没有收到 👍。别人给你的帖子或评论点赞后，这里会显示每一个来源。',
    footnote:
      '按金币流水（get_reaction）统计，T+1 更新，今天及未同步的表态不计入；同一帖子或评论的多次表态会合并。点击用户名可在 2libra 查看对方主页。',
  },
}
