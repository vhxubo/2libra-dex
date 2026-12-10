/**
 * 图床上传：2libra 官方图床 `POST /api/v1/upload/image`。
 *
 * 接口形态：`multipart/form-data`，文件字段名 `file`，用当前登录用户的
 * access_token（scope `upload`）鉴权；成功返回 `{ c: 0, d: { image_key, image_url } }`。
 * 图片由 2libra 重编码并去掉 EXIF，`image_key` 是不透明随机串，只用原样回传，不解析。
 *
 * 配额：每人每天 20 张免费上传，不扣金币。注意 `image_upload` 这条金币流水
 * 只由站内网页上传产生，公开 API（也就是这里）上传不会产生它，所以这条链路
 * 不涉及任何记账，也不需要 `write:economy`。
 *
 * 不做自动重试：配额按张计数，超时重试很可能白吃一张当天的额度；
 * 上游本身就是 2libra 同域接口，偶发抖动交给用户点一次更可控。
 */
const UPLOAD_API = 'https://2libra.com/api/v1/upload/image'

const TIMEOUT_MS = 30_000
/** 2libra 图床单张上限 10 MB；先卡住，避免白跑一趟再被 400 拒掉。 */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

/** 图床调用失败；status 为 0 表示网络层失败。 */
export class ImageHostError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    /** 上游机器可读错误码（如 insufficient_scope），用于前端决定是否引导重新授权。 */
    readonly code?: string,
  ) {
    super(message)
  }
}

export interface ImageUpload {
  /** 图床内部标识；只在原样回传时有意义。 */
  key: string
  /** 可直接嵌入的图片地址。 */
  url: string
}

/** 2libra 统一响应包装：`c` 为 0 表示成功，`d` 是数据。 */
interface ApiEnvelope {
  c?: unknown
  m?: unknown
  d?: unknown
  code?: unknown
  required_scope?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 上游错误 → 一句用户能照着处理的话。 */
function failMessage(payload: ApiEnvelope | null, status: number): string {
  const message = textField(payload?.m)
  if (status === 401) return '2libra 登录态已过期，请重新登录'
  if (status === 403) {
    if (payload?.code === 'insufficient_scope') {
      return '2libra 授权缺少上传图片的权限，请重新授权'
    }
    return message === '' ? '没有上传图片的权限' : message
  }
  if (status === 429) return '今天的上传配额用完了（每人每天 20 张），请明天再试'
  if (status === 400) {
    return message === '' ? '2libra 无法处理这张图片，请重试' : `2libra 无法处理这张图片：${message}`
  }
  if (status >= 500) return `2libra 图床暂时不可用（HTTP ${status}），请稍后重试`
  return message === '' ? `图床上传失败（HTTP ${status}）` : message
}

/**
 * 上传一张 PNG。文件名只作为 multipart 里的原始名，公开地址由 2libra 生成。
 */
export async function uploadPng(
  accessToken: string,
  bytes: Uint8Array,
  filename: string,
): Promise<ImageUpload> {
  if (bytes.byteLength === 0) throw new ImageHostError('图片内容为空')
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new ImageHostError('图片超过 10 MB，无法上传', 413)
  }

  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), filename)

  let response: Response
  try {
    response = await fetch(UPLOAD_API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new ImageHostError('无法连接 2libra 图床，请稍后重试')
  }

  const text = await response.text().catch(() => '')
  let payload: ApiEnvelope | null
  try {
    payload = text === '' ? null : (JSON.parse(text) as ApiEnvelope)
  } catch {
    throw new ImageHostError(`2libra 图床返回了无法解析的内容（HTTP ${response.status}）`, response.status)
  }

  const data = payload?.d
  const url = isRecord(data) ? textField(data.image_url) : ''
  if (response.ok && payload?.c === 0 && /^https?:\/\//.test(url)) {
    return {
      key: isRecord(data) ? textField(data.image_key) : '',
      url,
    }
  }

  const code = textField(payload?.code)
  throw new ImageHostError(failMessage(payload, response.status), response.status, code || undefined)
}
