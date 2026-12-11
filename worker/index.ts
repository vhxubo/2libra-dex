import {
  ActivityStatsScopeError,
  ActivityStatsUnauthorizedError,
  ActivityStatsUnavailableError,
  fetchActivityStatsChunk,
  type ActivityType,
  type ReactionKind,
} from './activityStats'
import { openSessionAccessToken, SessionAuthError, type SessionTokenContext } from './authorized'
import {
  exchangeCodeForUser,
  OAuthError,
  parseOAuthClientConfig,
  OAuthUnavailableError,
} from './oauth'
import {
  clearedSessionCookie,
  createSessionToken,
  readSessionToken,
  sessionCookie,
  verifySessionData,
} from './session'
import {
  fetchUserReport,
  readCachedReport,
  REPORT_FETCH_LIMIT,
  ReportScopeError,
  ReportUnauthorizedError,
  ReportUnavailableError,
  shanghaiDate,
  writeCachedReport,
} from './report'
import { reportQueueClient, ReportQueueError, type ReportQueueBinding, type ReportQueueProgress } from './reportQueue'
import { refreshSessionTokens } from './sessionRefresh'
import { handleSponsorWallImage, handleSponsorWallRequest, type SponsorWallRouteEnv } from './sponsorWall/routes'
import { isAccessTokenExpired, openTokens, sealTokens } from './tokens'
import { fetchUserBadges, UserBadgesUnauthorizedError, UserBadgesUnavailableError } from './userBadges'
import {
  fetchUserProgress,
  UserProgressScopeError,
  UserProgressUnauthorizedError,
  UserProgressUnavailableError,
} from './userProgress'

export { ReportQueue } from './reportQueue'

interface Env extends SponsorWallRouteEnv {
  /** Cloudflare 静态资产绑定。 */
  ASSETS: { fetch(input: Request | URL, init?: RequestInit): Promise<Response> }
  OAUTH_CLIENT_ID?: string
  OAUTH_CLIENT_SECRET?: string
  OAUTH_REDIRECT_URI?: string
  AUTH_SESSION_KEY?: string
  REPORT_QUEUE?: ReportQueueBinding
}

const AUTH_PATH_PREFIX = '/api/auth/'
const SPONSOR_WALL_PATH_PREFIX = '/api/sponsor-wall/'
/** 赞助墙稳定地址：按用户名取最新一张图。 */
const SPONSOR_WALL_IMAGE_PREFIX = '/sponsor-wall/image/'
const BADGE_ICON_URL = 'https://r2.2libra.com/badge/'
const BADGE_ICON_ID_PATTERN = /^[a-z0-9_-]{1,64}$/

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
  async fetch(request: Request, env: Env, context?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith(AUTH_PATH_PREFIX)) {
      return handleAuthRequest(request, env)
    }
    // 赞助墙：生成在 Worker 内，上传走图床，图片仍由服务端渲染
    if (url.pathname.startsWith(SPONSOR_WALL_PATH_PREFIX)) {
      return handleSponsorWallRequest(request, env)
    }
    // 稳定地址走自己的域名，按用户名代理最新一张图（必须在静态资产之前拦下）
    if (url.pathname.startsWith(SPONSOR_WALL_IMAGE_PREFIX)) {
      return handleSponsorWallImage(request, env, context)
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
    // 旧路径保留：老版本前端（含 PWA 缓存）仍会请求 reward-stats
    case 'GET /api/auth/activity-stats':
    case 'GET /api/auth/reward-stats':
      return handleActivityStats(request, env)
    case 'GET /api/auth/report':
      return handleReport(request, env, false)
    // SSE 流式生成：边抓边推进度，缓存命中时直接推一份完整报告
    case 'GET /api/auth/report/stream':
      return handleReport(request, env, true)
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
  return Response.json({ user }, {
    headers: { 'Set-Cookie': sessionCookie(token), 'Cache-Control': 'no-store' },
  })
}

function sessionReauthorizationResponse(message: string, scope?: string): Response {
  return Response.json(
    { user: null, code: 'reauthorization_required', message, scope },
    {
      status: 401,
      headers: { 'Set-Cookie': clearedSessionCookie(), 'Cache-Control': 'no-store' },
    },
  )
}

