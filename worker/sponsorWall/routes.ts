/**
 * 赞助墙接口：`/api/sponsor-wall/*`，外加按用户名取图的稳定地址。
 *
 * - GET  /config              功能是否可用（固定尺寸也一并回传）
 * - GET  /mine                当前登录用户已发布的那张墙，页面据此默认展示
 * - POST /generate            扫流水 → 内联头像 → 渲染 SVG，只回给前端
 * - POST /publish             前端把 SVG 栅格化成浅/深两张 PNG 后提交，Worker 转存 2libra 图床并记录映射
 * - GET  /sponsor-wall/image/<username>.svg
 *                             稳定地址：把两张 PNG 包成一个主题自适应 SVG，永远是最新一张
 *
 * 只有登录用户能生成与上传；上传用登录用户自己的令牌（scope `upload`），
 * 图床配额按人计算（每人每天 20 张），不扣金币。
 */
import { openSessionAccessToken, SessionAuthError, type SessionTokenContext } from '../authorized'
import { parseOAuthClientConfig } from '../oauth'
import { clearedSessionCookie } from '../session'
import {
  WALL_MAX_SPONSORS,
  WALL_PAGE_URL,
  WALL_WIDTH,
  type SponsorWallEnv,
} from './config'
import { listGallery } from './gallery'
import { buildWall } from './generate'
import { ImageHostError, MAX_UPLOAD_BYTES, uploadPng } from './imageHost'
import { readLatest, writeLatest } from './latest'
import { parseStableImagePath, stableImagePath, stableImageUrl, userSlug } from './paths'
import { WallScopeError, WallUnauthorizedError, WallUnavailableError } from './sponsors'
import { signTicket, verifyTicket } from './ticket'
import { buildThemeSvg, parsePngSize } from './themeSvg'
import type { WallStage } from './types'

export interface SponsorWallRouteEnv extends SponsorWallEnv {
  AUTH_SESSION_KEY?: string
  OAUTH_CLIENT_ID?: string
  OAUTH_CLIENT_SECRET?: string
  OAUTH_REDIRECT_URI?: string
}

/**
 * 上传冷却：只防手滑连点，不做严格限流。
 * 键里带上「本次生成凭据」的指纹，于是同一张图不能连传两次，
 * 但重新生成后马上就能再传——不然「重新生成 → 上传更新链接」会被自己的冷却挡住。
 */
const PUBLISH_COOLDOWN_SECONDS = 10
/** 生成只读上游，留一个很短的间隔避免连点重复扫流水。 */
const GENERATE_COOLDOWN_SECONDS = 5
/** base64 文本长度上限（10 MB 原始字节约 13.4 M 字符）。 */
const MAX_IMAGE_TEXT = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 64
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]
const WALL_CLIENT_CACHE = 'public, max-age=60'
const WALL_EDGE_CACHE = 'public, max-age=86400'

function json(body: unknown, init: ResponseInit = {}): Response {
  return Response.json(body, {
    ...init,
    headers: { 'Cache-Control': 'no-store', ...(init.headers ?? {}) },
  })
}

/** 把异常压成一行可读文本，随 500 一起回给页面，省得再去翻 tail。 */
function describeError(error: unknown): string {
  if (error instanceof Error) {
    const text = `${error.name}: ${error.message}`
    return text.length > 240 ? `${text.slice(0, 240)}…` : text
  }
  return String(error).slice(0, 240)
}

/** 授权链失效：清掉会话 cookie，让前端回到未登录态并引导重新授权。 */
function expiredSession(message: string): Response {
  return json({ message }, { status: 401, headers: { 'Set-Cookie': clearedSessionCookie() } })
}

/** 把会话里的错误统一翻译成响应；上下文刷新过令牌时顺带轮换 cookie。 */
function sessionErrorResponse(
  error: SessionAuthError,
  context: SessionTokenContext | null,
): Response {
  const rotated = context?.rotatedCookie ?? null
  const headers = rotated === null ? undefined : { 'Set-Cookie': rotated }
  if (error.clearCookie) return expiredSession(error.message)
  return json({ message: error.message }, { status: error.status, headers })
}

