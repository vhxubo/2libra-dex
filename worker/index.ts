import {
  exchangeCodeForUser,
  OAuthError,
  type OAuthClientConfig,
  OAuthUnavailableError,
  parseOAuthClientConfig,
  refreshTokens,
} from './oauth'
import {
  clearedSessionCookie,
  createSessionToken,
  readSessionToken,
  sessionCookie,
  type SessionUser,
  verifySessionData,
  verifySessionToken,
} from './session'
import { isAccessTokenExpired, openTokens, sealTokens, type SealedTokens } from './tokens'
import { fetchUserBadges, UserBadgesUnavailableError } from './userBadges'
import {
  fetchUserProgress,
  UserProgressScopeError,
  UserProgressUnauthorizedError,
  UserProgressUnavailableError,
} from './userProgress'

interface Env {
  /** Cloudflare 静态资产绑定。 */
  ASSETS: { fetch(input: Request | URL, init?: RequestInit): Promise<Response> }
  OAUTH_CLIENT_ID?: string
  OAUTH_CLIENT_SECRET?: string
  OAUTH_REDIRECT_URI?: string
  AUTH_SESSION_KEY?: string
}

const AUTH_PATH_PREFIX = '/api/auth/'
const BADGE_ICON_URL = 'https://r2.2libra.com/badge/'
const BADGE_ICON_ID_PATTERN = /^[a-z0-9_-]{1,64}$/

type RefreshResult =
  | { kind: 'ok'; tokens: SealedTokens; cookie: string }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'unavailable' }

/**
 * 同一 isolate 内合并并发刷新；不同 isolate 仍由上游 60 秒幂等窗口兜底。
 * key 用旧 refresh_token：轮换后新请求自然拿到新 key，不会卡在已完成的任务上。
 */
const refreshInflight = new Map<string, Promise<RefreshResult>>()

/** 刷新 2libra 令牌，并把轮换后的 refresh_token 封进新的会话 cookie。 */
async function refreshSessionTokens(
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

/** 授权链已失效：清除会话 cookie，让前端回到未登录态并引导重新授权。 */
function expiredSessionResponse(message: string): Response {
  return Response.json(
    { message },
    {
      status: 401,
      headers: { 'Set-Cookie': clearedSessionCookie(), 'Cache-Control': 'no-store' },
    },
  )
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith(AUTH_PATH_PREFIX)) {
      return handleAuthRequest(request, env)
    }
    if (url.pathname === '/api/badge-icon') {
      return handleBadgeIconRequest(url)
    }
    return serveAsset(request, env, url)
  },
}

/** 图标尺寸 → R2 上的白名单路径前缀；客户端只能选档，不能传任意 URL。 */
function badgeIconPathPrefix(size: string | null): string | null {
  if (size === null || size === 'large') return ''
  if (size === 'small') return 'svg/'
  return null
}

