/** 赞助墙接口调用：生成只读上游，图片由服务端渲染；上传由 Worker 转存 2libra 图床。 */
import type {
  GalleryData,
  PublishPayload,
  SavedWall,
  SponsorWallFeatureConfig,
  WallPreview,
  WallPublish,
  WallStage,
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

/** 功能是否可用（登录是否配置），顺带拿到固定尺寸用于展示。 */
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

/**
 * 流式生成：与 /generate 共用校验与冷却，但边做边推三段进度。
 * 进度事件只更状态；done 事件带完整结果（形状与一次性接口一致）。
 * 流中途失败时服务端发 error 事件，这里还原成 WallApiError，页面原有错误分支照常工作。
 */
export async function generateWallStream(
  onProgress: (stage: WallStage) => void,
): Promise<WallPreview> {
  const response = await fetch('/api/sponsor-wall/generate/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    cache: 'no-store',
  })
  if (!response.ok) throw await readError(response)
  if (response.body === null) throw new Error('流式响应不可用')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: WallPreview | null = null

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      // 一个 SSE 事件可能被切在两块之间，攒到空行再解析
      buffer += decoder.decode(value, { stream: true })
      let split = buffer.indexOf('\n\n')
      while (split !== -1) {
        const raw = buffer.slice(0, split)
        buffer = buffer.slice(split + 2)
        const event = parseSseEvent(raw)
        if (event !== null) {
          if (event.event === 'progress') {
            const stage = (event.data as { stage?: unknown })?.stage
            if (stage === 'scan' || stage === 'avatars' || stage === 'render') {
              onProgress(stage)
            }
          } else if (event.event === 'done') {
            result = event.data as WallPreview
          } else if (event.event === 'error') {
            throw parseStreamError(event.data)
          }
        }
        split = buffer.indexOf('\n\n')
      }
    }
  } finally {
    reader.releaseLock()
  }

  if (result === null) throw new Error('生成中断，没有收到结果')
  return result
}

/** 解析单个 SSE 事件块：event 名 + JSON data；事件可以是多行的。 */
function parseSseEvent(raw: string): { event: string; data: unknown } | null {
  let event = ''
  const dataLines: string[] = []
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
  }
  if (event === '' || dataLines.length === 0) return null
  try {
    return { event, data: JSON.parse(dataLines.join('\n')) }
  } catch {
    return null
  }
}

function parseStreamError(data: unknown): WallApiError {
  const body = (data ?? {}) as { message?: unknown; code?: unknown; detail?: unknown; status?: unknown }
  const message = typeof body.message === 'string' ? body.message : '生成失败'
  const code = typeof body.code === 'string' ? body.code : undefined
  const detail = typeof body.detail === 'string' ? body.detail : undefined
  const status = typeof body.status === 'number' ? body.status : 500
  return new WallApiError(message, status, code, detail)
}

/** 大家的墙：已上传的人数与列表，公开可读，不依赖登录。 */
export async function fetchGallery(): Promise<GalleryData> {
  const response = await fetch('/api/sponsor-wall/gallery')
  if (!response.ok) throw await readError(response)
  return (await response.json()) as GalleryData
}

/** 上传最多等 3 分钟：两张 PNG 各走一次图床，比一直转圈更容易定位问题。 */
const PUBLISH_TIMEOUT_MS = 180_000

/** 把异常压成一行可读文本，随错误一起显示，省得再开控制台翻。 */
export function describeCause(cause: unknown): string {
  if (cause instanceof Error) {
    const text = `${cause.name}: ${cause.message}`
    return text.length > 200 ? `${text.slice(0, 200)}…` : text
  }
  return String(cause).slice(0, 200)
}

/** 上传：把浏览器栅格化好的 PNG 交给 Worker，由它提交 2libra 图床并记录映射。 */
export async function publishWall(payload: PublishPayload): Promise<WallPublish> {
  // 老浏览器没有 AbortSignal.timeout，拿不到就退化成不限时（原来就是这个行为）
  const signal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(PUBLISH_TIMEOUT_MS)
      : undefined
  let response: Response
  try {
    response = await fetch('/api/sponsor-wall/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
  } catch (cause) {
    // 连接被代理掐断 / 超时 / 离线时 fetch 只抛 TypeError，不补一句原因就只剩笼统文案
    throw new WallApiError(
      '上传没有完成：连接中断或超时，请重试',
      0,
      'network',
      describeCause(cause),
    )
  }
  if (!response.ok) throw await readError(response)
  const body = (await response.json().catch(() => null)) as WallPublish | null
  if (body === null || typeof body.url !== 'string') {
    throw new WallApiError(
      '上传结果无法解析，请刷新页面确认是否已经生效',
      response.status,
      'bad-response',
    )
  }
  return body
}