export async function handleSponsorWallRequest(
  request: Request,
  env: SponsorWallRouteEnv,
): Promise<Response> {
  const url = new URL(request.url)
  const route = `${request.method} ${url.pathname}`

  if (route === 'GET /api/sponsor-wall/config') return handleConfig(env)
  // 「大家的墙」对所有人可见：没登录也能看到「多少人在用」，不需要会话密钥
  if (route === 'GET /api/sponsor-wall/gallery') return handleGallery(env)

  const secret = env.AUTH_SESSION_KEY
  if (secret === undefined) return json({ message: '登录功能尚未配置' }, { status: 503 })

  if (route === 'GET /api/sponsor-wall/mine') return handleMine(request, env, secret)
  if (route === 'POST /api/sponsor-wall/generate') {
    return handleGenerate(request, env, secret)
  }
  if (route === 'POST /api/sponsor-wall/generate/stream') {
    return handleGenerateStream(request, env, secret)
  }
  if (route === 'POST /api/sponsor-wall/publish') {
    return handlePublish(request, env, secret)
  }
  return json({ message: '接口不存在' }, { status: 404 })
}

/**
 * 尺寸与人数都是固定的，回给前端只为了展示，不构成入参。
 * 上传不再依赖服务端图床密钥：用的是登录用户自己的令牌，所以登录可用即可上传。
 */
function handleConfig(env: SponsorWallRouteEnv): Response {
  const enabled = env.AUTH_SESSION_KEY !== undefined
  return json({
    enabled,
    uploadEnabled: enabled,
    width: WALL_WIDTH,
    maxSponsors: WALL_MAX_SPONSORS,
    pageUrl: WALL_PAGE_URL,
  })
}

/** 公开展示：已上传的墙列表与人数，短缓存即可，KV 本身最终一致。 */
async function handleGallery(env: SponsorWallRouteEnv): Promise<Response> {
  const data = await listGallery(env.SPONSOR_WALL_KV)
  return json(data, { headers: { 'Cache-Control': 'public, max-age=60' } })
}

/**
 * 页面加载时取「我自己那张」：KV 里按当前登录用户名存的最新一次上传。
 * 不重新扫流水、不碰图床，没记录就回 null，让页面保持空态。
 */
async function handleMine(
  request: Request,
  env: SponsorWallRouteEnv,
  secret: string,
): Promise<Response> {
  let context: SessionTokenContext
  try {
    context = await openSessionAccessToken(request, secret, parseOAuthClientConfig(env))
  } catch (error) {
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, null)
    return json({ message: '会话校验失败' }, { status: 500 })
  }

  const headers =
    context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie }
  const latest = await readLatest(env.SPONSOR_WALL_KV, context.user.username)
  if (latest === null) return json({ wall: null }, { headers })

  return json(
    {
      wall: {
        url: latest.url,
        thumb: latest.thumb,
        darkUrl: latest.darkUrl,
        updatedAt: latest.updatedAt,
        sponsors: latest.sponsors,
        stableUrl: env.SPONSOR_WALL_KV === undefined ? null : stableImageUrl(context.user.username),
        stablePath: env.SPONSOR_WALL_KV === undefined ? null : stableImagePath(context.user.username),
      },
    },
    { headers },
  )
}

