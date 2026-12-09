/**
 * 赞助墙功能的环境配置。
 *
 * 生成与上传全部在 Worker 内完成：浏览器只提交配置（域名、标题等），
 * 不提交任何图片，因此不存在「谁都能往仓库里塞图」的入口。
 */

/** 目标仓库缺省值：只放生成物的独立仓库，避免和站点代码仓库混在一起。 */
export const DEFAULT_REPO = 'vhxubo/2libra-assets'
export const DEFAULT_BRANCH = 'main'
/** 单次生成最多扫描的流水页数（50 笔/页），用于兜住 Worker 子请求预算。 */
export const DEFAULT_MAX_PAGES = 40
/** 单次生成最多展示的赞助者数量。 */
export const DEFAULT_MAX_SPONSORS = 60
export const MAX_SPONSORS_LIMIT = 100
export const MAX_PAGES_LIMIT = 60

const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]{1,120}$/

/** KV 只需这两个方法，避免为一个可选绑定引入 workers-types。 */
export interface SponsorWallKV {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}

export interface SponsorWallEnv {
  GITHUB_TOKEN?: string
  SPONSOR_WALL_REPO?: string
  SPONSOR_WALL_BRANCH?: string
  SPONSOR_WALL_CDN_BASE?: string
  SPONSOR_WALL_MAX_PAGES?: string
  SPONSOR_WALL_MAX_SPONSORS?: string
  SPONSOR_WALL_KV?: SponsorWallKV
}

export interface SponsorWallConfig {
  /** `owner/repo`。 */
  repo: string
  branch: string
  token: string
  /** 图片 CDN 前缀，默认 jsDelivr。 */
  cdnBase: string
  maxPages: number
  maxSponsors: number
}

function clampNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const parsed = Number(raw.trim())
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

/**
 * 解析配置；缺 GITHUB_TOKEN 或仓库名非法时返回 null，接口据此回 503，
 * 与登录未配置时的降级方式保持一致。
 */
export function parseSponsorWallConfig(env: SponsorWallEnv): SponsorWallConfig | null {
  const token = env.GITHUB_TOKEN?.trim()
  if (token === undefined || token === '') return null
  const repo = (env.SPONSOR_WALL_REPO ?? DEFAULT_REPO).trim()
  if (!REPO_PATTERN.test(repo)) return null
  const branch = (env.SPONSOR_WALL_BRANCH ?? DEFAULT_BRANCH).trim()
  if (!BRANCH_PATTERN.test(branch)) return null
  const cdnBase = (
    env.SPONSOR_WALL_CDN_BASE?.trim() || `https://cdn.jsdelivr.net/gh/${repo}@${branch}`
  ).replace(/\/+$/, '')
  return {
    repo,
    branch,
    token,
    cdnBase,
    maxPages: clampNumber(env.SPONSOR_WALL_MAX_PAGES, DEFAULT_MAX_PAGES, 1, MAX_PAGES_LIMIT),
    maxSponsors: clampNumber(
      env.SPONSOR_WALL_MAX_SPONSORS,
      DEFAULT_MAX_SPONSORS,
      1,
      MAX_SPONSORS_LIMIT,
    ),
  }
}
