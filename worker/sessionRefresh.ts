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
  if (config === null || refreshToken === undefined) return { kind: 'unavailable' }
  const pending = refreshInflight.get(refreshToken)
  if (pending !== undefined) return pending
  const task = (async (): Promise<RefreshResult> => {
    try {
      const fresh = await refreshTokens(config, refreshToken)
      const next: SealedTokens = { ...fresh, obtained_at: Date.now() }
      const cookie = sessionCookie(
        await createSessionToken(user, secret, await sealTokens(next, secret)),
      )
      return { kind: 'ok', tokens: next, cookie }
    } catch (error) {
      // c≠0（含 invalid_grant / 401）说明授权链已失效；网络或上游 5xx 只是暂时不可用。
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
