const API_BASE = 'https://2libra.com/api/v1'

/** 2libra 开放 API 统一信封。 */
interface ApiEnvelope<T> {
  c: number
  m?: string
  /** 机器可读错误码，只在 /api/v1/* 下出现。 */
  code?: string
  d?: T
}

/** 个人介绍接口下发的渲染素材：常量占位符取值与中文名。 */
interface AboutData {
  achievement_count?: unknown
  constantsLabel?: unknown
}

export interface ProgressMetric {
  key: string
  label: string
  /** 归一化后的数值，直接用于徽章条件匹配。 */
  value: number
}

/**
 * 个人介绍模板可用的数值常量白名单。顺序即返回顺序；
 * 未下发的 key 由前端按 0 处理，与预览渲染器对未命中占位符的处理一致。
 */
const PROGRESS_KEYS = [
  'level',
  'exp',
  'coins',
  'streak',
  'max_streak',
  'post_count',
  'comment_count',
  'tip_out_coins',
  'tip_in_coins',
  'collected_count',
  'was_collected_count',
  'follower_count',
  'following_count',
  'invited_count',
  'heart_reaction_out',
  'heart_reaction_in',
  'link_reaction_out',
  'link_reaction_in',
  'life_post_count',
  'work_post_count',
  'work_comments_count',
  'long_post_count',
  'night_post_count',
  'review_count',
  'reward_pool_count',
  'vote_count',
  'lottery_win_count',
  'bet_win_count',
  'top_floor_count',
  'life_reward_coins_in',
  'work_reward_coins_in',
  'all_coins_in',
  'all_coins_out',
  'work_emojis_in',
  'life_emojis_in',
  'life_comments_count',
  'emojis_out',
  'd20_count',
  'd0_count',
  'd20_win_count',
  'craft_attr',
  'diligence_attr',
  'charm_attr',
  'luck_attr',
  'experience_attr',
  'karma_attr',
] as const

/** 2libra 开放 API 不可达或返回异常；status 为上游 HTTP 状态（0 表示网络层失败）。 */
export class UserProgressUnavailableError extends Error {
  constructor(
    message: string,
    readonly status: number = 0,
    readonly code?: string,
  ) {
    super(message)
  }
}

/** 令牌无效或过期（401），调用方应刷新令牌后重试。 */
export class UserProgressUnauthorizedError extends Error {}

/**
 * 令牌有效但缺少 `read` scope（403 insufficient_scope）。
 * `GET /v1/users/:userName/about` 属于 read 端点，只带 `profile` 的旧令牌会被拒绝；
 * 调用方可退回匿名读取公开介绍，或要求用户重新授权。
 */
export class UserProgressScopeError extends UserProgressUnavailableError {}

function isStringRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 常量取值可能是数字字符串；无法解析成有限数值的按未下发处理。 */
function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** 上游失败时给出可展示的具体原因，避免把所有状态都压成「获取失败」。 */
function unavailableMessage(status: number, upstream?: string): string {
  if (status === 404) return '2libra 用户不存在或介绍未公开'
  if (status === 429) return '2libra 接口调用过于频繁，请稍后重试'
  if (status >= 500) return '2libra 服务暂时不可用，请稍后重试'
  return upstream ?? `2libra 个人进展获取失败（HTTP ${status}）`
}

/**
 * 读取 GET /v1/users/:userName/about 下发的个人常量（achievement_count）
 * 与中文标签（constantsLabel），归一化成数值后供逐徽章条件匹配使用。
 */
export async function fetchUserProgress(
  username: string,
  accessToken?: string,
): Promise<ProgressMetric[]> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/users/${encodeURIComponent(username)}/about`, {
      headers: accessToken === undefined ? undefined : { Authorization: `Bearer ${accessToken}` },
    })
  } catch {
    throw new UserProgressUnavailableError('无法连接 2libra 开放 API')
  }
  if (response.status === 401) {
    throw new UserProgressUnauthorizedError('2libra 登录态已过期')
  }
  const envelope = (await response.json().catch(() => null)) as ApiEnvelope<AboutData> | null
  if (response.status === 403) {
    if (envelope?.code === 'insufficient_scope') {
      throw new UserProgressScopeError('2libra 授权缺少读取权限', 403, envelope.code)
    }
    throw new UserProgressUnavailableError(
      envelope?.m ?? '2libra 拒绝读取个人介绍',
      403,
      envelope?.code,
    )
  }
  if (!response.ok) {
    throw new UserProgressUnavailableError(
      unavailableMessage(response.status, envelope?.m),
      response.status,
      envelope?.code,
    )
  }
  if (envelope === null || envelope.c !== 0 || !isStringRecord(envelope.d)) {
    throw new UserProgressUnavailableError('2libra 个人进展获取失败', response.status, envelope?.code)
  }
  const counts = envelope.d.achievement_count
  const labels = envelope.d.constantsLabel
  if (!isStringRecord(counts) || !isStringRecord(labels)) {
    throw new UserProgressUnavailableError('2libra 个人常量格式异常', response.status)
  }
  return PROGRESS_KEYS.flatMap((key) => {
    const value = toFiniteNumber(counts[key])
    if (value === null) return []
    const label = labels[key]
    return [{ key, label: typeof label === 'string' ? label : key, value }]
  })
}
