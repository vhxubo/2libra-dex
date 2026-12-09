/**
 * 把服务端渲染好的 SVG 导出成可下载的图片。
 *
 * 为什么要前端栅格化：Worker 里没有 sharp，用 resvg-wasm 还得内置中文字体（数 MB），
 * 超出 Worker 体积预算。浏览器本身就带着字体与渲染器，画到 canvas 再导出 PNG 既高清又不需要字体。
 * 这不涉及上传：文件只落到用户本地，仓库里的图片仍然全部由服务端生成。
 */

/** 从 `<svg width="…" height="…">` 读画布尺寸；读不到返回 null。 */
export function parseSvgSize(svg: string): { width: number; height: number } | null {
  const match = /<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(svg)
  if (match === null) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  return { width, height }
}

const DARK_MEDIA = '@media (prefers-color-scheme: dark)'

/** 找到 `@media (prefers-color-scheme: dark) { … }` 的起止下标（含外层大括号）。 */
function findDarkMediaBlock(svg: string): { start: number; open: number; end: number } | null {
  const start = svg.indexOf(DARK_MEDIA)
  if (start === -1) return null
  const open = svg.indexOf('{', start)
  if (open === -1) return null
  let depth = 0
  for (let index = open; index < svg.length; index += 1) {
    if (svg[index] === '{') depth += 1
    else if (svg[index] === '}') {
      depth -= 1
      if (depth === 0) return { start, open, end: index }
    }
  }
  return null
}

/**
 * 把自适应深浅色的 SVG 固定成单一主题，供栅格化使用（canvas 里媒体查询不可控）。
 * light：整块删掉深色规则；dark：去掉媒体查询外壳，让深色规则按源码顺序覆盖浅色。
 */
export function forceSvgTheme(svg: string, theme: 'light' | 'dark'): string {
  const block = findDarkMediaBlock(svg)
  if (block === null) return svg
  if (theme === 'light') {
    return `${svg.slice(0, block.start)}${svg.slice(block.end + 1)}`
  }
  return `${svg.slice(0, block.start)}${svg.slice(block.open + 1, block.end)}${svg.slice(block.end + 1)}`
}

export interface PngExportOptions {
  /** 相对 CSS 像素的倍率，2 表示 2 倍图。 */
  scale: number
  theme: 'light' | 'dark'
}

/** SVG 字符串 → PNG Blob；浏览器不支持 canvas 或渲染失败时抛错。 */
export async function svgToPngBlob(
  svg: string,
  { scale, theme }: PngExportOptions,
): Promise<Blob> {
  const size = parseSvgSize(svg)
  if (size === null) throw new Error('无法读取图片尺寸')

  const source = forceSvgTheme(svg, theme)
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('图片渲染失败'))
      image.src = url
    })

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(size.width * scale)
    canvas.height = Math.round(size.height * scale)
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('当前浏览器不支持图片导出')

    // 圆角外的透明区域填底色，导出后贴到白底 / 深色页面上都不会露出黑边
    context.fillStyle = theme === 'dark' ? '#0d1117' : '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (blob === null) throw new Error('导出 PNG 失败')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 触发浏览器下载。 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** SVG 下载（矢量，放大不糊）。 */
export function saveSvg(svg: string, filename: string): void {
  saveBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), filename)
}
