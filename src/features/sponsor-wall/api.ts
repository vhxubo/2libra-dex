/** 赞助墙接口调用：只提交配置，图片由服务端渲染并上传。 */
import type {
  GenerateWallPayload,
  SponsorWallFeatureConfig,
  WallResult,
  WallSummary,
} from './types'

export class WallApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message)
  }
}

interface ErrorBody {
  message?: unknown
  code?: unknown
}

async function readError(response: Response): Promise<WallApiError> {
  const body = (await response.json().catch(() => null)) as ErrorBody | null
  const message = typeof body?.message === 'string' ? body.message : `请求失败（HTTP ${response.status}）`
  const code = typeof body?.code === 'string' ? body.code : undefined
  return new WallApiError(message, response.status, code)
}

/** 功能是否可用（仓库是否配置）；未配置时 enabled=false，页面给出提示。 */
export async function fetchFeatureConfig(): Promise<SponsorWallFeatureConfig> {
  const response = await fetch('/api/sponsor-wall/config')
  if (!response.ok) throw await readError(response)
  return (await response.json()) as SponsorWallFeatureConfig
}

/** 触发生成并上传，返回 CDN 地址。耗时较长（扫流水 + 内联头像 + 提交）。 */
export async function generateWall(payload: GenerateWallPayload): Promise<WallResult> {
  const response = await fetch('/api/sponsor-wall/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw await readError(response)
  return (await response.json()) as WallResult
}

/** 当前用户已经生成过的墙（按仓库目录列举）。 */
export async function fetchWalls(): Promise<WallSummary[]> {
  const response = await fetch('/api/sponsor-wall/walls')
  if (!response.ok) throw await readError(response)
  const body = (await response.json()) as { walls?: WallSummary[] }
  return Array.isArray(body.walls) ? body.walls : []
}
