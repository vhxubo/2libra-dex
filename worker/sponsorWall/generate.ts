/**
 * 生成编排：扫打赏通知 → 内联头像 → 渲染 SVG。
 *
 * 入参只有「当前登录用户」：画布宽度、人数上限、左下路径都来自固定配置，
 * 前端没有可调的旋钮。渲染与上传统统分开——生成只回 SVG，
 * 用户点下载或上传时再处理，图片永远由服务端渲染，浏览器不提交任何素材。
 */
import type { SessionUser } from '../session'
import { loadAvatars } from './avatars'
import { WALL_MAX_PAGES, WALL_MAX_SPONSORS, WALL_PAGE_URL, WALL_WIDTH } from './config'
import type { SponsorWallEnv } from './config'
import { planTiers, groupByTier, renderWallSvg, type WallRenderConfig, type WallTier } from './render'
import { scanSponsors } from './sponsors'
import type { WallStage, WallStats } from './types'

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

export interface BuildWallOptions {
  env: SponsorWallEnv
  user: SessionUser
  accessToken: string
  /** 不传就按这一墙的实际金额区间自动切档（见 planTiers）。 */
  tiers?: WallTier[]
  /** 进入每个阶段时回调一次；一次性接口不传，流式接口据此推送进度。 */
  onProgress?: (stage: WallStage) => void
}

export interface BuiltWall {
  username: string
  /** 渲染结果（头像已内联），前端据此预览、导出与上传。 */
  svg: string
  sponsors: number
  stats: WallStats
  /** 头像内联结果：总数 / 成功 / 默认图案，页面据此提示「几个人用了默认头像」。 */
  avatars: AvatarStats
  updatedAt: string
  /** 图上左下角展示的线上路径。 */
  footerUrl: string
}

export interface AvatarStats {
  total: number
  loaded: number
  placeholder: number
  /** 失败原因 → 次数（too-large / http:404 / not-image ...）。 */
  reasons: Record<string, number>
}

/**
 * 只渲染，不碰图床。头像内联在 SVG 里，所以返回时图片已经「加载完成」，
 * 前端不需要再等外部图片，直接用即可。
 */
export async function buildWall({
  env,
  user,
  accessToken,
  tiers,
  onProgress,
}: BuildWallOptions): Promise<BuiltWall> {
  onProgress?.('scan')
  const scanned = await scanSponsors(accessToken, { self: user, maxPages: WALL_MAX_PAGES })
  const kept = scanned.sponsors.slice(0, WALL_MAX_SPONSORS)
  // 档位由这一墙的金额区间现算：每个用户的上限不同，写死 1000/500 会把大部分人压成一档
  const planned = tiers ?? planTiers(kept)

  // 头像是最容易出问题的一环（上游慢、缩放服务抖动、KV 写入受限）。
  // 这里任何一步失败都只降级成 jdenticon 默认头像，不让整面墙跟着 500。
  onProgress?.('avatars')
  let avatars: Awaited<ReturnType<typeof loadAvatars>> = {
    hrefs: new Map<string, string | null>(),
    loaded: 0,
    failed: 0,
    reasons: {},
  }
  try {
    // 通知里已经带着当前头像，不再逐人查 /v1/users/:name
    // 头像按所在档位的展示尺寸内联：档位之间共用同一张图时尺寸不同，各取各的
    const sized = groupByTier(kept, planned)
    const avatarEntries = sized
      .filter((sponsor) => sponsor.avatarUrl !== null)
      .map((sponsor) => ({
        url: sponsor.avatarUrl as string,
        size: planned.find((tier) => tier.id === sponsor.tierId)?.avatar ?? 56,
      }))
    avatars = await loadAvatars(avatarEntries, env.SPONSOR_WALL_KV)
  } catch (error) {
    console.error('[sponsor-wall] avatar stage failed, falling back to default identicons', error)
  }
  if (avatars.failed > 0) {
    console.warn('[sponsor-wall] avatar failures', avatars.failed, avatars.reasons)
  }

  const renderConfig: WallRenderConfig = {
    width: WALL_WIDTH,
    title: `2libra 赞助者墙 · @${user.username}`,
    footerUrl: WALL_PAGE_URL,
    tiers: planned,
  }
  onProgress?.('render')
  const updatedAt = formatWallTime()
  const svg = renderWallSvg({
    sponsors: kept,
    config: renderConfig,
    updatedAt,
    avatarHref: (sponsor, size) =>
      sponsor.avatarUrl === null ? null : (avatars.hrefs.get(`${size}|${sponsor.avatarUrl}`) ?? null),
  })

  return {
    username: user.username,
    svg,
    sponsors: kept.length,
    stats: scanned.stats,
    avatars: {
      total: kept.length,
      loaded: avatars.loaded,
      placeholder: Math.max(0, kept.length - avatars.loaded),
      reasons: avatars.reasons,
    },
    updatedAt,
    footerUrl: WALL_PAGE_URL,
  }
}
