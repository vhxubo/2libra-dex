/**
 * 赞助墙 SVG 渲染（迁移自 2libra-sponsor-wall 的 scripts/lib/svg.mjs，逻辑保持一致）。
 *
 * 设计约束（都是 README 嵌入场景逼出来的）：
 * - 宽度固定、高度按人数算，不依赖外部字体与图片，单文件即可用；
 * - 头像以 data: URI 内嵌 —— SVG 用 `<img src>` 嵌进 README 后浏览器不再加载任何外部资源；
 * - 用 prefers-color-scheme 做深浅色，GitHub 切主题时文字与描边自动跟随；
 * - 不用 currentColor：SVG 作为图片渲染时拿不到宿主页面的颜色。
 *
 * 版式只留人：画面不写标题、档位标签、统计与页脚说明，不画分割线，
 * 头像按档位分大小，昵称居中挂在头像下方；只有左下链接与右下更新时间两行小字。
 */
import type { WallSponsor } from './types'

const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', Roboto, 'Helvetica Neue', Arial, sans-serif"

const PAD = 32
const CARD_R = 24
const NAME_GAP = 22
const LABEL_H = 32
const SECTION_GAP = 38
const FOOTER_GAP = 30
const FOOTER_PAD = 22

interface Palette {
  card: string
  border: string
  name: string
  muted: string
  ring: string
  ph: string
  phText: string
}

const PALETTE: { light: Palette; dark: Palette } = {
  light: {
    card: '#ffffff',
    border: '#d8dee4',
    name: '#3d444d',
    muted: '#8c959f',
    ring: '#d0d7de',
    ph: '#eaeef2',
    phText: '#8c959f',
  },
  dark: {
    card: '#0d1117',
    border: '#30363d',
    name: '#c9d1d9',
    muted: '#6e7681',
    ring: '#30363d',
    ph: '#21262d',
    phText: '#6e7681',
  },
}

export interface WallTier {
  id: string
  minCoins: number
  avatar: number
}

export interface WallRenderConfig {
  width: number
  title: string
  github: string
  tiers: WallTier[]
}

/** 默认三档：≥1000 金币 96px、≥500 72px、其余 56px；档位之间只靠头像大小区分。 */
export const DEFAULT_TIERS: WallTier[] = [
  { id: 't1000', minCoins: 1000, avatar: 96 },
  { id: 't500', minCoins: 500, avatar: 72 },
  { id: 'rest', minCoins: 1, avatar: 56 },
]

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** 粗略字宽：CJK 按 1em、其余按 0.56em，够用来决定截断位置。 */
function textWidth(text: string, fontSize: number): number {
  let width = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code >= 0x2e80) width += fontSize
    else if (char === ' ') width += fontSize * 0.3
    else if (/[A-Z@#%&MW]/.test(char)) width += fontSize * 0.68
    else width += fontSize * 0.56
  }
  return width
}

function truncate(text: string, fontSize: number, maxWidth: number): string {
  if (textWidth(text, fontSize) <= maxWidth) return text
  const chars = [...text]
  while (chars.length > 1) {
    chars.pop()
    const candidate = `${chars.join('')}…`
    if (textWidth(candidate, fontSize) <= maxWidth) return candidate
  }
  return '…'
}

function profileUrl(username: string | null): string {
  return username === null
    ? 'https://2libra.com'
    : `https://2libra.com/user/${encodeURIComponent(username)}/about`
}

/** 按金额从高到低归组；不够最低档的一律进最后一档。 */
export function groupByTier(sponsors: WallSponsor[], tiers: WallTier[]): Array<WallSponsor & { tierId: string }> {
  const sorted = [...tiers].sort((a, b) => b.minCoins - a.minCoins)
  return sponsors.map((sponsor) => {
    const tier = sorted.find((item) => sponsor.coins >= item.minCoins) ?? sorted[sorted.length - 1]
    return { ...sponsor, tierId: tier.id }
  })
}

function tierMetrics(avatar: number): { gapX: number; gapY: number; nameSize: number } {
  return {
    gapX: avatar >= 90 ? 30 : avatar >= 70 ? 26 : 24,
    gapY: 30,
    nameSize: avatar >= 90 ? 14 : avatar >= 70 ? 13 : 12,
  }
}

interface Section {
  tier: WallTier
  items: Array<WallSponsor & { tierId: string }>
  avatar: number
  cols: number
  rows: number
  blockH: number
  gapX: number
  gapY: number
  nameSize: number
}

interface Layout {
  width: number
  innerW: number
  height: number
  sections: Section[]
}

function layout(config: WallRenderConfig, sponsors: Array<WallSponsor & { tierId: string }>): Layout {
  const width = config.width
  const innerW = width - PAD * 2
  const sections: Section[] = []

  for (const tier of config.tiers) {
    const items = sponsors.filter((sponsor) => sponsor.tierId === tier.id)
    if (items.length === 0) continue
    const avatar = tier.avatar
    const metrics = tierMetrics(avatar)
    const cols = Math.max(1, Math.floor((innerW + metrics.gapX) / (avatar + metrics.gapX)))
    const rows = Math.ceil(items.length / cols)
    const blockH = rows * (avatar + LABEL_H) + (rows - 1) * metrics.gapY
    sections.push({ tier, items, avatar, cols, rows, blockH, ...metrics })
  }

  const bodyH = sections.reduce((sum, section) => sum + section.blockH, 0)
  const contentH = PAD + bodyH + Math.max(0, sections.length - 1) * SECTION_GAP
  const height = contentH + FOOTER_GAP + FOOTER_PAD

  return { width, innerW, height, sections }
}

