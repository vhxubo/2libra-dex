/** 赞助墙的共享类型：打赏通知聚合与渲染都用这一套。 */

/** 生成阶段：流式接口按顺序回传，前端据此显示进度。 */
export type WallStage = 'scan' | 'avatars' | 'render'

/** 一位赞助者（按打赏人聚合后的一行）。 */
export interface WallSponsor {
  id: string | null
  username: string | null
  avatarUrl: string | null
  /** 2Libra Pro 标识，渲染时在头像右下角叠加官方 Pro 徽标。 */
  isPro?: boolean
  /** 累计打赏金币。 */
  coins: number
  /** 打赏笔数。 */
  count: number
  /** 最近一次打赏时间（上游原始字符串）。 */
  lastAt: string | null
}

export interface WallStats {
  totalCoins: number
  /** 上游 `type=get_reward` 的通知总条数。 */
  totalTransactions: number
  /** 实际扫描到的通知页数与上游总页数。 */
  scannedPages: number
  totalPages: number
  /** 因页数上限没有扫完，墙只覆盖最近的一部分打赏。 */
  truncated: boolean
  /** 自己打赏自己的通知数，已排除。 */
  skippedSelf: number
}