async function handleGenerate(
  request: Request,
  env: SponsorWallRouteEnv,
  secret: string,
): Promise<Response> {
  let context: SessionTokenContext
  try {
    context = await openSessionAccessToken(request, secret, parseOAuthClientConfig(env))
  } catch (error) {
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, null)
    return json({ message: '会话校验失败' }, { status: 500 })
  }

  const cooling = await checkCooldown(
    env,
    `generate:${context.user.id}`,
    GENERATE_COOLDOWN_SECONDS,
  )
  if (cooling !== null) return json({ message: cooling }, { status: 429 })

  const headers =
    context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie }

  const attempt = async () =>
    buildWall({ env, user: context.user, accessToken: context.accessToken })

  try {
    let built
    try {
      built = await attempt()
    } catch (error) {
      // access_token 过期很常见：刷新一次再重试，别让用户重新授权
      if (!(error instanceof WallUnauthorizedError) || context.rotatedCookie !== null) throw error
      await context.refresh()
      built = await attempt()
    }
    // 凭据签发失败不该拖累生成：返回空凭据，页面据此关掉上传入口
    let ticket = ''
    try {
      ticket = await signTicket(secret, {
        username: built.username,
        updatedAt: built.updatedAt,
        sponsors: built.sponsors,
      })
    } catch (error) {
      console.error('[sponsor-wall] ticket signing failed', error)
    }

    return json(
      {
        username: built.username,
        svg: built.svg,
        sponsors: built.sponsors,
        stats: built.stats,
        avatars: built.avatars,
        updatedAt: built.updatedAt,
        footerUrl: built.footerUrl,
        // 上传凭据：签名里带上用户名/时间/人数，上传时服务端只信这里
        ticket,
      },
      {
        headers: context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie },
      },
    )
  } catch (error) {
    const responseHeaders =
      context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie }
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, context)
    if (error instanceof WallScopeError) {
      return json(
        {
          message: '2libra 授权缺少读取通知的权限，请重新授权',
          code: 'insufficient_scope',
          required_scope: 'read:me',
        },
        { status: 403, headers: responseHeaders },
      )
    }
    if (error instanceof WallUnauthorizedError) {
      return expiredSession('2libra 登录态已过期，请重新登录')
    }
    if (error instanceof WallUnavailableError) {
      return json({ message: error.message }, { status: 502, headers: responseHeaders })
    }
    // 未知异常：留在 tail 里，同时把原因回给页面，方便直接定位
    console.error('[sponsor-wall] generate failed', error)
    return json(
      { message: '赞助墙生成失败，请稍后重试', detail: describeError(error) },
      { status: 500, headers },
    )
  }
}

/**
 * 流式生成：与 /generate 同样校验会话、走冷却，但用 SSE 把三段进度边做边推。
 * HTTP 头在流启动前就发出，之后的失败只能走流内 error 事件（带上 status / code，
 * 前端据此复用原来的「重新授权」判断）。
 *
 * 令牌在 openSessionAccessToken 阶段过期会先刷新，轮换 cookie 能随响应头带回；
 * 生成中途的 401 不再隐式重试——SSE 头已发出，新 cookie 没法回传，直接让前端
 * 引导重新登录比「这次成功、下次悄悄掉线」更可预期。
 */
async function handleGenerateStream(
  request: Request,
  env: SponsorWallRouteEnv,
  secret: string,
): Promise<Response> {
  let context: SessionTokenContext
  try {
    context = await openSessionAccessToken(request, secret, parseOAuthClientConfig(env))
  } catch (error) {
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, null)
    return json({ message: '会话校验失败' }, { status: 500 })
  }

  const cooling = await checkCooldown(
    env,
    `generate:${context.user.id}`,
    GENERATE_COOLDOWN_SECONDS,
  )
  if (cooling !== null) return json({ message: cooling }, { status: 429 })

  const initialCookie =
    context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie }
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown): void => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        )
      }
      try {
        const built = await buildWall({
          env,
          user: context.user,
          accessToken: context.accessToken,
          onProgress: (stage) => send('progress', { stage } satisfies { stage: WallStage }),
        })

        // 凭据签发失败不该拖累生成：回空凭据，前端据此关掉上传入口
        let ticket = ''
        try {
          ticket = await signTicket(secret, {
            username: built.username,
            updatedAt: built.updatedAt,
            sponsors: built.sponsors,
          })
        } catch (error) {
          console.error('[sponsor-wall] ticket signing failed', error)
        }

        send('done', {
          username: built.username,
          svg: built.svg,
          sponsors: built.sponsors,
          stats: built.stats,
          avatars: built.avatars,
          updatedAt: built.updatedAt,
          footerUrl: built.footerUrl,
          ticket,
        })
      } catch (error) {
        const payload = streamErrorPayload(error)
        if (payload.consoleError !== null) console.error(payload.consoleError, error)
        send('error', payload.body)
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      // 别让中间层攒着整段流，否则进度事件会一起到达，失去意义
      'X-Accel-Buffering': 'no',
      ...initialCookie,
    },
  })
}

