// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { normalizeDomain, slugify, wallFolder, wallPaths, wallUrls } from './paths'
import type { SponsorWallConfig } from './config'

const config: SponsorWallConfig = {
  repo: 'vhxubo/2libra-assets',
  branch: 'main',
  token: 't',
  cdnBase: 'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main',
  maxPages: 40,
  maxSponsors: 60,
}

describe('normalizeDomain', () => {
  it('去掉协议、路径、端口与 www 前缀', () => {
    expect(normalizeDomain('https://Blog.Example.com/path?x=1')).toBe('blog.example.com')
    expect(normalizeDomain('http://www.example.com:8080/')).toBe('example.com')
    expect(normalizeDomain('  example.com  ')).toBe('example.com')
  })

  it('非法或空域名返回 null', () => {
    expect(normalizeDomain('')).toBeNull()
    expect(normalizeDomain('   ')).toBeNull()
    expect(normalizeDomain('///')).toBeNull()
    expect(normalizeDomain('??')).toBeNull()
  })

  it('中文与特殊字符归一化成安全片段', () => {
    expect(normalizeDomain('我的站点.com')).toBe('我的站点.com')
    expect(normalizeDomain('a b/c')).toBe('a-b')
  })
})

describe('slugify', () => {
  it('不允许路径穿越字符', () => {
    expect(slugify('../etc/passwd', 'x')).toBe('etc-passwd')
    expect(slugify('', 'fallback')).toBe('fallback')
  })

  it('截断超长片段', () => {
    expect([...slugify('a'.repeat(200), 'x')].length).toBeLessThanOrEqual(64)
  })
})

describe('wallPaths', () => {
  it('路径由用户名与域名固定，不含时间戳', () => {
    const paths = wallPaths('vhxubo', 'blog.example.com')
    expect(paths.svg).toBe('sponsors/vhxubo/blog.example.com/wall.svg')
    expect(paths.meta).toBe('sponsors/vhxubo/blog.example.com/meta.json')
    expect(wallFolder('VHXubo', 'blog.example.com')).toBe('sponsors/vhxubo/blog.example.com')
  })
})

describe('wallUrls', () => {
  it('同时给出 CDN、raw 与 GitHub 页面地址', () => {
    const urls = wallUrls(config, 'sponsors/vhxubo/blog.example.com/wall.svg')
    expect(urls.svg).toBe(
      'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main/sponsors/vhxubo/blog.example.com/wall.svg',
    )
    expect(urls.raw).toBe(
      'https://raw.githubusercontent.com/vhxubo/2libra-assets/main/sponsors/vhxubo/blog.example.com/wall.svg',
    )
    expect(urls.page).toContain('github.com/vhxubo/2libra-assets/blob/main/')
  })
})
