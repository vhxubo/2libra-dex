/** 赞助墙接口的数据形状，与 worker/sponsorWall 的响应保持一致。 */

/** 生成阶段：流式接口依次回传 scan → avatars → render。 */
export type WallStage = 'scan' | 'avatars' | 'render'

export interface SponsorWallFeatureConfig {
  /** 功能是否可用（登录已配置）。生成与下载不依赖图床。 */
  enabled: boolean
  /** 是否可以上传（登录可用即可，上传用用户自己的 2libra 令牌）。 */
  uploadEnabled: boolean
  /** 固定画布宽度，只用于展示。 */
  width: number
  /** 固定展示人数，只用于展示。 */
  maxSponsors: number
  /** 生成图左下角的线上完整路径。 */
  pageUrl: string
}

export interface WallAvatarStats {
  total: number
  loaded: number
  placeholder: number
  reasons: Record<string, number>
}

export interface WallStats {
  totalCoins: number
  totalTransactions: number
  scannedPages: number
  totalPages: number
  truncated: boolean
  skippedSelf: number
}

/** 生成结果：SVG 已内联头像，可直接预览与导出。 */
export interface WallPreview {
  username: string
  svg: string
  sponsors: number
  stats: WallStats
  avatars: WallAvatarStats
  updatedAt: string
  footerUrl: string
  /** 上传凭据：服务端签名，上传时必须带上。 */
  ticket: string
}

/** 上传结果：直连地址 + 按用户名固定下来的稳定地址。 */
export interface WallPublish {
  url: string
  thumb: string | null
  updatedAt: string
  /** KV 未绑定映射时为 null。 */
  stableUrl: string | null
  stablePath: string | null
  /** 深色 PNG 的图床直链；旧客户端上传时没有。 */
  darkUrl?: string
  /** 图上的人数；从「自己的旧墙」读回来时一定有。 */
  sponsors?: number
}

/** 服务端记录里已有的那张墙，比本次上传结果多带上人数。 */
export interface SavedWall extends WallPublish {
  sponsors: number
}

export interface PublishPayload {
  /** 浅色 PNG 的 base64（不带 data URL 前缀）。 */
  image: string
  /** 深色 PNG 的 base64；带上后稳定地址会返回主题自适应 SVG。 */
  darkImage?: string
  /** 生成时拿到的上传凭据。 */
  ticket: string
}

/** 「大家的墙」里的一条：只包含可公开展示的字段。 */
export interface GalleryWall {
  username: string
  /** 图床缩略图；没有就用 stableUrl 兜底。 */
  thumb: string | null
  /** 按用户名固定的稳定地址，永远指向最新一张。 */
  stableUrl: string
  sponsors: number
  updatedAt: string
}

/** 大家都在用：已上传赞助墙的人数与列表。 */
export interface GalleryData {
  count: number
  walls: GalleryWall[]
}