/** 同源代理徽章 SVG，兜底浏览器 canvas 导出时 R2 直连的 CORS 限制。 */
async function handleBadgeIconRequest(url: URL): Promise<Response> {
  const id = url.searchParams.get('id') ?? ''
  const pathPrefix = badgeIconPathPrefix(url.searchParams.get('size'))
  if (!BADGE_ICON_ID_PATTERN.test(id) || pathPrefix === null) {
    return Response.json({ message: '徽章 id 非法' }, { status: 400 })
  }
  let upstream: Response
  try {
    upstream = await fetch(`${BADGE_ICON_URL}${pathPrefix}${id}.svg`)
  } catch {
    return Response.json({ message: '徽章图标获取失败' }, { status: 502 })
  }
  if (
    upstream.status !== 200 ||
    !(upstream.headers.get('content-type') ?? '')
      .toLowerCase()
      .startsWith('image/svg+xml')
  ) {
    return Response.json({ message: '徽章图标不存在' }, { status: 502 })
  }
  return new Response(upstream.body, {
    headers: {
      'Content-Type': 'image/svg+xml',
      'X-Content-Type-Options': 'nosniff',
      // 图标只增不改：允许浏览器与 SW 缓存长期复用
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}

/** 非 /api/auth 路径交给静态资产；未命中且接受 HTML 时回退 index.html，保留 SPA 路由。 */
async function serveAsset(request: Request, env: Env, url: URL): Promise<Response> {
  const asset = await env.ASSETS.fetch(request)
  if (
    asset.status !== 404 ||
    request.method !== 'GET' ||
    !request.headers.get('accept')?.includes('text/html')
  ) {
    return asset
  }
  return env.ASSETS.fetch(new Request(new URL('/index.html', url)))
}

async function handleAuthRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  switch (`${request.method} ${url.pathname}`) {
    case 'GET /api/auth/config':
      return handleConfig(env)
    case 'POST /api/auth/exchange':
      return handleExchange(request, env)
    case 'GET /api/auth/session':
      return handleSession(request, env)
    case 'GET /api/auth/user-badges':
      return handleUserBadges(request, env)
    case 'GET /api/auth/user-progress':
      return handleUserProgress(request, env)
    case 'POST /api/auth/logout':
      return Response.json({ ok: true }, { headers: { 'Set-Cookie': clearedSessionCookie() } })
    default:
      return Response.json({ message: '接口不存在' }, { status: 404 })
  }
}

/** OAuth 客户端配置；client_id 非机密，供前端拼授权跳转。未配置时 503，前端据此降级登录入口。 */
function handleConfig(env: Env): Response {
  const config = parseOAuthClientConfig(env)
  if (config === null || env.AUTH_SESSION_KEY === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  return Response.json({ client_id: config.clientId, redirect_uri: config.redirectUri })
}

/** 授权码换会话：code 由前端提供，redirect_uri 只信 Worker 自己的配置。 */
async function handleExchange(request: Request, env: Env): Promise<Response> {
  const config = parseOAuthClientConfig(env)
  if (config === null || env.AUTH_SESSION_KEY === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  const body = (await request.json().catch(() => null)) as {
    code?: unknown
    code_verifier?: unknown
  } | null
  if (typeof body?.code !== 'string' || body.code.length === 0 || body.code.length > 512) {
    return Response.json({ message: '授权码缺失或格式非法' }, { status: 400 })
  }
  const verifier = body.code_verifier
  if (
    typeof verifier !== 'string' ||
    !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)
  ) {
    return Response.json({ message: 'PKCE 校验信息缺失或格式非法' }, { status: 400 })
  }
  let user
  let sealedTokens: string
  try {
    const result = await exchangeCodeForUser(config, body.code, verifier)
    user = result.user
    sealedTokens = await sealTokens(result.tokens, env.AUTH_SESSION_KEY)
  } catch (error) {
    if (error instanceof OAuthError) {
      return Response.json({ message: error.message }, { status: 400 })
    }
    if (error instanceof OAuthUnavailableError) {
      return Response.json({ message: error.message }, { status: 502 })
    }
    return Response.json({ message: '登录失败，请稍后重试' }, { status: 500 })
  }
  const token = await createSessionToken(user, env.AUTH_SESSION_KEY, sealedTokens)
  return Response.json({ user }, { headers: { 'Set-Cookie': sessionCookie(token) } })
}

/**
 * 依据会话 cookie 返回当前用户；无有效会话返回 401。
 * access_token 过期时顺手刷新并轮换 cookie，避免用户重新进入页面后
 * 会话仍显示已登录、但个人数据接口因旧令牌拿到 401。
 */
async function handleSession(request: Request, env: Env): Promise<Response> {
  const secret = env.AUTH_SESSION_KEY
  if (secret === undefined) {
    return Response.json({ user: null }, { status: 503 })
  }
  const token = readSessionToken(request.headers.get('cookie'))
  const session = token === null ? null : await verifySessionData(token, secret)
  if (session === null) {
    return Response.json(
      { user: null },
      {
        status: 401,
        headers: { 'Set-Cookie': clearedSessionCookie(), 'Cache-Control': 'no-store' },
      },
    )
  }
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' }
  // 旧会话（无令牌快照）保留登录浏览能力，个人数据接口会明确要求重新授权
  if (session.tokens !== undefined) {
    const tokens = await openTokens(session.tokens, secret)
    if (tokens === null) {
      return expiredSessionResponse('会话授权信息已失效，请重新登录')
    }
    if (isAccessTokenExpired(tokens)) {
      const refreshed = await refreshSessionTokens(
        session.user,
        secret,
        tokens,
        parseOAuthClientConfig(env),
      )
      if (refreshed.kind === 'ok') {
        headers['Set-Cookie'] = refreshed.cookie
      } else if (refreshed.kind === 'unauthorized') {
        return expiredSessionResponse(refreshed.message)
      }
      // 上游暂时不可用：保留会话，等个人数据接口再重试
    }
  }
  return Response.json({ user: session.user }, { headers })
}

/** 会话用户在 2libra 已获得的徽章 id 列表；由 Worker 代理抓取，绕开浏览器跨域限制。 */
async function handleUserBadges(request: Request, env: Env): Promise<Response> {
  if (env.AUTH_SESSION_KEY === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  const token = readSessionToken(request.headers.get('cookie'))
  const user = token === null ? null : await verifySessionToken(token, env.AUTH_SESSION_KEY)
  if (user === null) {
    return Response.json({ message: '未登录或会话已过期' }, { status: 401 })
  }
  let badges: string[]
  try {
    badges = await fetchUserBadges(user.username)
  } catch (error) {
    if (error instanceof UserBadgesUnavailableError) {
      return Response.json({ message: error.message }, { status: 502 })
    }
    return Response.json({ message: '徽章获取失败，请稍后重试' }, { status: 500 })
  }
  return Response.json(
    { username: user.username, badges },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

/** 会话用户通过个人介绍接口下发的个人常量（渲染素材），用于展示账号进展。 */
async function handleUserProgress(request: Request, env: Env): Promise<Response> {
  const secret = env.AUTH_SESSION_KEY
  if (secret === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  const cookieToken = readSessionToken(request.headers.get('cookie'))
  const session = cookieToken === null ? null : await verifySessionData(cookieToken, secret)
  if (session === null) {
    return Response.json({ message: '未登录或会话已过期' }, { status: 401 })
  }
  const { user } = session
  // 旧会话没有令牌快照，私密介绍匿名读不到；直接要求重新授权，避免误报「上游不可用」。
  if (session.tokens === undefined) {
    return expiredSessionResponse('会话缺少 2libra 授权信息，请重新登录')
  }
  const config = parseOAuthClientConfig(env)
  const opened = await openTokens(session.tokens, secret)
  // 会话里有密文却解不开（密钥轮换、密文损坏）：不能悄悄退回匿名，否则私有介绍会误报上游 404。
  if (opened === null) {
    return expiredSessionResponse('会话授权信息已失效，请重新登录')
  }
  let tokens = opened
  let refreshedCookie: string | null = null

  /** 刷新令牌并轮换会话 cookie；与 session 端点共享单飞，避免并发把旧令牌用第二次。 */
  const refresh = async (): Promise<RefreshResult> => {
    const result = await refreshSessionTokens(user, secret, tokens, config)
    if (result.kind === 'ok') {
      tokens = result.tokens
      refreshedCookie = result.cookie
    }
    return result
  }

  let metrics
  try {
    let accessToken = tokens.access_token
    if (isAccessTokenExpired(tokens)) {
      const result = await refresh()
      // 授权链已失效：保留会话只会让「已登录」与「刷新 401」长期并存，直接请用户重新授权。
      if (result.kind === 'unauthorized') return expiredSessionResponse(result.message)
      accessToken = tokens.access_token
    }
    try {
      metrics = await fetchUserProgress(user.username, accessToken)
    } catch (error) {
      if (!(error instanceof UserProgressUnauthorizedError)) throw error
      // 401：令牌过期或已撤销，刷新一次再重试；已主动刷新过则不再重复轮换
      if (refreshedCookie !== null) throw error
      const result = await refresh()
      if (result.kind === 'unauthorized') return expiredSessionResponse(result.message)
      if (result.kind !== 'ok') throw error
      metrics = await fetchUserProgress(user.username, tokens.access_token)
    }
  } catch (error) {
    const headers = refreshedCookie === null ? undefined : { 'Set-Cookie': refreshedCookie }
    // 403 insufficient_scope：about 是 read 端点，只带 profile 的旧令牌会被拒。
    // 公开介绍可以匿名读，先降级；私有介绍匿名 404，只能请用户重新授权补上 read。
    if (error instanceof UserProgressScopeError) {
      try {
        const anonymous = await fetchUserProgress(user.username)
        return progressResponse(user.username, anonymous, headers)
      } catch {
        return Response.json(
          { message: '2libra 授权缺少读取权限，请重新登录' },
          { status: 401, headers },
        )
      }
    }
    if (error instanceof UserProgressUnauthorizedError) {
      return Response.json(
        { message: '2libra 登录态已过期，请重新登录' },
        { status: 401, headers },
      )
    }
    if (error instanceof UserProgressUnavailableError) {
      return Response.json({ message: error.message }, { status: 502, headers })
    }
    return Response.json({ message: '个人进展获取失败，请稍后重试' }, { status: 500, headers })
  }
  return progressResponse(
    user.username,
    metrics,
    refreshedCookie === null ? undefined : { 'Set-Cookie': refreshedCookie },
  )
}

/** 个人常量成功响应：结果不缓存，必要时带上轮换后的会话 cookie。 */
function progressResponse(
  username: string,
  metrics: Awaited<ReturnType<typeof fetchUserProgress>>,
  headers?: Record<string, string>,
): Response {
  return Response.json(
    { username, metrics },
    { headers: { 'Cache-Control': 'no-store', ...headers } },
  )
}
