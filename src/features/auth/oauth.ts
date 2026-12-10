import type { AuthConfig } from './types'

export const OAUTH_AUTHORIZE_URL = 'https://2libra.com/oauth/authorize'

const STATE_STORAGE_KEY = 'oauth_state'
const VERIFIER_STORAGE_KEY = 'oauth_code_verifier'
const RETURN_TO_STORAGE_KEY = 'oauth_return_to'
const SCOPE_STORAGE_KEY = 'oauth_scope'

export interface ScopeOptions {
  economy?: boolean
  notifications?: boolean
  /** `upload`：上传图片到 2libra 图床（赞助墙发布用）。 */
  upload?: boolean
}

export function parseScopeOptions(scope: unknown): ScopeOptions {
  const scopes = typeof scope === 'string' ? scope.split(/\s+/) : []
  return {
    economy: scopes.includes('read:economy'),
    notifications: scopes.includes('read:me'),
    upload: scopes.includes('upload'),
  }
}

/**
 * 授权申请的 scope：`profile` 覆盖 `/v1/me`，`read` 覆盖公开读端点
 * （`/v1/users/:name/about` 属于 read 端点，只带 profile 的令牌会被 403 insufficient_scope）。
 * 重新授权是整体替换，两个都要带上。
 */
const BASE_SCOPE = 'read profile'
/**
 * 按需拼 scope：基础两个常驻，`economy` / `notifications` / `upload` 可同时申请。
 * - `read:economy`：金币流水（`/v1/me/coins/transactions`），看打赏支出与表情花费；
 * - `read:me`：通知列表（`/v1/me/notifications`），「收到的打赏」与赞助墙头像走这里；
 * - `upload`：上传图片到 2libra 图床（`/v1/upload/image`），赞助墙发布用。
 * 互动统计同时读流水与打赏通知，一次授权就能覆盖两个来源。
 */
export function buildScope(options?: ScopeOptions): string {
  const scopes = [BASE_SCOPE]
  if (options?.economy === true) scopes.push('read:economy')
  if (options?.notifications === true) scopes.push('read:me')
  if (options?.upload === true) scopes.push('upload')
  return scopes.join(' ')
}

/** 构造 2libra 授权页跳转地址；v1 强制 PKCE S256。 */
export function buildAuthorizeUrl(
  config: AuthConfig,
  state: string,
  codeChallenge: string,
  options?: ScopeOptions,
): string {
  const params = new URLSearchParams({
    client_id: config.client_id,
    redirect_uri: config.redirect_uri,
    response_type: 'code',
    scope: buildScope(options),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  })
  return `${OAUTH_AUTHORIZE_URL}?${params.toString()}`
}

/** 生成 64 位十六进制随机 state，用于回调时防 CSRF。 */
export function generateState(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export interface PkcePair {
  verifier: string
  challenge: string
}

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** 生成 PKCE 密钥对：verifier 留在前端换取授权码，challenge 发给授权页。 */
export async function generatePkce(): Promise<PkcePair> {
  const bytes = new Uint8Array(48)
  crypto.getRandomValues(bytes)
  const verifier = base64url(bytes)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64url(new Uint8Array(digest)) }
}

export type OAuthCallbackParams =
  | { status: 'ok'; code: string; state: string }
  | { status: 'error'; error: string; errorDescription: string | null }
  | { status: 'invalid' }

/** 解析回调地址查询参数；授权服务返回 error 时优先识别。 */
export function parseCallbackParams(params: URLSearchParams): OAuthCallbackParams {
  const error = params.get('error')
  if (error !== null) {
    return { status: 'error', error, errorDescription: params.get('error_description') }
  }
  const code = params.get('code')
  const state = params.get('state')
  if (code !== null && code !== '' && state !== null && state !== '') {
    return { status: 'ok', code, state }
  }
  return { status: 'invalid' }
}

/** 记录本次授权的 state、PKCE verifier 与回跳路径，供回跳后一次性校验。 */
export function stashOAuthState(state: string, verifier: string, returnTo?: string, scope?: string): void {
  sessionStorage.setItem(STATE_STORAGE_KEY, state)
  sessionStorage.setItem(VERIFIER_STORAGE_KEY, verifier)
  if (isSameOriginPath(returnTo)) sessionStorage.setItem(RETURN_TO_STORAGE_KEY, returnTo)
  else sessionStorage.removeItem(RETURN_TO_STORAGE_KEY)
  if (scope) sessionStorage.setItem(SCOPE_STORAGE_KEY, scope)
  else sessionStorage.removeItem(SCOPE_STORAGE_KEY)
}

/** 只接受站内路径，避免把授权回跳变成开放重定向。 */
function isSameOriginPath(path: string | undefined): path is string {
  return (
    path !== undefined &&
    path.length <= 500 &&
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !/[\\\t\r\n]/.test(path) &&
    !/^\/auth\/callback\/*(?:[?#]|$)/i.test(path)
  )
}

/** 授权失败时重试，沿用仍保存在当前标签页的页面地址与申请权限。 */
export function readOAuthRequest(): { returnTo?: string; options: ScopeOptions } {
  const path = sessionStorage.getItem(RETURN_TO_STORAGE_KEY) ?? undefined
  return {
    returnTo: isSameOriginPath(path) ? path : undefined,
    options: parseScopeOptions(sessionStorage.getItem(SCOPE_STORAGE_KEY)),
  }
}

/** 取出并清除授权前所在页面；没有记录时返回 null。 */
export function consumeOAuthReturnTo(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_TO_STORAGE_KEY)
    sessionStorage.removeItem(RETURN_TO_STORAGE_KEY)
    sessionStorage.removeItem(SCOPE_STORAGE_KEY)
    return isSameOriginPath(path ?? undefined) ? path : null
  } catch {
    return null
  }
}

/** 取出并清除 state；不存在或存储不可用时返回 null。 */
export function consumeOAuthState(): string | null {
  try {
    const state = sessionStorage.getItem(STATE_STORAGE_KEY)
    sessionStorage.removeItem(STATE_STORAGE_KEY)
    return state
  } catch {
    return null
  }
}

/** 取出并清除 PKCE verifier；与 state 分开存储，避免旧回调复用。 */
export function consumeOAuthVerifier(): string | null {
  try {
    const verifier = sessionStorage.getItem(VERIFIER_STORAGE_KEY)
    sessionStorage.removeItem(VERIFIER_STORAGE_KEY)
    return verifier
  } catch {
    return null
  }
}
