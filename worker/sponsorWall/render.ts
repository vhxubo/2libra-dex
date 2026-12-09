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
 * 头像按档位分大小，昵称居中挂在头像下方；只有左下线上路径与右下更新时间两行小字。
 *
 * 没有真实头像的人不画首字母，而是画 jdenticon 生成的默认图案（见 identicon.ts）：
 * 图案由用户名决定，同一个人每次生成都一致，一面墙上几十个默认头像也不会长成一排灰圆圈。
 */
import { identiconCircle } from './identicon'
import { PRO_BADGE_HREF } from './proBadge'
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
}

const PALETTE: { light: Palette; dark: Palette } = {
  light: {
    card: '#ffffff',
    border: '#d8dee4',
    name: '#3d444d',
    muted: '#8c959f',
    ring: '#d0d7de',
  },
  dark: {
    card: '#0d1117',
    border: '#30363d',
    name: '#c9d1d9',
    muted: '#6e7681',
    ring: '#30363d',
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
  /** 左下角展示的赞助墙页面线上完整路径。 */
  footerUrl: string
  tiers: WallTier[]
}

/** 单笔打赏不可能低于 100 金币，所以最低档的地板就定在 100。 */
export const MIN_TIER_COINS = 100
/** 头像尺寸（升序）：档位不够 3 个时从矮的往上取，只有一档时全墙都是 56。 */
export const TIER_AVATARS = [56, 72, 96] as const
/** 最多三档：再细分，头像尺寸也看不出差别。 */
export const MAX_TIERS = TIER_AVATARS.length
/** 相邻两档的最小倍差：100 与 105 不该算成两档。 */
export const TIER_MIN_RATIO = 1.5

function tierId(minCoins: number): string {
  return `t${minCoins}`
}

/**
 * 按「这一墙的实际金额区间」自动切档，不写死任何绝对金额。
 *
 * 1. 区间取 [100, 最高累计打赏]，最高打赏即为上界；
 * 2. 在区间上按等比（对数）三等分 —— 不用等差，是因为打赏总额天然长尾，
 *    等差会把 90% 的人挤进最低档，头像大小失去区分度；
 * 3. 每个候选分界必须比上一档地板高出 TIER_MIN_RATIO 倍，挤不出来就丢掉这一档：
 *    区间太窄时自动退化成 2 档甚至 1 档，不会出现「105 vs 100 就换尺寸」；
 * 4. 只保留真的有人的档，头像按「从低到高」依次取 56/72/96 —— 掉档不会让整墙放大。
 *
 * 举例（同一套逻辑，区间不同结果不同；中段没人时会自然少一档）：
 * - 全是 100 → 1 档（全 56）
 * - 100…120  → 1 档（拉不开 1.5 倍，不硬拆）
 * - 100…300  → 2 档（209+ 72，其余 56）
 * - 100…1000 → 3 档（465+ 96、216+ 72、其余 56）
 * - 100…5000 → 3 档（1358+ 96、369+ 72、其余 56）
 */
export function planTiers(sponsors: readonly WallSponsor[]): WallTier[] {
  const coins = sponsors.map((sponsor) => sponsor.coins).filter((value) => Number.isFinite(value) && value > 0)
  const max = coins.length > 0 ? Math.max(...coins) : MIN_TIER_COINS
  const span = Math.max(1, max / MIN_TIER_COINS)

  // 候选地板，升序：100 → 100·span^(1/3) → 100·span^(2/3)
  const floors: number[] = []
  for (let step = 0; step < MAX_TIERS; step += 1) {
    if (step === 0) {
      floors.push(MIN_TIER_COINS)
      continue
    }
    const raw = Math.ceil(MIN_TIER_COINS * span ** (step / MAX_TIERS))
    const previous = floors[floors.length - 1]
    if (raw < previous * TIER_MIN_RATIO) continue
    floors.push(raw)
  }

  // 只留 [floor, 上一档地板) 里真的有人的档；不够最低档的也算在最低档里（见 groupByTier）
  const occupied = floors.filter((floor, index) => {
    const next = floors[index + 1]
    return coins.some((value) => value >= floor && (next === undefined || value < next))
  })

  if (occupied.length === 0) {
    return [{ id: tierId(MIN_TIER_COINS), minCoins: MIN_TIER_COINS, avatar: TIER_AVATARS[0] }]
  }

  return occupied
    .map((floor, index) => ({
      id: tierId(floor),
      minCoins: floor,
      avatar: TIER_AVATARS[Math.min(index, TIER_AVATARS.length - 1)],
    }))
    .reverse()
}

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
  .pro-ring { fill: ${palette.card}; }`
}

function buildCss(): string {
  const base = `  text { font-family: ${FONT}; }
  .name { font-weight: 500; }
  .footer { font-weight: 400; font-size: 11px; }
  .empty { font-weight: 400; font-size: 13px; }
  .card { stroke-width: 1; }
  .ring { fill: none; stroke-width: 1; }
  .pro-ring { stroke: none; }`
  return `${base}${colorRules(PALETTE.light)}
  @media (prefers-color-scheme: dark) {${colorRules(PALETTE.dark)}
  }`
}

/** 左下线上路径、右下更新时间，各自贴角。 */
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
  const footerUrl = config.footerUrl.trim()
  if (footerUrl !== '') {
    parts.push(
      `<a href="${escapeXml(footerUrl)}" target="_blank" rel="noopener"><text x="${PAD}" y="${y}" class="footer">${escapeXml(
        footerUrl,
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

  // 有真实头像时不垫 identicon：头像可能是带 alpha 的 png/webp（透明底 logo、抠图头像），
  // 图案会从透明像素里透出来，看起来就像「明明有头像却还画了个默认图案」。
  // identicon 只在真的没有头像时画，有头像的槽位留空由卡片底色兜底。
  const face =
    avatarHref === null
      ? identiconCircle({ seed: sponsor.username ?? sponsor.id, x, y, size: avatar, clipId })
      : `<image x="${x}" y="${y}" width="${avatar}" height="${avatar}" href="${avatarHref}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMid slice"/>`

  const body = `<clipPath id="${clipId}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>
    ${face}`

  // Pro 徽标：与 2Libra 官方一致地挂在头像右下角，直径约头像的 1/3，
  // 底下垫一圈卡片底色当描边。图片是内联 data URI，SVG 作为 <img> 嵌进 README 也能显示。
  const proMarkup = sponsor.isPro === true
    ? (() => {
        const badge = avatar / 3
        const br = badge / 2
        const bx = x + avatar - br + 2
        const by = y + avatar - br + 2
        const proClipId = `pro-${index}`
        return `<circle cx="${bx}" cy="${by}" r="${br + 1.5}" class="pro-ring"/>
    <clipPath id="${proClipId}"><circle cx="${bx}" cy="${by}" r="${br}"/></clipPath>
    <image x="${bx - br}" y="${by - br}" width="${badge}" height="${badge}" href="${PRO_BADGE_HREF}" clip-path="url(#${proClipId})" preserveAspectRatio="xMidYMid slice"/>`
      })()
    : ''

  return `<a href="${escapeXml(href)}" target="_blank" rel="noopener">
    <title>${escapeXml(name)}${sponsor.isPro === true ? ' · 2Libra Pro' : ''}</title>
    ${body}
    <circle cx="${cx}" cy="${cy}" r="${r - 0.5}" class="ring"/>
    ${proMarkup}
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
  /** 返回 data: URI；null 时画 jdenticon 默认头像。 */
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
