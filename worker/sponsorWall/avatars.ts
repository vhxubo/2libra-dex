/**
 * 头像内联。
 *
 * 为什么必须内联：SVG 通过 `<img src="...svg">` 嵌进 README 后，浏览器不再加载任何外部资源，
 * `href` 指向 R2 的图片会直接空白。
 *
 * 为什么不需要 sharp：2libra 的头像都在 r2.2libra.com 上，该域名开了 Cloudflare 图片缩放，
 * 直接请求 `/cdn-cgi/image/...` 就能拿到展示尺寸的 webp（约 2–5 KB），比原图小一个数量级。
 * 非 2libra 的头像（理论上不会有）退回原图，超过体积上限就画占位图，避免 SVG 无限膨胀。
 *
 * 两个必须注意的参数：
 * - `anim=false`：2libra 允许动图头像（.gif）。不加这个参数，缩放结果仍是动图 webp，
 *   单张能有 200 KB–350 KB（个别 10 MB 直接回退成 gif），全被体积上限丢掉，表现就是「有些人只有默认头像」。
 * - `format=webp` + `Accept: image/webp`：静态帧也只有 webp 这一档最稳。
 */
import { encodeBase64 } from './base64'
import type { SponsorWallKV } from './config'

/** 内联尺寸取展示尺寸的 1.5 倍，兼顾高分屏。 */
const SCALE = 1.5
/** 单张头像原始字节上限：超了就不内联，宁可占位也不让 SVG 变成几 MB。 */
const MAX_BYTES = 120 * 1024
const TIMEOUT_MS = 12_000
/** KV 缓存有效期：头像地址带 `?t=`，换头像就换 URL，缓存键自然失效。 */
const CACHE_TTL_SECONDS = 60 * 60 * 24 * 7
const CONCURRENCY = 6
/** 失败原因里不带完整 URL，避免日志被长链接刷屏。 */
const LOG_URL_MAX = 120

/** 2libra 头像域名与目录；只有这里的地址能走图片缩放。 */
const AVATAR_HOST = 'r2.2libra.com'
const AVATAR_PATH_PREFIX = '/avatars/'

/**
 * 拼出缩放后的头像地址。
 * 2libra 的头像 URL 形如 `https://r2.2libra.com/avatars/ab/cd/<id>.jpg?t=...`，
 * 图片缩放是同 zone 的 `/cdn-cgi/image/<options>/<path>`，查询串会原样透传。
 */
export function resizedAvatarUrl(url: string, size: number): string {
  const px = Math.max(48, Math.round(size * SCALE))
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (parsed.hostname !== AVATAR_HOST || !parsed.pathname.startsWith(AVATAR_PATH_PREFIX)) {
    return url
  }
  // anim=false：动图头像只取第一帧，否则缩放后仍是动图、体积超标被丢弃
  const options = `width=${px},height=${px},fit=cover,format=webp,quality=80,anim=false`
  return `https://${AVATAR_HOST}/cdn-cgi/image/${options}${parsed.pathname}${parsed.search}`
}

async function cacheKey(px: number, url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `avatar:v1:${px}:${hex}`
}

/**
 * 按文件头判断真实图片类型。
 * 不信任 `Content-Type`：缩放服务个别情况下会把请求原样透传（动图 gif、超限格式），
 * 把非图片字节包成 `data:image/jpeg` 塞进 SVG，结果是画布上什么都不显示。
 * 只接受位图；SVG 嵌套在 `<image>` 里 Chrome/Safari 渲染不出来，一律走占位图。
 */
