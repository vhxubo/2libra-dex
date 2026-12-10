/**
 * 图床上传（EasyImages 2.0）。
 *
 * 接口形态：`POST api/index.php`，multipart 带 `image` 文件与 `token`；
 * 成功返回 `{ result: "success", url, thumb, del }`，失败返回 `result: "failed"` + `message`。
 * 密钥只存在于 Worker 环境，浏览器拿不到，也不能直接调用图床。
 *
 * 只收 PNG：图床对 SVG 通常按「非法类型」拒绝，且 SVG 里的脚本在第三方域名上不安全。
 */
import { IMAGE_API } from './config'

const TIMEOUT_MS = 30_000
/** 图床自身的单文件上限一般 5–10 MB，这里先卡住，避免白传一趟。 */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024

/** 图床前面挂了 CDN，Worker 到边缘偶发超时（最常见 522）；这种错误重试通常就好。 */
const MAX_ATTEMPTS = 3
const RETRY_DELAYS_MS = [200, 600] as const
const RETRYABLE_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524])

/** 图床调用失败；status 为 0 表示网络层失败。 */
export class ImageHostError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export interface ImageUpload {
  /** 可直接嵌入的图片地址。 */
  url: string
  thumb: string | null
  deleteUrl: string | null
}

interface ApiResponse {
  result?: unknown
  code?: unknown
  url?: unknown
  thumb?: unknown
  del?: unknown
  message?: unknown
}

function failMessage(payload: ApiResponse | null, status: number): string {
  const message = typeof payload?.message === 'string' ? payload.message.trim() : ''
  if (message !== '' && message !== 'success') return `图床上传失败：${message}`
  if (status === 204) return '图床没有收到文件，请重试'
  if (status === 205) return '图床拒绝了这次上传（类型或来源受限）'
  if (status === 400) return '图床无法处理这张图片，请重试'
  return `图床上传失败（HTTP ${status}）`
}

/**
 * 上传一张 PNG。文件名只影响图床上的原始名，公开地址由图床自己生成。
 */
export async function uploadPng(
  token: string,
  bytes: Uint8Array,
  filename: string,
): Promise<ImageUpload> {
  if (bytes.byteLength === 0) throw new ImageHostError('图片内容为空')
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new ImageHostError('图片超过 8 MB，无法上传', 413)
  }

  let lastError: ImageHostError | null = null

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const form = new FormData()
    form.append('image', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), filename)
    form.append('token', token)

    let response: Response
    try {
      response = await fetch(IMAGE_API, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      lastError = new ImageHostError('无法连接图床，请稍后重试')
      if (attempt < MAX_ATTEMPTS - 1) {
        console.warn(
          `[sponsor-wall] image host network error, retry ${attempt + 1}/${MAX_ATTEMPTS - 1}`,
        )
        await sleep(RETRY_DELAYS_MS[attempt])
        continue
      }
      throw lastError
    }

    const text = await response.text().catch(() => '')
    let payload: ApiResponse | null
    try {
      payload = text === '' ? null : (JSON.parse(text) as ApiResponse)
    } catch {
      // 522 这类 CDN 回源超时通常只持续几秒，重试比直接报「内容无法解析」有用得多。
      if (RETRYABLE_STATUSES.has(response.status)) {
        lastError = new ImageHostError(
          `图床暂时不可用（HTTP ${response.status}），请重试`,
          response.status,
        )
        if (attempt < MAX_ATTEMPTS - 1) {
          console.warn(
            `[sponsor-wall] image host HTTP ${response.status}, retry ${attempt + 1}/${MAX_ATTEMPTS - 1}`,
          )
          await sleep(RETRY_DELAYS_MS[attempt])
          continue
        }
        throw lastError
      }
      throw new ImageHostError(`图床返回了无法解析的内容（HTTP ${response.status}）`, response.status)
    }

    const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
    if (payload?.result !== 'success' || url === '' || !/^https?:\/\//.test(url)) {
      throw new ImageHostError(failMessage(payload, response.status), response.status)
    }

    return {
      url,
      thumb: typeof payload.thumb === 'string' && payload.thumb !== '' ? payload.thumb : null,
      deleteUrl: typeof payload.del === 'string' && payload.del !== '' ? payload.del : null,
    }
  }

  throw lastError ?? new ImageHostError('无法连接图床，请稍后重试')
}