/** 生成失败 → SSE error 事件的载荷；status / code 与一次性接口保持一致。 */
function streamErrorPayload(error: unknown): {
  body: { message: string; code?: string; detail?: string; status: number }
  consoleError: string | null
} {
  if (error instanceof SessionAuthError) {
    return { body: { message: error.message, status: error.status }, consoleError: null }
  }
  if (error instanceof WallScopeError) {
    return {
      body: {
        message: '2libra 授权缺少读取通知的权限，请重新授权',
        code: 'insufficient_scope',
        status: 403,
      },
      consoleError: null,
    }
  }
  if (error instanceof WallUnauthorizedError) {
    return {
      body: { message: '2libra 登录态已过期，请重新登录', status: 401 },
      consoleError: null,
    }
  }
  if (error instanceof WallUnavailableError) {
    return { body: { message: error.message, status: 502 }, consoleError: null }
  }
  return {
    body: {
      message: '赞助墙生成失败，请稍后重试',
      detail: describeError(error),
      status: 500,
    },
    consoleError: '[sponsor-wall] stream generate failed',
  }
}

interface PublishBody {
  image?: unknown
  darkImage?: unknown
  ticket?: unknown
}

/** 只接受 data 段（不带 `data:image/png;base64,` 前缀）的 PNG。 */
function decodePng(text: string): Uint8Array | null {
  const base64 = text.replace(/\s+/g, '')
  if (base64 === '' || base64.length > MAX_IMAGE_TEXT) return null
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null
  let binary: string
  try {
    binary = atob(base64)
  } catch {
    return null
  }
  if (binary.length < 8) return null
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  if (!PNG_MAGIC.every((value, index) => bytes[index] === value)) return null
  return bytes
}

/** 图床上的文件名带用户名与时间，方便在 2libra 图床后台按人检索。 */
function uploadFilename(username: string, updatedAt: string, suffix = ''): string {
  const stamp = updatedAt.replace(/[-: ]/g, '')
  return `sponsor-wall-${userSlug(username)}-${stamp}${suffix}.png`
}

/**
 * 凭据指纹（FNV-1a）：每次生成签的票据都不同，拿它区分「这一版图」。
 * 冷却按它记时，同一版重复上传会被挡，重新生成后的新票据不受上一版影响。
 */