function sniffImageMime(bytes: Uint8Array): string | null {
  const at = (index: number): number => bytes[index] ?? -1
  if (bytes.length >= 12 && at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46) {
    // RIFF....WEBP
    if (at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp'
    return null
  }
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png'
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg'
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 'image/gif'
  return null
}

async function downloadOnce(
  url: string,
): Promise<{ bytes: Uint8Array; mime: string } | { reason: string }> {
  let response: Response
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        // 让 Cloudflare 图片缩放按 webp 出图，比默认 jpeg 再小一档
        Accept: 'image/webp,image/*;q=0.8,*/*;q=0.5',
        'User-Agent': '2libra-dex-sponsor-wall/1.0',
      },
    })
  } catch (error) {
    return { reason: error instanceof Error ? `fetch:${error.name}` : 'fetch:unknown' }
  }
  if (!response.ok) return { reason: `http:${response.status}` }
  const buffer = await response.arrayBuffer().catch(() => null)
  if (buffer === null || buffer.byteLength === 0) return { reason: 'empty' }
  if (buffer.byteLength > MAX_BYTES) return { reason: `too-large:${buffer.byteLength}` }
  const bytes = new Uint8Array(buffer)
  const mime = sniffImageMime(bytes)
  if (mime === null) {
    const type = response.headers.get('content-type') ?? 'none'
    return { reason: `not-image:${type}` }
  }
  return { bytes, mime }
}

/** 单次超时/5xx 很常见，重试一次即可；4xx 没有重试价值。 */
async function download(url: string): Promise<{ bytes: Uint8Array; mime: string } | { reason: string }> {
  const first = await downloadOnce(url)
  if (!('reason' in first)) return first
  if (first.reason.startsWith('http:4')) return first
  return downloadOnce(url)
}

/** 单张头像 → data URI；失败返回原因，由渲染层画 jdenticon 默认头像。 */
async function loadAvatar(
  url: string,
  size: number,
  cache: SponsorWallKV | undefined,
): Promise<{ href: string | null; reason?: string }> {
  const px = Math.max(48, Math.round(size * SCALE))
  const key = cache === undefined ? null : await cacheKey(px, url)
  if (cache !== undefined && key !== null) {
    const cached = await cache.get(key)
    if (cached !== null && cached !== '') return { href: cached }
  }

  const resized = resizedAvatarUrl(url, size)
  let asset = await download(resized)
  // 缩放服务不可用时退回原图：体积超限会在 download 里被丢弃，最终落成占位图
  if ('reason' in asset && resized !== url) {
    const raw = await download(url)
    if (!('reason' in raw)) asset = raw
  }
  if ('reason' in asset) return { href: null, reason: asset.reason }

  const href = `data:${asset.mime};base64,${encodeBase64(asset.bytes)}`
  if (cache !== undefined && key !== null) {
    await cache.put(key, href, { expirationTtl: CACHE_TTL_SECONDS }).catch(() => undefined)
  }
  return { href }
}

export interface AvatarEntry {
  url: string
  /** 展示尺寸（头像直径），用于决定内联分辨率。 */
  size: number
}

export interface AvatarBatch {
  /** `${size}|${url}` → data URI，失败为 null。 */
  hrefs: Map<string, string | null>
  loaded: number
  failed: number
  /** 失败原因 → 次数，给页面与日志一个可读的口径。 */
  reasons: Record<string, number>
}

/**
 * 限并发批量内联头像。
 * 同一个 URL 在不同档位尺寸不同，所以键里带上尺寸，各取各的。
 */
export async function loadAvatars(
  entries: AvatarEntry[],
  cache?: SponsorWallKV,
): Promise<AvatarBatch> {
  const unique = new Map<string, AvatarEntry>()
  for (const entry of entries) unique.set(`${entry.size}|${entry.url}`, entry)
  const queue = [...unique.values()]
  const hrefs = new Map<string, string | null>()
  const reasons: Record<string, number> = {}
  let loaded = 0
  let failed = 0

  const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (;;) {
      const entry = queue.shift()
      if (entry === undefined) return
      const result = await loadAvatar(entry.url, entry.size, cache)
      hrefs.set(`${entry.size}|${entry.url}`, result.href)
      if (result.href === null) {
        failed += 1
        const reason = result.reason ?? 'unknown'
        reasons[reason] = (reasons[reason] ?? 0) + 1
        console.warn(
          '[sponsor-wall] avatar failed',
          reason,
          entry.url.length > LOG_URL_MAX ? `${entry.url.slice(0, LOG_URL_MAX)}…` : entry.url,
        )
      } else {
        loaded += 1
      }
    }
  })
  await Promise.all(workers)

  return { hrefs, loaded, failed, reasons }
}
