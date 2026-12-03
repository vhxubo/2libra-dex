import {
  exchangeCodeForUser,
  OAuthError,
  OAuthUnavailableError,
  parseOAuthClientConfig,
  refreshTokens,
} from './oauth'
import {
  clearedSessionCookie,
  createSessionToken,
  readSessionToken,
  sessionCookie,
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

/** 依据会话 cookie 返回当前用户；无有效会话返回 401。 */
async function handleSession(request: Request, env: Env): Promise<Response> {
  if (env.AUTH_SESSION_KEY === undefined) {
    return Response.json({ user: null }, { status: 503 })
  }
  const token = readSessionToken(request.headers.get('cookie'))
  const user = token === null ? null : await verifySessionToken(token, env.AUTH_SESSION_KEY)
  if (user === null) {
    return Response.json({ user: null }, { status: 401 })
  }
  return Response.json({ user })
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
    return Response.json(
      { message: '会话缺少 2libra 授权信息，请重新登录' },
      { status: 401 },
    )
  }
  const config = parseOAuthClientConfig(env)
  let tokens: SealedTokens | null = await openTokens(session.tokens, secret)
  // 会话里有密文却解不开（密钥轮换、密文损坏）：不能悄悄退回匿名，否则私有介绍会误报上游 404。
  if (tokens === null) {
    return Response.json(
      { message: '会话授权信息已失效，请重新登录' },
      { status: 401 },
    )
  }
  let refreshedCookie: string | null = null

  /** 刷新令牌并轮换会话 cookie；失败时返回 null，由调用方决定降级。 */
  const refresh = async (): Promise<string | null> => {
    if (tokens?.refresh_token === undefined || config === null) return null
    try {
      const fresh = await refreshTokens(config, tokens.refresh_token)
      tokens = { ...fresh, obtained_at: Date.now() }
      refreshedCookie = sessionCookie(
        await createSessionToken(user, secret, await sealTokens(tokens, secret)),
      )
      return tokens.access_token
    } catch {
      return null
    }
  }

  let metrics
  try {
    let accessToken = tokens.access_token
    if (isAccessTokenExpired(tokens)) {
      accessToken = (await refresh()) ?? accessToken
    }
    try {
      metrics = await fetchUserProgress(user.username, accessToken)
    } catch (error) {
      if (!(error instanceof UserProgressUnauthorizedError)) throw error
      // 401：令牌过期或已撤销，刷新一次再重试；已主动刷新过则不再重复轮换
      if (refreshedCookie !== null) throw error
      const renewed = await refresh()
      if (renewed === null) throw error
      metrics = await fetchUserProgress(user.username, renewed)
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
