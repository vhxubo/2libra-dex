/** 赞助墙接口的数据形状，与 worker/sponsorWall 的响应保持一致。 */

export interface SponsorWallFeatureConfig {
  /** 功能是否可用（登录已配置）。预览与下载不依赖 GitHub。 */
  enabled: boolean
  /** 是否支持上传到 GitHub（仓库与令牌已配置）。 */
  uploadEnabled: boolean
  repo: string | null
  branch: string | null
  maxSponsors: number
  maxPages: number
}

export interface WallUrls {
  /** jsDelivr CDN 地址（README / 博客里用这个）。 */
  svg: string
  /** GitHub raw 地址（缓存短，生成后立刻预览用）。 */
  raw: string
  /** GitHub 网页地址。 */
  page: string
}

export interface WallStats {
  totalCoins: number
  totalTransactions: number
  scannedPages: number
  totalPages: number
  truncated: boolean
  skippedSelf: number
}

export interface WallResult {
  /** 是否已提交到 GitHub；false 时只有 svg，用于预览与下载。 */
  uploaded: boolean
  domain: string
  folder: string
  svgPath: string
  /** 服务端渲染的 SVG（头像已内联）。 */
  svg: string
  sponsors: number
  stats: WallStats
  updatedAt: string
  /** 上传后的三种地址；未上传时为 null。 */
  urls: WallUrls | null
  commit: string | null
}

export interface WallSummary {
  domain: string
  folder: string
  svgPath: string
  urls: WallUrls
  sponsors: number | null
  updatedAt: string | null
}

export interface GenerateWallPayload {
  domain: string
  title: string
  github: string
  width: number
  maxSponsors: number
  /** true 才提交到 GitHub；默认 false，只渲染。 */
  upload?: boolean
}
