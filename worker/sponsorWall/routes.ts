/**
 * 赞助墙接口：`/api/sponsor-wall/*`。
 *
 * - GET  /config    功能是否配置（仓库、上限），前端据此决定入口是否可用
 * - GET  /walls     当前用户已生成的墙（读仓库目录 + 每份 meta.json）
 * - POST /generate  扫流水 → 渲染 → 上传，返回 CDN 地址
 *
 * 只有登录用户能生成；没有「上传图片」的入参，图片永远由服务端渲染。
 */
import { openSessionAccessToken, SessionAuthError, type SessionTokenContext } from '../authorized'
import { parseOAuthClientConfig } from '../oauth'
import { clearedSessionCookie, type SessionUser } from '../session'
import { parseSponsorWallConfig, type SponsorWallConfig, type SponsorWallEnv } from './config'
import { generateWall, parseWallInput } from './generate'
import { GitHubError, listWallDomains, readFileText } from './github'
import { slugify, wallPaths, wallUrls } from './paths'
import { WallScopeError, WallUnauthorizedError, WallUnavailableError } from './sponsors'
import type { WallInput } from './types'

export interface SponsorWallRouteEnv extends SponsorWallEnv {
  AUTH_SESSION_KEY?: string
  OAUTH_CLIENT_ID?: string
  OAUTH_CLIENT_SECRET?: string
  OAUTH_REDIRECT_URI?: string
}

/** 同一账号两次生成之间的最小间隔（秒）；只防手滑连点，不做严格限流。 */
const COOLDOWN_SECONDS = 30

function json(body: unknown, init: ResponseInit = {}): Response {
  return Response.json(body, {
    ...init,
    headers: { 'Cache-Control': 'no-store', ...(init.headers ?? {}) },
  })
}

/** 授权链失效：清掉会话 cookie，让前端回到未登录态并引导重新授权。 */
function expiredSession(message: string): Response {
  return json(
    { message },
    { status: 401, headers: { 'Set-Cookie': clearedSessionCookie() } },
  )
}

/** 把会话里的错误统一翻译成响应；上下文刷新过令牌时顺带轮换 cookie。 */
function sessionErrorResponse(error: SessionAuthError, context: SessionTokenContext | null): Response {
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

  const config = parseSponsorWallConfig(env)
  if (config === null) return json({ message: '赞助墙功能尚未配置' }, { status: 503 })
  const secret = env.AUTH_SESSION_KEY
  if (secret === undefined) return json({ message: '登录功能尚未配置' }, { status: 503 })

  if (route === 'GET /api/sponsor-wall/walls') return handleWalls(request, env, config, secret)
  if (route === 'POST /api/sponsor-wall/generate') {
    return handleGenerate(request, env, config, secret)
  }
  return json({ message: '接口不存在' }, { status: 404 })
}

/** 仓库名不算机密，公开给前端用于展示目标仓库；未配置时 enabled=false。 */
function handleConfig(env: SponsorWallRouteEnv): Response {
  const config = parseSponsorWallConfig(env)
  if (config === null) {
    return json({ enabled: false, repo: null, branch: null, maxSponsors: 0, maxPages: 0 })
  }
  return json({
    enabled: true,
    repo: config.repo,
    branch: config.branch,
    maxSponsors: config.maxSponsors,
    maxPages: config.maxPages,
  })
}

async function handleWalls(
  request: Request,
  env: SponsorWallRouteEnv,
  config: SponsorWallConfig,
  secret: string,
): Promise<Response> {
  let context: SessionTokenContext
  try {
    context = await openSessionAccessToken(request, secret, parseOAuthClientConfig(env))
  } catch (error) {
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, null)
    return json({ message: '会话校验失败' }, { status: 500 })
  }

  const username = context.user.username
  const headers = context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie }
  try {
    const domains = await listWallDomains(config, slugify(username, 'anonymous'))
    const walls = await Promise.all(
      domains.map(async (domain) => {
        const paths = wallPaths(username, domain)
        const meta = await readWallMeta(config, paths.meta)
        return {
          domain,
          folder: paths.folder,
          svgPath: paths.svg,
          urls: wallUrls(config, paths.svg),
          sponsors: meta?.sponsors ?? null,
          updatedAt: meta?.updatedAt ?? null,
        }
      }),
    )
    return json({ username, walls }, { headers })
  } catch (error) {
    if (error instanceof GitHubError) {
      return json({ message: error.message }, { status: 502, headers })
    }
    return json({ message: '读取已生成的赞助墙失败' }, { status: 500, headers })
  }
}

