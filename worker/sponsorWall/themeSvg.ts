/**
 * 赞助墙稳定地址用的「单链主题图」。
 *
 * 图床只存 PNG（EasyImages 不收 SVG），所以这里把浅色/深色两张 PNG 读回来，
 * 内嵌成一个 SVG：外层用 prefers-color-scheme 切换两层 <image>。
 * 这样 README / 博客里只需要一个链接，浏览器按阅读器主题自动选图；
 * SVG 作为 <img> 加载时不能引用外部资源，所以两张 PNG 必须走 data: URI。
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** 读 PNG 的 IHDR 尺寸；不是合法 PNG 时返回 null。 */
export function parsePngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null
  if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // IHDR 的 ASCII 码 0x49484452，位于第 12 字节
  if (view.getUint32(12) !== 0x49484452) return null
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (width === 0 || height === 0 || width > 20_000 || height > 20_000) return null
  return { width, height }
}

/** Uint8Array → base64；分块拼二进制串，避免大图一次展开爆栈。 */
function toBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export interface ThemeSvgOptions {
  /** PNG 的像素宽度（按导出倍率算，通常是 1600）。 */
  width: number
  /** PNG 的像素高度。 */
  height: number
  /** 展示宽度（CSS 像素，站点固定 800）。 */
  displayWidth: number
  light: Uint8Array
  dark: Uint8Array
  title: string
}

/** 两张 PNG → 一个主题自适应 SVG。 */
export function buildThemeSvg({
  width,
  height,
  displayWidth,
  light,
  dark,
  title,
}: ThemeSvgOptions): string {
  const displayHeight = Math.round((height * displayWidth) / width)
  const lightUri = `data:image/png;base64,${toBase64(light)}`
  const darkUri = `data:image/png;base64,${toBase64(dark)}`
  const label = escapeXml(title)

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${height}" width="${displayWidth}" height="${displayHeight}" role="img" aria-label="${label}">
<title>${label}</title>
<style>
  .theme-dark { display: none; }
  @media (prefers-color-scheme: dark) {
    .theme-light { display: none; }
    .theme-dark { display: inline; }
  }
</style>
<image class="theme-light" x="0" y="0" width="${width}" height="${height}" href="${lightUri}" xlink:href="${lightUri}"/>
<image class="theme-dark" x="0" y="0" width="${width}" height="${height}" href="${darkUri}" xlink:href="${darkUri}"/>
</svg>`
}
