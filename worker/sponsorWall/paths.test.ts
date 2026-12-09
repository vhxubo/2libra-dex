// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  latestKey,
  parseStableImagePath,
  slugify,
  stableImagePath,
  stableImageUrl,
  userSlug,
} from './paths'

describe('slugify', () => {
  it('不允许路径穿越字符', () => {
    expect(slugify('../etc/passwd', 'x')).toBe('etc-passwd')
    expect(slugify('', 'fallback')).toBe('fallback')
  })

  it('截断超长片段', () => {
    expect([...slugify('a'.repeat(200), 'x')].length).toBeLessThanOrEqual(64)
  })
})

describe('userSlug', () => {
  it('大小写与空格归一到同一个片段', () => {
    expect(userSlug('VHXubo')).toBe('vhxubo')
    expect(userSlug(' vhxubo ')).toBe('vhxubo')
  })

  it('中文用户名原样保留', () => {
    expect(userSlug('张三')).toBe('张三')
  })
})

describe('latestKey', () => {
  it('只跟用户名绑定，不带域名与时间', () => {
    expect(latestKey('VHXubo')).toBe('wall:latest:v1:vhxubo')
  })
})

describe('stableImagePath / stableImageUrl', () => {
  it('按用户名固定，结尾是 .svg', () => {
    expect(stableImagePath('vhxubo')).toBe('/sponsor-wall/image/vhxubo.svg')
    expect(stableImageUrl('vhxubo')).toBe(
      'https://2libra-dex.vhxubo.com/sponsor-wall/image/vhxubo.svg',
    )
  })

  it('中文用户名做百分号编码，不破坏路径', () => {
    expect(stableImagePath('张三')).toBe('/sponsor-wall/image/%E5%BC%A0%E4%B8%89.svg')
  })
})

describe('parseStableImagePath', () => {
  it('解析出用户名', () => {
    expect(parseStableImagePath('/sponsor-wall/image/vhxubo.svg')).toBe('vhxubo')
    expect(parseStableImagePath('/sponsor-wall/image/%E5%BC%A0%E4%B8%89.svg')).toBe('张三')
  })

  it('拒绝非图片路径与多级路径', () => {
    expect(parseStableImagePath('/sponsor-wall')).toBeNull()
    expect(parseStableImagePath('/sponsor-wall/image/')).toBeNull()
    expect(parseStableImagePath('/sponsor-wall/image/a/b.svg')).toBeNull()
    expect(parseStableImagePath('/sponsor-wall/image/vhxubo.png')).toBeNull()
    expect(parseStableImagePath('/sponsor-wall/image/.svg')).toBeNull()
  })
})
