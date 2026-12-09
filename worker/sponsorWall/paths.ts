/**
 * 赞助墙的对外地址规则。
 *
 * 一张墙只跟「2libra 用户名」绑定，不再有域名维度：同一个人重复生成永远落在
 * 同一个稳定地址上，嵌进 README 的链接不需要改。真正的图片存在图床，
 * 稳定地址按用户名查 KV 里的最新映射，因此拿到的总是最近一次上传的那张。
 */
import { SITE_URL, WALL_IMAGE_PATH } from './config'

/** 路径段最大长度，避免超长用户名把 URL 撑爆。 */
const MAX_SLUG_LENGTH = 64
/** 允许保留的字符：字母（含中文）、数字、点、下划线、连字符。 */
const UNSAFE_CHARS = /[^\p{L}\p{N}._-]+/gu

/** 归一化成可安全放进 URL 路径的片段；空结果用 fallback 兜底。 */
export function slugify(value: string, fallback: string): string {
  const slug = value
    .normalize('NFKC')
    .toLowerCase()
    .replace(UNSAFE_CHARS, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  const trimmed = [...slug].slice(0, MAX_SLUG_LENGTH).join('').replace(/[-.]+$/, '')
  return trimmed === '' ? fallback : trimmed
}

/** 用户名 → URL 片段；大小写不同也落到同一个地址。 */
export function userSlug(username: string): string {
  return slugify(username, 'anonymous')
}

/** KV 里「该用户名最新一张图」的键前缀；「大家的墙」按它列出所有人。 */
export const LATEST_KEY_PREFIX = 'wall:latest:v1:'

/** KV 里「该用户名最新一张图」的键。 */
export function latestKey(username: string): string {
  return `${LATEST_KEY_PREFIX}${userSlug(username)}`
}

/** 反向取出键里的用户名片段；不是本功能的键返回 null。 */
export function usernameFromLatestKey(key: string): string | null {
  if (!key.startsWith(LATEST_KEY_PREFIX)) return null
  const slug = key.slice(LATEST_KEY_PREFIX.length)
  return slug === '' ? null : slug
}

/** 稳定地址的路径部分：/sponsor-wall/image/<username>.svg。 */
export function stableImagePath(username: string): string {
  return `${WALL_IMAGE_PATH}/${encodeURIComponent(userSlug(username))}.svg`
}

/** 稳定地址（自己的域名）：README / 博客里贴这个。 */
export function stableImageUrl(username: string): string {
  return `${SITE_URL}${stableImagePath(username)}`
}

/**
 * 从 `/sponsor-wall/image/<name>.svg` 里取出用户名片段。
 * 只接受 `.svg` 后缀与单段路径，非法输入返回 null。
 */
export function parseStableImagePath(pathname: string): string | null {
  if (!pathname.startsWith(`${WALL_IMAGE_PATH}/`)) return null
  const rest = pathname.slice(WALL_IMAGE_PATH.length + 1)
  if (rest === '' || rest.includes('/')) return null
  if (!rest.endsWith('.svg')) return null
  const raw = rest.slice(0, -4)
  if (raw === '') return null
  try {
    const decoded = decodeURIComponent(raw)
    return decoded === '' ? null : decoded
  } catch {
    return null
  }
}
