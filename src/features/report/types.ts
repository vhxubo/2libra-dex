/**
 * 周报的数据形状：与 `worker/report.ts` 的响应一一对应。
 * 客户端只消费，不重新解析上游原始字段。
 */

export interface ReportPerson {
  id: string | null
  username: string | null
  avatarUrl: string | null
  isPro: boolean
}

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

export interface ReportTransaction {
  id: string
  at: string
  amount: number
  reason: string
  title: string | null
  path: string | null
  /** 展示用短摘录（最多 120 字）。 */
  comment: string | null
  /** 词云用：金币流水里附带的评论原文（较长，不截断到展示长度）。 */
  commentText: string | null
  discount: { base: number; saved: number; extra: number } | null
  person: ReportPerson | null
}

export interface ReportPost {
  shortId: string
  title: string
  nodeName: string | null
  nodeSlug: string | null
  createdAt: string
  words: number
  /** 词云用：帖子列表自带的正文纯文本。 */
  content: string
  /** 全部回复数（含楼中楼）。 */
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
  scanned: number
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
  errors: string[]
  /** 数据源抓取失败标记；只有异常报告才提供「重新生成」。老缓存可能没有该字段。 */
  degraded?: boolean
  coverage: {
    notifications: ReportCoverage
    coins: ReportCoverage
    posts: ReportCoverage
    comments: ReportCoverage
    followers: ReportCoverage
  }
}
