/**
 * 赞助墙的固定配置与图床密钥。
 *
 * 页面只留一个「生成」按钮：画布宽度、展示人数、图片尺寸全部写死在这里，
 * 前端不提交任何配置项，因此没有可填错、可被放大的入参。
 */

/** 画布宽度固定 800，够 README 正文宽度，也不至于让头像过小。 */
export const WALL_WIDTH = 800
/** 展示人数固定：按打赏金额取前 N 位。 */
export const WALL_MAX_SPONSORS = 60
/** 单次生成最多扫描的通知页数（上游 50 条/页）。 */
export const WALL_MAX_PAGES = 40

/** 站点线上地址：生成图左下角展示的完整路径由它拼出。 */
export const SITE_URL = 'https://2libra-dex.vhxubo.com'
export const WALL_PAGE_PATH = '/sponsor-wall'
/** 左下角那行小字：赞助墙页面的线上完整路径。 */
export const WALL_PAGE_URL = `${SITE_URL}${WALL_PAGE_PATH}`
/** 按用户名取最新图的稳定路径前缀。 */
export const WALL_IMAGE_PATH = `${WALL_PAGE_PATH}/image`

/** EasyImages 2.0 图床接口。密钥不进仓库，走 SPONSOR_WALL_IMAGE_TOKEN。 */
export const IMAGE_API = 'https://pic.mxpy.cn/api/index.php'

/** KV 只需这几个方法，避免为一个可选绑定引入 workers-types。 */
export interface SponsorWallKV {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  /** 列举键：只用于「大家的墙」；老 mock / 未实现的绑定可以缺这个方法。 */
  list?(options?: {
    prefix?: string
    limit?: number
    cursor?: string
  }): Promise<{
    keys: Array<{ name: string }>
    list_complete: boolean
    cursor?: string
  }>
}

export interface SponsorWallEnv {
  /** 图床 API 密钥；配置后才有「上传」入口。 */
  SPONSOR_WALL_IMAGE_TOKEN?: string
  /** 可选：存「用户名 → 最新图」映射，并缓存内联头像。 */
  SPONSOR_WALL_KV?: SponsorWallKV
}

export interface SponsorWallConfig {
  token: string
}

/** 缺密钥返回 null，接口据此回 503（生成与下载不受影响）。 */
export function parseSponsorWallConfig(env: SponsorWallEnv): SponsorWallConfig | null {
  const token = env.SPONSOR_WALL_IMAGE_TOKEN?.trim()
  if (token === undefined || token === '') return null
  return { token }
}
