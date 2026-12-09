import {
  OAuthError,
  OAuthUnavailableError,
  refreshTokens,
  type OAuthClientConfig,
} from './oauth'
import { createSessionToken, sessionCookie, type SessionUser } from './session'
import { sealTokens, type SealedTokens } from './tokens'

export type RefreshResult =
  | { kind: 'ok'; tokens: SealedTokens; cookie: string }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'unavailable' }

/**
 * 同一 isolate 内合并并发刷新；不同 isolate 仍由上游 60 秒幂等窗口兜底。
 * key 用旧 refresh_token：轮换后新请求自然拿到新 key，不会卡在已完成的任务上。
 */
const refreshInflight = new Map<string, Promise<RefreshResult>>()

/** 刷新 2libra 令牌，并把轮换后的 refresh_token 封进新的会话 cookie。 */
export async function refreshSessionTokens(
  user: SessionUser,
  secret: string,
  tokens: SealedTokens,
  config: OAuthClientConfig | null,
): Promise<RefreshResult> {
  const refreshToken = tokens.refresh_token
  if (!refreshToken) {
    return { kind: 'unauthorized', message: '会话缺少刷新令牌，请重新授权' }
  }
  if (config === null) return { kind: 'unavailable' }
  const pending = refreshInflight.get(refreshToken)
  if (pending !== undefined) return pending
  const task = (async (): Promise<RefreshResult> => {
    try {
      const fresh = await refreshTokens(config, refreshToken)
      const next: SealedTokens = {
        ...fresh,
        refresh_token: fresh.refresh_token || refreshToken,
        scope: fresh.scope ?? tokens.scope,
        obtained_at: Date.now(),
      }
      const cookie = sessionCookie(
        await createSessionToken(user, secret, await sealTokens(next, secret)),
      )
      return { kind: 'ok', tokens: next, cookie }
    } catch (error) {
      // 授权失效与上游暂时不可用分别处理，后者保留会话供重试。
      if (error instanceof OAuthError) {
        return { kind: 'unauthorized', message: error.message || '2libra 登录态已过期，请重新登录' }
      }
      if (error instanceof OAuthUnavailableError) return { kind: 'unavailable' }
      return { kind: 'unavailable' }
    }
  })()
  refreshInflight.set(refreshToken, task)
  try {
    return await task
  } finally {
    refreshInflight.delete(refreshToken)
  }
}