/**
 * 依据会话 cookie 返回当前用户；无有效会话返回 401。
 * access_token 过期时顺手刷新并轮换 cookie，避免用户重新进入页面后
 * 会话仍显示已登录、但个人数据接口因旧令牌拿到 401。
 */
async function handleSession(request: Request, env: Env): Promise<Response> {
  const secret = env.AUTH_SESSION_KEY
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' }
  if (secret === undefined) {
    return Response.json({ user: null, code: 'auth_not_configured' }, { status: 503, headers })
  }
  const token = readSessionToken(request.headers.get('cookie'))
  if (token === null) {
    return Response.json({ user: null }, { status: 401, headers })
  }
  const session = await verifySessionData(token, secret)
  if (session?.tokens === undefined) return sessionReauthorizationResponse('会话已失效，请重新授权')
  let tokens = await openTokens(session.tokens, secret)
  if (tokens === null) return sessionReauthorizationResponse('会话授权信息已失效，请重新授权')
  if (isAccessTokenExpired(tokens)) {
    const refreshed = await refreshSessionTokens(
      session.user,
      secret,
      tokens,
      parseOAuthClientConfig(env),
    )
    if (refreshed.kind === 'unauthorized') {
      return sessionReauthorizationResponse(refreshed.message, tokens.scope)
    }
    if (refreshed.kind === 'unavailable') {
      return Response.json({ message: '2libra 授权服务暂时不可用，请稍后重试' }, { status: 502, headers })
    }
    tokens = refreshed.tokens
    headers['Set-Cookie'] = refreshed.cookie
  }
  return Response.json({ user: session.user, scope: tokens.scope }, { headers })
}