function ticketFingerprint(ticket: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < ticket.length; index += 1) {
    hash ^= ticket.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

async function handlePublish(
  request: Request,
  env: SponsorWallRouteEnv,
  secret: string,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as PublishBody | null
  if (body === null || typeof body.image !== 'string' || typeof body.ticket !== 'string') {
    // 请求体被代理截断时浏览器只会看到笼统失败，这里留一条带体积的日志方便 tail 对照
    console.warn(
      '[sponsor-wall] publish body invalid',
      `content-length=${request.headers.get('content-length') ?? '?'}`,
      `hasImage=${typeof body?.image === 'string'}`,
      `hasTicket=${typeof body?.ticket === 'string'}`,
    )
    return json({ message: '缺少图片内容，请重新生成后再上传' }, { status: 400 })
  }
  const bytes = decodePng(body.image)
  if (bytes === null) {
    return json({ message: '图片格式非法，请重新生成后再上传' }, { status: 400 })
  }
  // darkImage 可选：老客户端只传一张，稳定地址仍按老方式代理单图。
  const darkBytes = typeof body.darkImage === 'string' ? decodePng(body.darkImage) : null
  if (typeof body.darkImage === 'string' && darkBytes === null) {
    return json({ message: '深色图片格式非法，请重新生成后再上传' }, { status: 400 })
  }
  const ticket = await verifyTicket(secret, body.ticket)
  if (ticket === null) {
    return json({ message: '上传凭据已过期，请重新生成后再上传' }, { status: 400 })
  }

  let context: SessionTokenContext
  try {
    context = await openSessionAccessToken(request, secret, parseOAuthClientConfig(env))
  } catch (error) {
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, null)
    return json({ message: '会话校验失败' }, { status: 500 })
  }
  // 票据与登录态必须是同一个人，避免把别人的图挂到自己名下
  if (ticket.username !== context.user.username) {
    return json({ message: '上传凭据与当前账号不匹配，请重新生成' }, { status: 403 })
  }

  const cooling = await checkCooldown(
    env,
    `publish:${context.user.id}:${ticketFingerprint(body.ticket)}`,
    PUBLISH_COOLDOWN_SECONDS,
  )
  if (cooling !== null) return json({ message: cooling }, { status: 429 })

  const headers =
    context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie }

  try {
    // 体积写进日志：2libra 图床单张上限 10 MB，超大图会先在这里露出来
    console.log(
      '[sponsor-wall] publish',
      ticket.username,
      `light=${bytes.byteLength}B`,
      `dark=${darkBytes === null ? 'none' : `${darkBytes.byteLength}B`}`,
    )
    // 一次发布最多占 2 张当天配额（浅色 + 深色）
    const uploaded = await uploadPng(
      context.accessToken,
      bytes,
      uploadFilename(ticket.username, ticket.updatedAt, darkBytes === null ? '' : '-light'),
    )
    let darkUploaded: Awaited<ReturnType<typeof uploadPng>> | null = null
    if (darkBytes !== null) {
      darkUploaded = await uploadPng(
        context.accessToken,
        darkBytes,
        uploadFilename(ticket.username, ticket.updatedAt, '-dark'),
      )
    }
    console.log('[sponsor-wall] uploaded', uploaded.key, darkUploaded?.key ?? '')
    const mapped = await writeLatest(env.SPONSOR_WALL_KV, ticket.username, {
      url: uploaded.url,
      // 2libra 图床只给一个原图地址，没有缩略图与删除地址
      thumb: null,
      deleteUrl: null,
      darkUrl: darkUploaded?.url ?? null,
      darkThumb: null,
      darkDeleteUrl: null,
      updatedAt: ticket.updatedAt,
      sponsors: ticket.sponsors,
    })
    return json(
      {
        url: uploaded.url,
        thumb: null,
        updatedAt: ticket.updatedAt,
        // KV 没绑定时映射不了：只回直连地址，前端据此提示
        stableUrl: mapped ? stableImageUrl(ticket.username) : null,
        stablePath: mapped ? stableImagePath(ticket.username) : null,
        ...(darkUploaded === null ? {} : { darkUrl: darkUploaded.url }),
      },
      { headers },
    )
  } catch (error) {
    if (error instanceof ImageHostError) {
      console.warn('[sponsor-wall] publish image host failed', error.status, error.message)
      // 令牌失效：清 cookie 让页面回到未登录态，重新授权后即可继续
      if (error.status === 401) return expiredSession(error.message)
      if (error.status === 403 && error.code === 'insufficient_scope') {
        return json(
          {
            message: error.message,
            code: 'insufficient_scope',
            required_scope: 'upload',
          },
          { status: 403, headers },
        )
      }
      // 429 = 当天配额用完；413 = 单张超过 10 MB；其余按上游不可用处理
      const status = error.status === 429 || error.status === 413 ? error.status : 502
      return json({ message: error.message }, { status, headers })
    }
    console.error('[sponsor-wall] publish failed', describeError(error))
    // detail 随 500 回给页面：失败原因直接显示在错误行里，不必再翻 tail
    return json(
      { message: '上传失败，请稍后重试', detail: describeError(error) },
      { status: 500, headers },
    )
  }
}

/**
 * 稳定地址：`/sponsor-wall/image/<username>.svg`。
 *
 * 先读最新映射，再按图片版本查边缘缓存。客户端缓存一分钟。
 */
