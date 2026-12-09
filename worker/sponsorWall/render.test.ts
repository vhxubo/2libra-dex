// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DEFAULT_TIERS, groupByTier, renderWallSvg, type WallRenderConfig } from './render'
import type { WallSponsor } from './types'

const config: WallRenderConfig = {
  width: 800,
  title: '2libra 赞助者墙',
  github: 'https://github.com/vhxubo',
  tiers: DEFAULT_TIERS,
}

function sponsor(overrides: Partial<WallSponsor> = {}): WallSponsor {
  return {
    id: 'u1',
    username: 'alice',
    avatarUrl: null,
    coins: 100,
    count: 1,
    lastAt: null,
    ...overrides,
  }
}

const avatar = (): string => 'data:image/webp;base64,AAAA'

describe('groupByTier', () => {
  it('按金币归入档位，不够最低档的进最后一档', () => {
    const grouped = groupByTier(
      [
        sponsor({ id: 'a', coins: 1500 }),
        sponsor({ id: 'b', coins: 600 }),
        sponsor({ id: 'c', coins: 1 }),
      ],
      DEFAULT_TIERS,
    )
    expect(grouped.map((item) => item.tierId)).toEqual(['t1000', 't500', 'rest'])
  })
})

describe('renderWallSvg', () => {
  it('渲染昵称、头像 data URI 与深浅色媒体查询', () => {
    const svg = renderWallSvg({
      sponsors: [sponsor({ username: 'alice', coins: 1500 })],
      config,
      updatedAt: '2026-12-09 12:00',
      avatarHref: () => avatar(),
    })
    expect(svg).toContain('>alice<')
    expect(svg).toContain('data:image/webp;base64,AAAA')
    expect(svg).toContain('prefers-color-scheme: dark')
    // 1000+ 档位用 96px 头像
    expect(svg).toContain('width="96"')
    expect(svg).toContain('更新于 2026-12-09 12:00')
    expect(svg).toContain('https://github.com/vhxubo')
  })

  it('没有头像时画首字母占位图', () => {
    const svg = renderWallSvg({
      sponsors: [sponsor({ username: 'bob' })],
      config,
      updatedAt: '',
      avatarHref: () => null,
    })
    expect(svg).toContain('class="ph"')
    expect(svg).toContain('>B<')
    expect(svg).not.toContain('<image')
  })

  it('昵称与链接做 XML 转义', () => {
    const svg = renderWallSvg({
      sponsors: [sponsor({ username: 'a<b>&"\'', id: 'x' })],
      config: { ...config, github: 'https://example.com/?a=1&b=2' },
      updatedAt: '',
      avatarHref: () => null,
    })
    expect(svg).toContain('a&lt;b&gt;&amp;&quot;&apos;')
    expect(svg).toContain('https://example.com/?a=1&amp;b=2')
    expect(svg).not.toContain('<b>')
  })

  it('没有赞助者时输出固定高度的空态', () => {
    const svg = renderWallSvg({
      sponsors: [],
      config,
      updatedAt: '2026-12-09 12:00',
      avatarHref: () => null,
    })
    expect(svg).toContain('还没有人打赏过')
    expect(svg).toContain('height="120"')
  })

  it('画布宽度来自配置', () => {
    const svg = renderWallSvg({
      sponsors: [sponsor()],
      config: { ...config, width: 640 },
      updatedAt: '',
      avatarHref: () => null,
    })
    expect(svg).toContain('viewBox="0 0 640 ')
  })
})
