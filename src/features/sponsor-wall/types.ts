/** 赞助墙接口的数据形状，与 worker/sponsorWall 的响应保持一致。 */

export interface SponsorWallFeatureConfig {
  enabled: boolean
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
  domain: string
  folder: string
  svgPath: string
  urls: WallUrls
  sponsors: number
  stats: WallStats
  updatedAt: string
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
}
