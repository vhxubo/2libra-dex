/**
 * 头像内联。
 *
 * 为什么必须内联：SVG 通过 `<img src="...svg">` 嵌进 README 后，浏览器不再加载任何外部资源，
 * `href` 指向 R2 的图片会直接空白。
 *
 * 为什么不需要 sharp：2libra 的头像都在 r2.2libra.com 上，该域名开了 Cloudflare 图片缩放，
 * 直接请求 `/cdn-cgi/image/...` 就能拿到展示尺寸的 webp（约 5 KB），比原图小一个数量级。
 * 非 2libra 的头像（理论上不会有）退回原图，超过体积上限就画占位图，避免 SVG 无限膨胀。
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
  const options = `width=${px},height=${px},fit=cover,format=webp,quality=80`
  return `https://${AVATAR_HOST}/cdn-cgi/image/${options}${parsed.pathname}${parsed.search}`
}

async function cacheKey(px: number, url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `avatar:v1:${px}:${hex}`
}

function guessMime(url: string, contentType: string | null): string {
  if (contentType !== null && contentType.toLowerCase().startsWith('image/')) {
    return contentType.split(';')[0] ?? 'image/jpeg'
  }
  const path = url.split('?')[0]?.toLowerCase() ?? ''
  if (path.endsWith('.webp')) return 'image/webp'
  if (path.endsWith('.png')) return 'image/png'
  if (path.endsWith('.gif')) return 'image/gif'
  if (path.endsWith('.svg')) return 'image/svg+xml'
  return 'image/jpeg'
}

async function download(url: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        // 让 Cloudflare 图片缩放按 webp 出图，比默认 jpeg 再小一档
        Accept: 'image/webp,image/*;q=0.8,*/*;q=0.5',
        'User-Agent': '2libra-dex-sponsor-wall/1.0',
      },
    })
    if (!response.ok) return null
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) return null
    return {
      bytes: new Uint8Array(buffer),
      mime: guessMime(url, response.headers.get('content-type')),
    }
  } catch {
    return null
  }
}

/** 单张头像 → data URI；失败返回 null，由渲染层画首字母占位图。 */
async function loadAvatar(
  url: string,
  size: number,
  cache: SponsorWallKV | undefined,
): Promise<string | null> {
  const px = Math.max(48, Math.round(size * SCALE))
  const key = cache === undefined ? null : await cacheKey(px, url)
  if (cache !== undefined && key !== null) {
    const cached = await cache.get(key)
    if (cached !== null && cached !== '') return cached
  }

  const resized = resizedAvatarUrl(url, size)
  let asset = await download(resized)
  // 缩放服务不可用时退回原图：体积超限会在 download 里被丢弃，最终落成占位图
  if (asset === null && resized !== url) asset = await download(url)
  if (asset === null) return null

  const href = `data:${asset.mime};base64,${encodeBase64(asset.bytes)}`
  if (cache !== undefined && key !== null) {
    await cache.put(key, href, { expirationTtl: CACHE_TTL_SECONDS }).catch(() => undefined)
  }
  return href
}

export interface AvatarEntry {
  url: string
  /** 展示尺寸（头像直径），用于决定内联分辨率。 */
  size: number
}

/**
 * 限并发批量内联头像，返回 `${size}|${url}` → data URI 的 Map。
 * 同一个 URL 在不同档位尺寸不同，所以键里带上尺寸，各取各的。
 */
export async function loadAvatars(
  entries: AvatarEntry[],
  cache?: SponsorWallKV,
): Promise<Map<string, string | null>> {
  const unique = new Map<string, AvatarEntry>()
  for (const entry of entries) unique.set(`${entry.size}|${entry.url}`, entry)
  const queue = [...unique.values()]
  const results = new Map<string, string | null>()

  const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (;;) {
      const entry = queue.shift()
      if (entry === undefined) return
      results.set(
        `${entry.size}|${entry.url}`,
        await loadAvatar(entry.url, entry.size, cache),
      )
    }
  })
  await Promise.all(workers)

  return results
}
