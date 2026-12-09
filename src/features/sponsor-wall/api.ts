/** 赞助墙接口调用：生成只读上游，图片由服务端渲染；上传由 Worker 转存图床。 */
import type {
  GalleryData,
  PublishPayload,
  SavedWall,
  SponsorWallFeatureConfig,
  WallPreview,
  WallPublish,
} from './types'

export class WallApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** 服务端给的原始异常摘要（只在 500 时出现）。 */
    readonly detail?: string,
  ) {
    super(message)
  }
}

interface ErrorBody {
  message?: unknown
  code?: unknown
  detail?: unknown
}

async function readError(response: Response): Promise<WallApiError> {
  const body = (await response.json().catch(() => null)) as ErrorBody | null
  const message =
    typeof body?.message === 'string' ? body.message : `请求失败（HTTP ${response.status}）`
  const code = typeof body?.code === 'string' ? body.code : undefined
  const detail = typeof body?.detail === 'string' ? body.detail : undefined
  return new WallApiError(message, response.status, code, detail)
}

/** 功能是否可用（登录 / 图床是否配置），顺带拿到固定尺寸用于展示。 */
export async function fetchFeatureConfig(): Promise<SponsorWallFeatureConfig> {
  const response = await fetch('/api/sponsor-wall/config')
  if (!response.ok) throw await readError(response)
  return (await response.json()) as SponsorWallFeatureConfig
}

/** 已发布的那张墙：有就直接展示，不必每次进来都重新生成。 */
export async function fetchMyWall(): Promise<SavedWall | null> {
  const response = await fetch('/api/sponsor-wall/mine', { cache: 'no-store' })
  if (!response.ok) throw await readError(response)
  const body = (await response.json()) as { wall?: SavedWall | null }
  return body.wall !== undefined && typeof body.wall?.url === 'string' ? body.wall : null
}

/** 生成：扫流水 + 内联头像 + 渲染，人多时会慢几十秒。 */
export async function generateWall(): Promise<WallPreview> {
  const response = await fetch('/api/sponsor-wall/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!response.ok) throw await readError(response)
  return (await response.json()) as WallPreview
}

/** 大家的墙：已上传的人数与列表，公开可读，不依赖登录。 */
export async function fetchGallery(): Promise<GalleryData> {
  const response = await fetch('/api/sponsor-wall/gallery')
  if (!response.ok) throw await readError(response)
  return (await response.json()) as GalleryData
}

/** 上传：把浏览器栅格化好的 PNG 交给 Worker，由它提交图床并记录映射。 */
export async function publishWall(payload: PublishPayload): Promise<WallPublish> {
  const response = await fetch('/api/sponsor-wall/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw await readError(response)
  return (await response.json()) as WallPublish
}