/** meta.json 是生成时写下的快照；读不到或格式变了都不该让列表整体失败。 */
async function readWallMeta(
  config: SponsorWallConfig,
  path: string,
): Promise<{ sponsors: number | null; updatedAt: string | null } | null> {
  try {
    const text = await readFileText(config, path)
    if (text === null) return null
    const parsed = JSON.parse(text) as { sponsors?: unknown; updated_at?: unknown }
    return {
      sponsors: typeof parsed.sponsors === 'number' ? parsed.sponsors : null,
      updatedAt: typeof parsed.updated_at === 'string' ? parsed.updated_at : null,
    }
  } catch {
    return null
  }
}

async function handleGenerate(
  request: Request,
  env: SponsorWallRouteEnv,
  config: SponsorWallConfig,
  secret: string,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as unknown
  const parsed = parseWallInput(body, config)
  if (!parsed.ok) return json({ message: parsed.message }, { status: 400 })

  let context: SessionTokenContext
  try {
    context = await openSessionAccessToken(request, secret, parseOAuthClientConfig(env))
  } catch (error) {
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, null)
    return json({ message: '会话校验失败' }, { status: 500 })
  }

  const cooldown = await checkCooldown(env, context.user)
  if (cooldown !== null) return json({ message: cooldown }, { status: 429 })

  try {
    const result = await runGenerate(context, env, config, parsed.input)
    return json(result, {
      headers: context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie },
    })
  } catch (error) {
    const headers =
      context.rotatedCookie === null ? undefined : { 'Set-Cookie': context.rotatedCookie }
    if (error instanceof SessionAuthError) return sessionErrorResponse(error, context)
    if (error instanceof WallScopeError) {
      return json(
        {
          message: '2libra 授权缺少读取金币流水的权限，请重新授权',
          code: 'insufficient_scope',
          required_scope: 'read:economy',
        },
        { status: 403, headers },
      )
    }
    if (error instanceof WallUnauthorizedError) {
      return expiredSession('2libra 登录态已过期，请重新登录')
    }
    if (error instanceof GitHubError) {
      return json({ message: error.message }, { status: 502, headers })
    }
    if (error instanceof WallUnavailableError) {
      return json({ message: error.message }, { status: 502, headers })
    }
    return json({ message: '赞助墙生成失败，请稍后重试' }, { status: 500, headers })
  }
}

/** 401 时刷新一次令牌再重试：access_token 过期很常见，不该让用户重新授权。 */
async function runGenerate(
  context: SessionTokenContext,
  env: SponsorWallRouteEnv,
  config: SponsorWallConfig,
  input: WallInput,
) {
  try {
    return await generateWall({
      config,
      env,
      user: context.user,
      accessToken: context.accessToken,
      input,
    })
  } catch (error) {
    if (!(error instanceof WallUnauthorizedError) || context.rotatedCookie !== null) throw error
    await context.refresh()
    return await generateWall({
      config,
      env,
      user: context.user,
      accessToken: context.accessToken,
      input,
    })
  }
}

/** KV 存在时做一个 30 秒冷却；没绑定 KV 就不拦（部署成本优先）。 */
async function checkCooldown(env: SponsorWallRouteEnv, user: SessionUser): Promise<string | null> {
  const kv = env.SPONSOR_WALL_KV
  if (kv === undefined) return null
  const key = `wall:cooldown:${user.id}`
  const existing = await kv.get(key).catch(() => null)
  if (existing !== null && existing !== '') {
    const startedAt = Number(existing)
    const elapsed = Number.isFinite(startedAt)
      ? Math.floor((Date.now() - startedAt) / 1000)
      : COOLDOWN_SECONDS
    const wait = Math.max(1, COOLDOWN_SECONDS - elapsed)
    return `生成太频繁了，请 ${wait} 秒后再试`
  }
  await kv
    .put(key, String(Date.now()), { expirationTtl: COOLDOWN_SECONDS })
    .catch(() => undefined)
  return null
}
