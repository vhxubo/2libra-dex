/**
 * 生成编排：扫流水 → 补头像 → 渲染 SVG。
 *
 * 渲染与上传是两步：默认只渲染，把 SVG 交给前端预览与下载；只有显式要求上传时
 * 才会提交到 GitHub。图片始终由服务端渲染，前端没有「上传图片」的入口。
 */
import type { SessionUser } from '../session'
import { loadAvatars } from './avatars'
import { commitFiles, type WallFile } from './github'
import { normalizeDomain, wallPaths, wallUrls } from './paths'
import {
  DEFAULT_TIERS,
  groupByTier,
  renderWallSvg,
  type WallRenderConfig,
  type WallTier,
} from './render'
import type { SponsorWallConfig, SponsorWallEnv } from './config'
import { hydrateAvatars, scanSponsors } from './sponsors'
import type { WallInput, WallStats } from './types'

const MIN_WIDTH = 480
const MAX_WIDTH = 1200
const MAX_TITLE_LENGTH = 80
const MAX_URL_LENGTH = 200

/** 固定按北京时间展示，不受 Worker 所在区域影响。 */
export function formatWallTime(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type WallInputResult = { ok: true; input: WallInput } | { ok: false; message: string }

/** 校验前端提交的配置；域名是必填项，它决定仓库目录。 */
export function parseWallInput(body: unknown, maxSponsorsLimit: number): WallInputResult {
  if (!isRecord(body)) return { ok: false, message: '请求内容格式非法' }

  const rawDomain = typeof body.domain === 'string' ? body.domain : ''
  if (rawDomain.trim() === '') return { ok: false, message: '请填写要归属的域名' }
  const domain = normalizeDomain(rawDomain)
  if (domain === null) return { ok: false, message: '域名格式非法，例如 blog.example.com' }

  const rawTitle = typeof body.title === 'string' ? body.title.trim() : ''
  if ([...rawTitle].length > MAX_TITLE_LENGTH) {
    return { ok: false, message: `标题最多 ${MAX_TITLE_LENGTH} 个字符` }
  }

  const rawGithub = typeof body.github === 'string' ? body.github.trim() : ''
  if (rawGithub !== '') {
    if (rawGithub.length > MAX_URL_LENGTH) return { ok: false, message: '链接过长' }
    let parsed: URL
    try {
      parsed = new URL(rawGithub)
    } catch {
      return { ok: false, message: '链接需要是完整的 http(s) 地址' }
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, message: '链接需要是完整的 http(s) 地址' }
    }
  }

  const rawWidth = typeof body.width === 'number' ? body.width : Number(body.width)
  const width = Number.isFinite(rawWidth) ? Math.trunc(rawWidth) : 800
  if (width < MIN_WIDTH || width > MAX_WIDTH) {
    return { ok: false, message: `画布宽度需要在 ${MIN_WIDTH}–${MAX_WIDTH} 之间` }
  }

  const rawMax = typeof body.maxSponsors === 'number' ? body.maxSponsors : Number(body.maxSponsors)
  const requested = Number.isFinite(rawMax) ? Math.trunc(rawMax) : maxSponsorsLimit
  const maxSponsors = Math.min(maxSponsorsLimit, Math.max(1, requested))

  return {
    ok: true,
    input: {
      domain,
      title: rawTitle === '' ? '2libra 赞助者墙' : rawTitle,
      github: rawGithub,
      width,
      maxSponsors,
    },
  }
}

/** 请求体里的 upload 开关：只接受布尔值，缺省为 false（默认不上传）。 */
export function parseUploadFlag(body: unknown): boolean {
  return isRecord(body) && body.upload === true
}

export interface BuildWallOptions {
  env: SponsorWallEnv
  user: SessionUser
  accessToken: string
  input: WallInput
  /** 最多扫描的流水页数。 */
  maxPages: number
  tiers?: WallTier[]
}

export interface BuiltWall {
  domain: string
  folder: string
  svgPath: string
  svg: string
  /** 上传时写入仓库的元数据快照。 */
  meta: string
  sponsors: number
  stats: WallStats
  updatedAt: string
}

/** 只渲染，不碰 GitHub；SVG 直接回给前端展示与下载。 */
export async function buildWall({
  env,
  user,
  accessToken,
  input,
  maxPages,
  tiers = DEFAULT_TIERS,
}: BuildWallOptions): Promise<BuiltWall> {
  const scanned = await scanSponsors(accessToken, { self: user, maxPages })
  const kept = scanned.sponsors.slice(0, input.maxSponsors)
  const hydrated = await hydrateAvatars(kept, accessToken)

  // 头像按所在档位的展示尺寸内联：档位之间共用同一张图时尺寸不同，各取各的
  const sized = groupByTier(kept, tiers)
  const avatarEntries = sized
    .filter((sponsor) => sponsor.avatarUrl !== null)
    .map((sponsor) => ({
      url: sponsor.avatarUrl as string,
      size: tiers.find((tier) => tier.id === sponsor.tierId)?.avatar ?? 56,
    }))
  const avatars = await loadAvatars(avatarEntries, env.SPONSOR_WALL_KV)

  const renderConfig: WallRenderConfig = {
    width: input.width,
    title: input.title,
    github: input.github,
    tiers,
  }
  const updatedAt = formatWallTime()
  const svg = renderWallSvg({
    sponsors: kept,
    config: renderConfig,
    updatedAt,
    avatarHref: (sponsor, size) =>
      sponsor.avatarUrl === null ? null : (avatars.get(`${size}|${sponsor.avatarUrl}`) ?? null),
  })

  const paths = wallPaths(user.username, input.domain)
  const meta = {
    username: user.username,
    domain: input.domain,
    generated_at: new Date().toISOString(),
    updated_at: updatedAt,
    sponsors: kept.length,
    stats: scanned.stats,
    config: {
      title: input.title,
      github: input.github,
      width: input.width,
      maxSponsors: input.maxSponsors,
    },
    avatarHydration: hydrated,
    renderer: '2libra-dex/sponsor-wall',
  }

  return {
    domain: input.domain,
    folder: paths.folder,
    svgPath: paths.svg,
    svg,
    meta: `${JSON.stringify(meta, null, 2)}\n`,
    sponsors: kept.length,
    stats: scanned.stats,
    updatedAt,
  }
}

export interface UploadWallOptions {
  config: SponsorWallConfig
  user: SessionUser
  built: BuiltWall
}

/**
 * 把渲染结果提交到仓库；同名目录直接覆盖（依赖 contents API 的 sha 更新语义）。
 * 返回 CDN / raw / 网页三种地址，README 用 CDN，页面预览用 raw。
 */
export async function uploadWall({
  config,
  user,
  built,
}: UploadWallOptions): Promise<{ commit: string | null; urls: ReturnType<typeof wallUrls> }> {
  const files: WallFile[] = [
    { path: built.svgPath, content: built.svg },
    { path: `${built.folder}/meta.json`, content: built.meta },
  ]
  const commit = await commitFiles(
    config,
    files,
    `chore(sponsor-wall): update ${user.username}/${built.domain}`,
  )
  return { commit, urls: wallUrls(config, built.svgPath) }
}