/** 会话用户在 2libra 已获得的徽章 id 列表；由 Worker 代理抓取，绕开浏览器跨域限制。 */
async function handleUserBadges(request: Request, env: Env): Promise<Response> {
  if (env.AUTH_SESSION_KEY === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  const config = parseOAuthClientConfig(env)
  let context: SessionTokenContext
  let badges: string[]
  try {
    context = await openSessionAccessToken(request, env.AUTH_SESSION_KEY, config)
    try {
      badges = await fetchUserBadges(context.user.username, context.accessToken)
    } catch (error) {
      if (!(error instanceof UserBadgesUnauthorizedError) || context.rotatedCookie !== null) throw error
      await context.refresh()
      badges = await fetchUserBadges(context.user.username, context.accessToken)
    }
    if (context.rotatedCookie !== null) {
      return Response.json(
        { username: context.user.username, badges },
        { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': context.rotatedCookie } },
      )
    }
  } catch (error) {
    if (error instanceof SessionAuthError) {
      return error.clearCookie
        ? expiredSessionResponse(error.message)
        : Response.json({ message: error.message }, { status: error.status })
    }
    if (error instanceof UserBadgesUnauthorizedError) {
      return Response.json({ message: '2libra 登录态已过期，请重新登录' }, { status: 401 })
    }
    if (error instanceof UserBadgesUnavailableError) {
      return Response.json({ message: error.message }, { status: 502 })
    }
    return Response.json({ message: '徽章获取失败，请稍后重试' }, { status: 500 })
  }
  return Response.json(
    { username: context!.user.username, badges },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

/** 会话用户通过个人介绍接口下发的个人常量（渲染素材），用于展示账号进展。 */
async function handleUserProgress(request: Request, env: Env): Promise<Response> {
  const secret = env.AUTH_SESSION_KEY
  if (secret === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  const config = parseOAuthClientConfig(env)
  let context: SessionTokenContext | null = null
  try {
    context = await openSessionAccessToken(request, secret, config)
    const username = context.user.username
    let metrics
    try {
      metrics = await fetchUserProgress(username, context.accessToken)
    } catch (error) {
      if (!(error instanceof UserProgressUnauthorizedError)) throw error
      // 401：令牌过期或已撤销，刷新一次再重试；已主动刷新过则不再重复轮换
      if (context.rotatedCookie !== null) throw error
      await context.refresh()
      metrics = await fetchUserProgress(username, context.accessToken)
    }
    return progressResponse(
      username,
      metrics,
      context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie },
    )
  } catch (error) {
    // 刷新过令牌时把轮换后的 cookie 一并带回，避免浏览器继续使用旧 refresh_token。
    const headers =
      context?.rotatedCookie === null || context === null
        ? undefined
        : { 'Set-Cookie': context.rotatedCookie }
    if (error instanceof SessionAuthError) {
      return error.clearCookie
        ? expiredSessionResponse(error.message)
        : Response.json({ message: error.message }, { status: error.status })
    }
    if (error instanceof UserProgressScopeError) {
      return Response.json(
        { message: '2libra 授权缺少读取权限，请重新登录', code: 'insufficient_scope' },
        { status: 403, headers },
      )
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

/** 流水页码：上游只接受 1～10000 的整数。 */
function parseRewardPage(raw: string | null): number | null {
  if (raw === null) return 1
  if (!/^\d+$/.test(raw)) return null
  const page = Number(raw)
  return page >= 1 && page <= 10000 ? page : null
}

/** URL 用连字符，代码里用下划线，避免前端拼错时静默落到默认值。 */
function parseActivityType(raw: string | null): ActivityType | null {
  if (raw === null || raw === 'reward') return 'reward'
  if (raw === 'reward-in') return 'reward_in'
  if (raw === 'reaction-out') return 'reaction_out'
  if (raw === 'reaction-in') return 'reaction_in'
  return null
}

/** 表情筛选：不传表示不筛选；非法值返回 undefined 让调用方报 400。 */
function parseActivityEmoji(raw: string | null): ReactionKind | null | undefined {
  if (raw === null) return null
  if (raw === 'heart') return 'heart'
  if (raw === 'link') return 'link'
  return undefined
}

/**
 * 互动流水聚合：打赏去向（send_reward）、发出的表情（send_reaction）、
 * 收到的表情（get_reaction）。一次只扫描一段页码，前端按 nextPage 续拉。
 */
async function handleActivityStats(request: Request, env: Env): Promise<Response> {
  const secret = env.AUTH_SESSION_KEY
  if (secret === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  const params = new URL(request.url).searchParams
  const page = parseRewardPage(params.get('page'))
  if (page === null) {
    return Response.json({ message: 'page 参数非法' }, { status: 400 })
  }
  const type = parseActivityType(params.get('type'))
  if (type === null) {
    return Response.json({ message: 'type 参数非法' }, { status: 400 })
  }
  const emoji = parseActivityEmoji(params.get('emoji'))
  if (emoji === undefined) {
    return Response.json({ message: 'emoji 参数非法' }, { status: 400 })
  }
  const config = parseOAuthClientConfig(env)
  let context: SessionTokenContext | null = null
  try {
    context = await openSessionAccessToken(request, secret, config)
    let chunk
    try {
      chunk = await fetchActivityStatsChunk(context.accessToken, {
        type,
        emoji,
        page,
        self: context.user,
      })
    } catch (error) {
      if (!(error instanceof ActivityStatsUnauthorizedError) || context.rotatedCookie !== null) {
        throw error
      }
      // 401：令牌过期或已撤销，刷新一次再重试
      await context.refresh()
      chunk = await fetchActivityStatsChunk(context.accessToken, {
        type,
        emoji,
        page,
        self: context.user,
      })
    }
    return Response.json(
      { username: context.user.username, ...chunk },
      {
        headers: {
          'Cache-Control': 'no-store',
          ...(context.rotatedCookie === null ? {} : { 'Set-Cookie': context.rotatedCookie }),
        },
      },
    )
  } catch (error) {
    const headers =
      context?.rotatedCookie === null || context === null
        ? undefined
        : { 'Set-Cookie': context.rotatedCookie }
    if (error instanceof SessionAuthError) {
      return error.clearCookie
        ? expiredSessionResponse(error.message)
        : Response.json({ message: error.message }, { status: error.status })
    }
    if (error instanceof ActivityStatsScopeError) {
      // 收到的打赏读通知（read:me），打赏支出与表情读流水（read:economy）；页面重新授权时两个一起申请
      const notifications = error.requiredScope === 'read:me'
      return Response.json(
        {
          message: notifications
            ? '2libra 授权缺少读取打赏通知的权限，请重新授权'
            : '2libra 授权缺少读取金币流水的权限，请重新授权',
          code: 'insufficient_scope',
          required_scope: error.requiredScope,
        },
        { status: 403, headers },
      )
    }
    if (error instanceof ActivityStatsUnauthorizedError) {
      return Response.json(
        { message: '2libra 登录态已过期，请重新登录' },
        { status: 401, headers: { 'Set-Cookie': clearedSessionCookie() } },
      )
    }
    if (error instanceof ActivityStatsUnavailableError) {
      return Response.json({ message: error.message }, { status: 502, headers })
    }
    return Response.json({ message: '互动数据获取失败，请稍后重试' }, { status: 500, headers })
  }
}

/* ------------------------------------------------------------------ *
 * 周报 SSE：边抓边推进度，前端不用一直等一个长请求
 * ------------------------------------------------------------------ */

interface ReportErrorDetail {
  status: number
  body: Record<string, unknown>
  clearCookie: boolean
  cacheControl: boolean
}

/** HTTP 错误与 SSE error 事件共用同一份错误文案与状态码。 */
function reportErrorDetail(error: unknown): ReportErrorDetail {
  if (error instanceof SessionAuthError) {
    return {
      status: error.status,
      body: { message: error.message },
      clearCookie: error.clearCookie,
      cacheControl: error.clearCookie,
    }
  }
  if (error instanceof ReportScopeError) {
    return {
      status: 403,
      body: {
        message: error.message,
        code: 'insufficient_scope',
        required_scope: error.requiredScope,
      },
      clearCookie: false,
      cacheControl: false,
    }
  }
  if (error instanceof ReportUnauthorizedError) {
    return {
      status: 401,
      body: { message: '2libra 登录态已过期，请重新登录' },
      clearCookie: true,
      cacheControl: false,
    }
  }
  if (error instanceof ReportUnavailableError || error instanceof ReportQueueError) {
    return {
      status: error instanceof ReportQueueError ? error.status : 502,
      body: { message: error.message },
      clearCookie: false,
      cacheControl: false,
    }
  }
  return {
    status: 500,
    body: { message: '周报生成失败，请稍后重试' },
    clearCookie: false,
    cacheControl: false,
  }
}

function reportErrorResponse(error: unknown, headers?: Record<string, string>): Response {
  const detail = reportErrorDetail(error)
  const responseHeaders: Record<string, string> = { ...headers }
  if (detail.clearCookie) responseHeaders['Set-Cookie'] = clearedSessionCookie()
  if (detail.cacheControl) responseHeaders['Cache-Control'] = 'no-store'
  return Response.json(detail.body, { status: detail.status, headers: responseHeaders })
}

interface ReportSseStream {
  stream: ReadableStream<Uint8Array>
  send(event: string, data: unknown): void
  ping(): void
  close(): void
}

function createReportSseStream(onCancel?: () => void): ReportSseStream {
  const encoder = new TextEncoder()
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null
  let closed = false
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
    },
    cancel() {
      onCancel?.()
      closed = true
      controller = null
    },
  })
  const write = (chunk: string): void => {
    if (closed || controller === null) return
    try {
      controller.enqueue(encoder.encode(chunk))
    } catch {
      closed = true
    }
  }
  return {
    stream,
    send(event, data) {
      write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    ping() {
      write(': ping\n\n')
    },
    close() {
      if (closed) return
      closed = true
      try {
        controller?.close()
      } catch {
        // 客户端可能已经断开
      }
      controller = null
    },
  }
}

function reportSseHeaders(cache: 'hit' | 'miss', rotatedCookie: string | null) {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    // 反代（nginx 等）默认会缓冲 SSE，显式关掉
    'X-Accel-Buffering': 'no',
    'X-Report-Cache': cache,
    ...(rotatedCookie === null ? {} : { 'Set-Cookie': rotatedCookie }),
  }
}

/**
 * 创作周报：一次抓齐近 7 天（不含今天）的通知、金币流水、我的帖子 / 评论、徽章与资料。
 * 前端在「近 3 天 / 近 7 天」之间切换时不再回源。
 *
 * 一天只生成一次：窗口是 T+1 口径，当天数据不会再变，因此把结果按「用户名 + 自然日」
 * 缓存在队列存储里（TTL 2 天），当天后续请求直接复用同一份。
 * 唯一例外：带 force=1 且当天缓存是「降级报告」（有数据源失败）时才真正重算并覆盖缓存；
 * 正常报告即使带 force=1 也直接复用，避免对健康报告反复打上游。
 */
async function handleReport(request: Request, env: Env, stream: boolean): Promise<Response> {
  const secret = env.AUTH_SESSION_KEY
  if (secret === undefined) {
    return Response.json({ message: '登录功能尚未配置' }, { status: 503 })
  }
  const force = ['1', 'true'].includes(new URL(request.url).searchParams.get('force') ?? '')
  const config = parseOAuthClientConfig(env)
  let context: SessionTokenContext | null = null
  try {
    context = await openSessionAccessToken(request, secret, config)
    const session = context
    const { id: userId, username } = session.user
    const now = Date.now()
    const today = shanghaiDate(now)
    const abort = new AbortController()
    const signal = AbortSignal.any([request.signal, abort.signal])
    const queue = env.REPORT_QUEUE === undefined ? null : reportQueueClient(env.REPORT_QUEUE, secret, signal)
    const input = { username, userId, now, force }
    const initial = queue === null ? null : await queue.submit(input, session.accessToken)
    const cached = queue === null ? await readCachedReport(env.SPONSOR_WALL_KV, username, today) : null
    const hit = initial?.status === 'done' ? initial.report
      : cached !== null && !(force && cached.degraded) ? cached : null
    const budget = { remaining: REPORT_FETCH_LIMIT }
    const load = async (sse?: ReportSseStream) => {
      if (hit !== null) return hit
      if (queue !== null && initial !== null) {
        const update = (snapshot: ReportQueueProgress) => {
          sse?.send('queue', { position: snapshot.position })
          for (const event of snapshot.progress) sse?.send('progress', event)
        }
        try {
          return (await queue.wait(initial, update)).report
        } catch (error) {
          if (!(error instanceof ReportUnauthorizedError) || session.rotatedCookie !== null) throw error
          await session.refresh()
          return (await queue.wait(await queue.submit(input, session.accessToken), update)).report
        }
      }
      const fetchReport = () => fetchUserReport(username, session.accessToken, { id: userId, username }, {
        now, signal, budget, onProgress: (event) => sse?.send('progress', event),
      })
      let report
      try {
        report = await fetchReport()
      } catch (error) {
        if (!(error instanceof ReportUnauthorizedError) || session.rotatedCookie !== null) throw error
        await session.refresh()
        report = await fetchReport()
      }
      await writeCachedReport(env.SPONSOR_WALL_KV, username, today, report)
      return report
    }
    const rotatedCookie = session.rotatedCookie
    const cache = hit === null ? 'miss' : 'hit'
    if (stream) {
      const sse = createReportSseStream(() => abort.abort())
      const heartbeat = hit === null ? setInterval(() => sse.ping(), 15_000) : undefined
      void (async () => {
        try {
          const report = await load(sse)
          sse.send('done', { report, cache, sessionRefreshed: rotatedCookie !== session.rotatedCookie })
        } catch (error) {
          const detail = reportErrorDetail(error)
          sse.send('error', { ...detail.body, status: detail.status })
        } finally {
          clearInterval(heartbeat)
          sse.close()
        }
      })()
      return new Response(sse.stream, { headers: reportSseHeaders(cache, rotatedCookie) })
    }

    return Response.json(await load(), {
      headers: {
        'Cache-Control': 'no-store',
        'X-Report-Cache': cache,
        ...(session.rotatedCookie === null ? {} : { 'Set-Cookie': session.rotatedCookie }),
      },
    })
  } catch (error) {
    const headers =
      context?.rotatedCookie === null || context === null
        ? undefined
        : { 'Set-Cookie': context.rotatedCookie }
    return reportErrorResponse(error, headers)
  }
}
