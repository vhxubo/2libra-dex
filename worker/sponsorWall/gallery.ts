/**
 * 「大家的墙」：列出 KV 里所有已上传的赞助墙，供站点展示使用人数。
 *
 * 口径只算「上传成固定链接」的墙——KV 里只有 publish 成功才会写记录，
 * 生成但未上传的不会计入。这些墙本来就是用户主动公开、嵌进 README 的，
 * 所以聚合展示不算额外暴露。
 */
import type { SponsorWallKV } from './config'
import { parseLatest } from './latest'
import { LATEST_KEY_PREFIX, stableImageUrl, usernameFromLatestKey } from './paths'

/** 一次 list 的页大小；KV 上限 1000，这里留小一点。 */
const LIST_PAGE_SIZE = 100
/** 最多扫多少条，防止 KV 意外膨胀时把 Worker 拖死。 */
const MAX_SCAN = 1000

/** 页面展示用的一条墙；不放 deleteUrl 等敏感字段。 */
export interface GalleryWall {
  username: string
  /** 图床缩略图（可能没有），没有就用 stableUrl 兜底。 */
  thumb: string | null
  /** 稳定地址，永远指向这个人最新一张。 */
  stableUrl: string
  sponsors: number
  updatedAt: string
}

export interface GalleryData {
  /** 已上传过赞助墙的人数（去重后的墙数）。 */
  count: number
  walls: GalleryWall[]
}

/**
 * 按更新时间从新到旧列出所有墙。KV 的 list 是最终一致的，
 * 刚上传的墙可能要几十秒后才出现，这是可以接受的。
 */
export async function listGallery(kv: SponsorWallKV | undefined): Promise<GalleryData> {
  // 老 mock 或没绑 KV 时没有 list，直接给空列表，不影响主流程
  if (kv === undefined || kv.list === undefined) return { count: 0, walls: [] }

  const walls: GalleryWall[] = []
  let cursor: string | undefined
  let scanned = 0

  do {
    let page: Awaited<ReturnType<NonNullable<SponsorWallKV['list']>>> | null
    try {
      page = await kv.list({ prefix: LATEST_KEY_PREFIX, limit: LIST_PAGE_SIZE, cursor })
    } catch {
      break
    }
    if (page === null) break

    for (const key of page.keys) {
      if (scanned >= MAX_SCAN) break
      scanned += 1
      const username = usernameFromLatestKey(key.name)
      if (username === null) continue
      const latest = parseLatest(await kv.get(key.name).catch(() => null))
      if (latest === null) continue
      walls.push({
        username,
        thumb: latest.thumb,
        stableUrl: stableImageUrl(username),
        sponsors: latest.sponsors,
        updatedAt: latest.updatedAt,
      })
    }

    cursor = scanned >= MAX_SCAN || page.list_complete ? undefined : page.cursor
  } while (cursor !== undefined)

  walls.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return { count: walls.length, walls }
}
