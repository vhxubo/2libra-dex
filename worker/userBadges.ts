const API_BASE = 'https://2libra.com/api/v1'

/** 2libra 开放 API 统一信封。 */
interface ApiEnvelope<T> {
  c: number
  m?: string
  d?: T
}

/** 用户徽章墙返回的用户徽章 → 徽章本体。 */
interface UserBadgeItem {
  badge?: { code?: unknown }
}

/** 2libra 开放 API 不可达或返回异常。 */
export class UserBadgesUnavailableError extends Error {}

/** 会话令牌无效或过期（401），调用方应刷新令牌后重试。 */
export class UserBadgesUnauthorizedError extends UserBadgesUnavailableError {}

/**
 * 通过开放 API 获取用户已获得徽章的 code 列表。
 * GET /v1/users/:userName/badges 以会话令牌授权，响应为 user_badge 包 badge 的数组。
 */
export async function fetchUserBadges(username: string, accessToken: string): Promise<string[]> {
  let envelope: ApiEnvelope<UserBadgeItem[]> | null = null
  try {
    const response = await fetch(`${API_BASE}/users/${encodeURIComponent(username)}/badges`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (response.status === 401) {
      throw new UserBadgesUnauthorizedError('2libra 登录态已过期')
    }
    if (response.ok) {
      envelope = (await response.json().catch(() => null)) as ApiEnvelope<UserBadgeItem[]> | null
    }
  } catch (error) {
    if (error instanceof UserBadgesUnauthorizedError) throw error
    throw new UserBadgesUnavailableError('无法连接 2libra 开放 API')
  }
  if (envelope === null || envelope.c !== 0 || !Array.isArray(envelope.d)) {
    throw new UserBadgesUnavailableError('2libra 徽章数据获取失败')
  }
  const ids = new Set<string>()
  for (const item of envelope.d) {
    const code = item?.badge?.code
    if (typeof code === 'string' && code !== '') ids.add(code)
  }
  return [...ids].sort()
}