export async function handleSponsorWallImage(
  request: Request,
  env: SponsorWallRouteEnv,
  context?: { waitUntil(promise: Promise<unknown>): void },
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const url = new URL(request.url)
  const name = parseStableImagePath(url.pathname)
  if (name === null) return new Response('Not Found', { status: 404 })

  const latest = await readLatest(env.SPONSOR_WALL_KV, name)
  if (latest === null) {
    return new Response('还没有人为这个用户名生成赞助墙', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }

  const theme = url.searchParams.get('theme')
  const darkUrl = theme === 'light' || theme === 'dark' ? null : latest.darkUrl
  const imageUrl = theme === 'dark' ? (latest.darkUrl ?? latest.url) : latest.url
  const head = request.method === 'HEAD'
  const cache = (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default
  let cacheKey: Request | undefined
  if (cache !== undefined) {
    // 图上时间精度只有一分钟，同一分钟内重新发布也要用图床地址区分。
    const version = JSON.stringify([imageUrl, darkUrl, latest.updatedAt])
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(version))
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    url.pathname = stableImagePath(name)
    url.search = `?wall-cache-v1=${hash}`
    cacheKey = new Request(url)
    const cached = await cache.match(cacheKey).catch(() => undefined)
    if (cached !== undefined) {
      const headers = new Headers(cached.headers)
      headers.set('Cache-Control', WALL_CLIENT_CACHE)
      // 边缘缓存的版本地址和客户端访问的稳定地址有独立的有效期。
      headers.delete('Age')
      headers.delete('Date')
      if (head) void cached.body?.cancel().catch(() => undefined)
      return new Response(head ? null : cached.body, { headers })
    }
  }

  const response = await renderWallImage(userSlug(name), imageUrl, darkUrl, latest.updatedAt, head)
  if (!head && response.ok && cache !== undefined && cacheKey !== undefined && context !== undefined) {
    const stored = response.clone()
    stored.headers.set('Cache-Control', WALL_EDGE_CACHE)
    context.waitUntil(cache.put(cacheKey, stored).catch(() => undefined))
  }
  return response
}

async function renderWallImage(
  name: string,
  imageUrl: string,
  darkUrl: string | null,
  updatedAt: string,
  head: boolean,
): Promise<Response> {
  let images: [Response, Response | null]
  try {
    images = await Promise.all([
      fetchWallImage(imageUrl),
      darkUrl === null ? null : fetchWallImage(darkUrl),
    ])
  } catch {
    return new Response('图床暂时不可用', {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }
  const [lightResponse, darkResponse] = images
  if (!lightResponse.ok || (darkResponse !== null && !darkResponse.ok)) {
    return new Response('图床上的图片不存在', {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }

  const cacheHeaders = {
    'Cache-Control': WALL_CLIENT_CACHE,
    // 方便排查「拿到的是哪一版」
    'X-Wall-Updated-At': updatedAt,
  }

  // 显式主题和旧版单图都直接代理一张 PNG。
  if (darkResponse === null) {
    const contentType = (lightResponse.headers.get('content-type') ?? '').toLowerCase()
    if (head) void lightResponse.body?.cancel().catch(() => undefined)
    return new Response(head ? null : lightResponse.body, {
      headers: {
        'Content-Type': contentType.startsWith('image/') ? contentType : 'image/png',
        ...cacheHeaders,
      },
    })
  }

  // 新记录：两张 PNG 内嵌进一个 SVG，按 prefers-color-scheme 自动选一张。
  const [lightBytes, darkBytes] = await Promise.all([
    lightResponse.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
    darkResponse.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
  ])
  const lightSize = parsePngSize(lightBytes)
  const darkSize = parsePngSize(darkBytes)
  if (
    lightSize === null ||
    darkSize === null ||
    lightSize.width !== darkSize.width ||
    lightSize.height !== darkSize.height
  ) {
    return new Response('两张赞助墙图片尺寸不一致', {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }
  const svg = buildThemeSvg({
    width: lightSize.width,
    height: lightSize.height,
    displayWidth: WALL_WIDTH,
    light: lightBytes,
    dark: darkBytes,
    title: `2libra 赞助者墙 · @${name}`,
  })
  return new Response(head ? null : svg, {
    headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', ...cacheHeaders },
  })
}

/** 图床取图统一超时与 Accept，避免每条分支各写一遍。 */
function fetchWallImage(url: string): Promise<Response> {
  return fetch(url, {
    headers: { Accept: 'image/*' },
    signal: AbortSignal.timeout(15_000),
  })
}

/** KV 存在时做一个短冷却；没绑定 KV 就不拦（部署成本优先）。 */
async function checkCooldown(
  env: SponsorWallRouteEnv,
  key: string,
  seconds: number,
): Promise<string | null> {
  const kv = env.SPONSOR_WALL_KV
  if (kv === undefined) return null
  const kvKey = `wall:cooldown:${key}`
  const existing = await kv.get(kvKey).catch(() => null)
  if (existing !== null && existing !== '') {
    const startedAt = Number(existing)
    const elapsed = Number.isFinite(startedAt)
      ? Math.floor((Date.now() - startedAt) / 1000)
      : seconds
    const wait = Math.max(1, seconds - elapsed)
    return `操作太频繁了，请 ${wait} 秒后再试`
  }
  await kv.put(kvKey, String(Date.now()), { expirationTtl: seconds }).catch(() => undefined)
  return null
}
