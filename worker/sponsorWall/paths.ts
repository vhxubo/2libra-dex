/**
 * 赞助墙在仓库里的落点：sponsors/<用户名>/<域名>/wall.svg。
 *
 * 路径完全由「用户名 + 域名」决定，同样的组合重复生成只会覆盖同一个文件，
 * 因此嵌进 README / 博客的链接永远不变，更新图片不需要改引用。
 */
import type { SponsorWallConfig } from './config'

/** 路径段最大长度，避免超长域名把整条路径撑爆。 */
const MAX_SLUG_LENGTH = 64
/** 允许保留的字符：字母（含中文）、数字、点、下划线、连字符。 */
const UNSAFE_CHARS = /[^\p{L}\p{N}._-]+/gu

/** 归一化成可安全放进仓库路径与 URL 的片段；空结果用 fallback 兜底。 */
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

/**
 * 域名归一化：接受 `blog.example.com`、`https://blog.example.com/path` 等写法，
 * 去掉协议、路径、端口与 `www.` 前缀，保证同一站点永远落到同一个目录。
 */
export function normalizeDomain(raw: string): string | null {
  let value = raw.trim().toLowerCase()
  if (value === '') return null
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  value = value.split(/[/?#]/)[0] ?? ''
  value = value.replace(/:\d+$/, '')
  value = value.replace(/^www\./, '')
  const slug = slugify(value, '')
  return slug === '' ? null : slug
}

/** 站点归属目录：sponsors/<username>/<domain>。 */
export function wallFolder(username: string, domain: string): string {
  return `sponsors/${slugify(username, 'anonymous')}/${slugify(domain, 'default')}`
}

export interface WallPaths {
  folder: string
  svg: string
  meta: string
}

export function wallPaths(username: string, domain: string): WallPaths {
  const folder = wallFolder(username, domain)
  return { folder, svg: `${folder}/wall.svg`, meta: `${folder}/meta.json` }
}

export interface WallUrls {
  /** jsDelivr CDN 地址（README 里用这个）。 */
  svg: string
  /** GitHub raw 地址（缓存短，适合生成后立刻预览）。 */
  raw: string
  /** GitHub 网页地址。 */
  page: string
}

export function wallUrls(config: SponsorWallConfig, svgPath: string): WallUrls {
  return {
    svg: `${config.cdnBase}/${svgPath}`,
    raw: `https://raw.githubusercontent.com/${config.repo}/${config.branch}/${svgPath}`,
    page: `https://github.com/${config.repo}/blob/${config.branch}/${svgPath}`,
  }
}
