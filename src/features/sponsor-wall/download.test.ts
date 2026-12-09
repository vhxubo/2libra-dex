// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { forceSvgTheme, parseSvgSize } from './download'

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 240" width="800" height="240">
<style>  .card { fill: #ffffff; }
  @media (prefers-color-scheme: dark) {
  .card { fill: #0d1117; }
  .name { fill: #c9d1d9; }
  }</style>
<rect class="card"/></svg>`

describe('parseSvgSize', () => {
  it('从根标签读画布尺寸', () => {
    expect(parseSvgSize(svg)).toEqual({ width: 800, height: 240 })
  })

  it('缺尺寸或非法值返回 null', () => {
    expect(parseSvgSize('<svg></svg>')).toBeNull()
    expect(parseSvgSize('<svg width="0" height="10"></svg>')).toBeNull()
  })
})

describe('forceSvgTheme', () => {
  it('light 删掉整块深色规则', () => {
    const light = forceSvgTheme(svg, 'light')
    expect(light).not.toContain('prefers-color-scheme')
    expect(light).not.toContain('#0d1117')
    expect(light).toContain('.card { fill: #ffffff; }')
  })

  it('dark 去掉媒体查询外壳，保留深色规则并覆盖浅色', () => {
    const dark = forceSvgTheme(svg, 'dark')
    expect(dark).not.toContain('prefers-color-scheme')
    expect(dark).toContain('#0d1117')
    // 深色规则在源码里位于浅色之后，顺序决定覆盖
    expect(dark.indexOf('#ffffff')).toBeLessThan(dark.indexOf('#0d1117'))
  })

  it('没有深色规则时原样返回', () => {
    const plain = '<svg width="10" height="10"></svg>'
    expect(forceSvgTheme(plain, 'dark')).toBe(plain)
  })
})
