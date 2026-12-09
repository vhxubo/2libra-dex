/**
 * 默认头像（identicon）：上游没给头像、或图片下载失败时，用 jdenticon 按用户名生成图案。
 *
 * 为什么不用首字母：赞助墙上几十个人只有首字母时整面墙全是灰圆圈，
 * 拼不出「谁是谁」；identicon 的颜色与形状由 seed 决定，同一个人每次生成都一样，
 * 换台设备、换深浅色主题也不变，比首字母更容易被记住。
 *
 * 为什么内联成 `<g>` 而不是 `<image href="data:image/svg+xml...">`：
 * 嵌套 SVG 塞进 `<image>` 后 Chrome/Safari 渲染不出来（和头像 data URI 的约束同源），
 * 直接内联 `<g transform>` 则只多几百字节路径数据，且能被圆角裁剪。
 *
 * 颜色范围收窄是有意的：jdenticon 默认灰度可到 0.9、接近白色，
 * 铺在固定的浅色底上就看不见了；这里把灰度压在 0.3–0.55、彩色压在 0.35–0.6。
 */
import { toSvg, type JdenticonConfig } from 'jdenticon/browser'

/** 内部坐标系固定 100，渲染时按展示尺寸整体缩放，便于缓存与拼装。 */
const VIEW = 100

/** 底色固定浅色，深浅主题下图案对比度一致（GitHub 的 identicon 也是浅底）。 */
export const IDENTICON_BACKDROP = '#f2f5f9'

const CONFIG: JdenticonConfig = {
  padding: 0.06,
  // 不设 backColor：jdenticon 的底色是一个 width="100%" 的 <rect>，
  // 内联到 `<g transform="scale(...)">` 里会按整张画布解析尺寸，铺成一整块浅色。
  // 底色统一由下面 identiconCircle 里的圆形提供。
  lightness: { color: [0.35, 0.6], grayscale: [0.3, 0.55] },
}

/** 空字符串会让 jdenticon 输出空图，兜一个稳定 seed。 */
export function normalizeSeed(seed: string | null | undefined): string {
  const value = (seed ?? '').trim()
  return value === '' ? '2libra' : value
}

/** 返回 `<svg>` 内部内容，外层由调用方决定包成 `<g>` 还是独立文件。 */
export function identiconContent(seed: string | null | undefined): string {
  const svg = toSvg(normalizeSeed(seed), VIEW, CONFIG)
  const open = svg.indexOf('>')
  const close = svg.lastIndexOf('</svg>')
  if (open < 0 || close <= open) return ''
  return svg.slice(open + 1, close)
}

/**
 * 圆形默认头像：底色圆 + 裁剪后的 identicon。
 * `clipId` 必须全局唯一，否则同一张 SVG 里的多个头像会互相抢裁剪区。
 */
export function identiconCircle({
  seed,
  x,
  y,
  size,
  clipId,
}: {
  seed: string | null | undefined
  x: number
  y: number
  size: number
  clipId: string
}): string {
  const r = size / 2
  const scale = size / VIEW
  return `<circle cx="${x + r}" cy="${y + r}" r="${r}" fill="${IDENTICON_BACKDROP}"/>
    <g clip-path="url(#${clipId})"><g transform="translate(${x} ${y}) scale(${scale})">${identiconContent(
      seed,
    )}</g></g>`
}
