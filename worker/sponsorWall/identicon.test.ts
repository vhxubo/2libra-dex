// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { identiconCircle, identiconContent, normalizeSeed } from './identicon'

describe('identicon', () => {
  it('同一 seed 输出稳定，不同 seed 输出不同', () => {
    expect(identiconContent('alice')).toBe(identiconContent('alice'))
    expect(identiconContent('alice')).not.toBe(identiconContent('bob'))
  })

  it('去掉外层 <svg>，方便内联进赞助墙', () => {
    const content = identiconContent('alice')
    expect(content).not.toContain('<svg')
    expect(content).toContain('<path')
  })

  it('空 seed 兜底成固定值，不产出空图案', () => {
    expect(normalizeSeed(null)).toBe('2libra')
    expect(normalizeSeed('   ')).toBe('2libra')
    expect(identiconContent('')).toBe(identiconContent('2libra'))
  })

  it('圆形头像按展示尺寸缩放并带上裁剪引用', () => {
    const svg = identiconCircle({ seed: 'alice', x: 10, y: 20, size: 72, clipId: 'clip-3' })
    expect(svg).toContain('cx="46"') // 10 + 72/2
    expect(svg).toContain('cy="56"') // 20 + 72/2
    expect(svg).toContain('clip-path="url(#clip-3)"')
    expect(svg).toContain('transform="translate(10 20) scale(0.72)"')
  })
})
