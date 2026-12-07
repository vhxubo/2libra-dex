import type { OAuthClientConfig } from './oauth'
import { readSessionToken, verifySessionData, type SessionUser } from './session'
import { refreshSessionTokens } from './sessionRefresh'
import { isAccessTokenExpired, openTokens } from './tokens'

/** 会话不可用：clearCookie 为 true 时需要同时清掉会话 cookie，避免页面停留在「已登录」。 */
export class SessionAuthError extends Error {
  constructor(
    message: string,
    readonly clearCookie: boolean,
    /** 401 = 登录态问题；502 = 授权服务暂时不可用，前端应提示稍后重试而不是重新登录。 */
    readonly status: 401 | 502 = 401,
  ) {
    super(message)
  }
}

export interface SessionTokenContext {
  user: SessionUser
  /** 当前可用的 access_token；刷新后自动更新。 */
  readonly accessToken: string
  /** 已轮换的会话 cookie；未刷新过为 null。 */
  readonly rotatedCookie: string | null
  /** 强制刷新令牌并返回新的 access_token；授权链失效时抛 SessionAuthError。 */
  refresh: () => Promise<string>
}

/**
 * 读取会话中的 2libra 令牌：旧会话缺少令牌快照、密文解不开、access_token 已过期时
 * 分别处理；调用方只需用返回的 accessToken 请求开放 API。
 */
export async function openSessionAccessToken(
  request: Request,
  secret: string,
  config: OAuthClientConfig | null,
): Promise<SessionTokenContext> {
  const cookieToken = readSessionToken(request.headers.get('cookie'))
  const session = cookieToken === null ? null : await verifySessionData(cookieToken, secret)
  if (session === null) throw new SessionAuthError('未登录或会话已过期', false)
  // 旧会话没有令牌快照，无法代表用户调用任何需要授权的端点。
  if (session.tokens === undefined) {
    throw new SessionAuthError('会话缺少 2libra 授权信息，请重新登录', true)
  }
  const opened = await openTokens(session.tokens, secret)
  // 会话里有密文却解不开（密钥轮换、密文损坏）：不能悄悄退回匿名。
  if (opened === null) {
    throw new SessionAuthError('会话授权信息已失效，请重新登录', true)
  }

  let tokens = opened
  let rotatedCookie: string | null = null

  const refresh = async (): Promise<string> => {
    const result = await refreshSessionTokens(session.user, secret, tokens, config)
    if (result.kind === 'unauthorized') throw new SessionAuthError(result.message, true)
    if (result.kind !== 'ok') {
      throw new SessionAuthError('2libra 授权服务暂时不可用，请稍后重试', false, 502)
    }
    tokens = result.tokens
    rotatedCookie = result.cookie
    return tokens.access_token
  }

  if (isAccessTokenExpired(tokens)) await refresh()

  return {
    user: session.user,
    get accessToken() {
      return tokens.access_token
    },
    get rotatedCookie() {
      return rotatedCookie
    },
    refresh,
  }
}
