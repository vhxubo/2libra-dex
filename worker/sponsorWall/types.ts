/** 赞助墙的共享类型：流水聚合、渲染、上传与接口响应都用这一套。 */

/** 一位赞助者（按打赏人聚合后的一行）。 */
export interface WallSponsor {
  id: string | null
  username: string | null
  avatarUrl: string | null
  /** 累计打赏金币。 */
  coins: number
  /** 打赏笔数。 */
  count: number
  /** 最近一次打赏时间（上游原始字符串）。 */
  lastAt: string | null
}

export interface WallStats {
  totalCoins: number
  /** 上游 `receive_reward` 总笔数。 */
  totalTransactions: number
  /** 实际扫描到的流水页数与上游总页数。 */
  scannedPages: number
  totalPages: number
  /** 因页数上限没有扫完，墙只覆盖最近的一部分流水。 */
  truncated: boolean
  /** 自己打赏自己的记录数，已排除。 */
  skippedSelf: number
}

/** 前端提交的生成参数（只有配置，没有任何图片内容）。 */
export interface WallInput {
  /** 归属域名，决定仓库目录。 */
  domain: string
  /** 画布 aria-label / <title>，画面上不显示。 */
  title: string
  /** 左下角展示的链接，留空则不显示。 */
  github: string
  width: number
  maxSponsors: number
}

export interface WallResult {
  /** 是否已提交到 GitHub；false 时只有 svg，供前端预览与下载。 */
  uploaded: boolean
  domain: string
  folder: string
  svgPath: string
  /** 渲染结果本身（含内联头像），前端据此展示与导出高清图。 */
  svg: string
  sponsors: number
  stats: WallStats
  updatedAt: string
  /** 上传后的三种地址；未上传（或未配置仓库）时为 null。 */
  urls: { svg: string; raw: string; page: string } | null
  /** 上传成功后的 commit SHA；未上传时为 null。 */
  commit: string | null
}