function colorRules(palette: Palette): string {
  return `
  .card { fill: ${palette.card}; stroke: ${palette.border}; }
  .name { fill: ${palette.name}; }
  .footer { fill: ${palette.muted}; }
  .empty { fill: ${palette.muted}; }
  .ring { stroke: ${palette.ring}; }
  .ph { fill: ${palette.ph}; }
  .ph-t { fill: ${palette.phText}; }`
}

function buildCss(): string {
  const base = `  text { font-family: ${FONT}; }
  .name { font-weight: 500; }
  .footer { font-weight: 400; font-size: 11px; }
  .empty { font-weight: 400; font-size: 13px; }
  .ph-t { font-weight: 600; }
  .card { stroke-width: 1; }
  .ring { fill: none; stroke-width: 1; }`
  return `${base}${colorRules(PALETTE.light)}
  @media (prefers-color-scheme: dark) {${colorRules(PALETTE.dark)}
  }`
}

/** 左下链接、右下更新时间，各自贴角。 */
function renderFooter({
  width,
  height,
  config,
  updatedAt,
}: {
  width: number
  height: number
  config: WallRenderConfig
  updatedAt: string
}): string {
  const y = height - FOOTER_PAD
  const parts: string[] = []
  const github = config.github.trim()
  if (github !== '') {
    parts.push(
      `<a href="${escapeXml(github)}" target="_blank" rel="noopener"><text x="${PAD}" y="${y}" class="footer">${escapeXml(
        github,
      )}</text></a>`,
    )
  }
  if (updatedAt !== '') {
    parts.push(
      `<text x="${width - PAD}" y="${y}" class="footer" text-anchor="end">${escapeXml(
        `更新于 ${updatedAt}`,
      )}</text>`,
    )
  }
  return parts.join('\n')
}

function renderCard({
  sponsor,
  x,
  y,
  avatar,
  avatarHref,
  index,
  section,
}: {
  sponsor: WallSponsor
  x: number
  y: number
  avatar: number
  avatarHref: string | null
  index: number
  section: Section
}): string {
  const { nameSize, gapX } = section
  const r = avatar / 2
  const cx = x + r
  const cy = y + r
  const name = sponsor.username ?? sponsor.id ?? '匿名'
  const label = truncate(name, nameSize, avatar + gapX - 4)
  const href = profileUrl(sponsor.username)
  const clipId = `clip-${index}`
  const initialSize = Math.round(avatar * 0.36)

  const body =
    avatarHref === null
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" class="ph"/>
    <text x="${cx}" y="${cy + initialSize * 0.36}" class="ph-t" font-size="${initialSize}" text-anchor="middle">${escapeXml(
      [...name][0]?.toUpperCase() ?? '?',
    )}</text>`
      : `<clipPath id="${clipId}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>
    <image x="${x}" y="${y}" width="${avatar}" height="${avatar}" href="${avatarHref}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMid slice"/>`

  return `<a href="${escapeXml(href)}" target="_blank" rel="noopener">
    <title>${escapeXml(name)}</title>
    ${body}
    <circle cx="${cx}" cy="${cy}" r="${r - 0.5}" class="ring"/>
    <text x="${cx}" y="${y + avatar + NAME_GAP}" class="name" font-size="${nameSize}" text-anchor="middle">${escapeXml(
      label,
    )}</text>
  </a>`
}

function svgOpen({ width, height, title }: { width: number; height: number; title: string }): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(
    title,
  )}">
<title>${escapeXml(title)}</title>
<style>${buildCss()}</style>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="${CARD_R}" class="card"/>`
}

export interface RenderWallOptions {
  sponsors: WallSponsor[]
  config: WallRenderConfig
  updatedAt: string
  /** 返回 data: URI；null 时画首字母占位图。 */
  avatarHref: (sponsor: WallSponsor, size: number) => string | null
}

export function renderWallSvg({ sponsors, config, updatedAt, avatarHref }: RenderWallOptions): string {
  const title = config.title
  const grouped = groupByTier(sponsors, config.tiers)
  const measured = layout(config, grouped)

  if (measured.sections.length === 0) {
    // 空墙给个固定高度，别让提示语和页脚两行叠在一起
    const emptyH = 120
    return `${svgOpen({ width: measured.width, height: emptyH, title })}
<text x="${measured.width / 2}" y="62" class="empty" text-anchor="middle">还没有人打赏过</text>
${renderFooter({ width: measured.width, height: emptyH, config, updatedAt })}
</svg>`
  }

  const { width, innerW, height, sections } = measured
  const parts: string[] = [svgOpen({ width, height, title })]

  let y = PAD
  let index = 0

  for (const section of sections) {
    const { items, avatar, cols, rows, gapX, gapY } = section

    // 每一行各自居中：末行人数不足时也站在中轴上
    for (let row = 0; row < rows; row += 1) {
      const rowItems = items.slice(row * cols, row * cols + cols)
      const rowW = rowItems.length * avatar + (rowItems.length - 1) * gapX
      const startX = PAD + (innerW - rowW) / 2
      rowItems.forEach((sponsor, col) => {
        parts.push(
          renderCard({
            sponsor,
            section,
            x: startX + col * (avatar + gapX),
            y,
            avatar,
            avatarHref: avatarHref(sponsor, avatar),
            index: index++,
          }),
        )
      })
      y += avatar + LABEL_H + gapY
    }
    y += SECTION_GAP - gapY
  }

  parts.push(renderFooter({ width, height, config, updatedAt }))

  return `${parts.join('\n')}
</svg>`
}
