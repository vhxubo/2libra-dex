// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { planTiers, groupByTier, renderWallSvg, type WallRenderConfig } from './render'
import type { WallSponsor } from './types'

const config: WallRenderConfig = {
  width: 800,
  title: '2libra 赞助者墙',
  footerUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall',
  tiers: [
    { id: 't1000', minCoins: 1000, avatar: 96 },
    { id: 't500', minCoins: 500, avatar: 72 },
    { id: 't100', minCoins: 100, avatar: 56 },
  ],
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

describe('planTiers', () => {
  const coins = (...values: number[]): WallSponsor[] =>
    values.map((value, index) => sponsor({ id: `u${index}`, username: `u${index}`, coins: value }))

  it('全程只用 100 时退化成 1 档，全墙 56px', () => {
    const tiers = planTiers(coins(100, 100, 100, 100))
    expect(tiers).toEqual([{ id: 't100', minCoins: 100, avatar: 56 }])
  })

  it('区间窄（120 vs 100）不硬拆两档', () => {
    expect(planTiers(coins(100, 120))).toHaveLength(1)
  })

  it('区间到 1000 时自动切三档，且地板都在区间内', () => {
    const tiers = planTiers(coins(100, 250, 500, 1000))
    expect(tiers.map((tier) => tier.avatar)).toEqual([96, 72, 56])
    expect(tiers[tiers.length - 1].minCoins).toBe(100)
    for (const tier of tiers) {
      expect(tier.minCoins).toBeGreaterThanOrEqual(100)
      expect(tier.minCoins).toBeLessThanOrEqual(1000)
    }
    // 分界严格递减、间隔至少 1.5 倍
    for (let i = 1; i < tiers.length; i += 1) {
      expect(tiers[i - 1].minCoins).toBeGreaterThanOrEqual(tiers[i].minCoins * 1.5)
    }
  })

  it('区间拉大时地板等比上移，与写死 1000/500 无关', () => {
    const small = planTiers(coins(100, 3000))
    const large = planTiers(coins(100, 30000))
    expect(large[0].minCoins).toBeGreaterThan(small[0].minCoins ?? 0)
  })

  it('中间档没人时直接不渲染这一档，头像也不跳级', () => {
    // 只有 100 和 1000：467 附近有空档
    const tiers = planTiers(coins(100, 100, 1000))
    expect(tiers.map((tier) => tier.avatar)).toEqual([72, 56])
  })

  it('没有赞助者时给一档最小配置', () => {
    expect(planTiers([])).toEqual([{ id: 't100', minCoins: 100, avatar: 56 }])
  })

  it('低于 100 的脏数据被最低档兜住', () => {
    // 全都不够 100：只剩一档 t100
    const dirtyOnly = planTiers(coins(50, 60))
    expect(dirtyOnly.map((tier) => tier.id)).toEqual(['t100'])

    // 混在有正常金额的人里：落到这张墙最低的一档，不会被丢掉
    const mixed = planTiers(coins(50, 1000))
    expect(groupByTier(coins(50), mixed)[0].tierId).toBe(mixed[mixed.length - 1].id)
  })
})

describe('groupByTier', () => {
  it('按金币归入档位，不够最低档的进最后一档', () => {
    const grouped = groupByTier(
      [
        sponsor({ id: 'a', coins: 1500 }),
        sponsor({ id: 'b', coins: 600 }),
        sponsor({ id: 'c', coins: 1 }),
      ],
      config.tiers,
    )
    expect(grouped.map((item) => item.tierId)).toEqual(['t1000', 't500', 't100'])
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
    expect(svg).toContain('https://2libra-dex.vhxubo.com/sponsor-wall')
  })

  it('Pro 赞助者在头像右下角叠加官方徽标，非 Pro 没有', () => {
    const proSvg = renderWallSvg({
      sponsors: [sponsor({ username: 'alice', coins: 1500, isPro: true })],
      config,
      updatedAt: '',
      avatarHref: () => avatar(),
    })
    const plainSvg = renderWallSvg({
      sponsors: [sponsor({ username: 'alice', coins: 1500, isPro: false })],
      config,
      updatedAt: '',
      avatarHref: () => avatar(),
    })
    expect(proSvg).toContain('class="pro-ring"')
    expect(proSvg).toContain('data:image/png;base64,')
    expect(proSvg).toContain('>alice · 2Libra Pro<')
    // 96px 头像的徽标约 32px，右下角略微外扩
    expect(proSvg).toContain('width="32" height="32"')
    expect(plainSvg).not.toContain('class="pro-ring"')
    expect(plainSvg).not.toContain('data:image/png;base64,')
  })

  it('没有头像时画 jdenticon 默认头像', () => {
    const svg = renderWallSvg({
      sponsors: [sponsor({ username: 'bob' })],
      config,
      updatedAt: '',
      avatarHref: () => null,
    })
    // 默认头像是内联的 <g>（不是 <image>），按展示尺寸整体缩放
    expect(svg).toContain('scale(0.56)')
    expect(svg).toContain('fill="#f2f5f9"')
    expect(svg).not.toContain('<image')
  })

  it('有真实头像时不垫 identicon：透明底头像不会再透出默认图案', () => {
    const svg = renderWallSvg({
      sponsors: [sponsor({ username: 'carol', coins: 1500 })],
      config,
      updatedAt: '',
      avatarHref: () => avatar(),
    })
    expect(svg).toContain('<image')
    expect(svg).not.toContain('scale(0.96)')
    expect(svg).not.toContain('fill="#f2f5f9"')
  })

  it('默认头像由用户名决定：同一个人稳定，不同人不同', () => {
    const render = (username: string): string =>
      renderWallSvg({
        sponsors: [sponsor({ id: username, username })],
        config,
        updatedAt: '',
        avatarHref: () => null,
      })
    expect(render('alice')).toBe(render('alice'))
    expect(render('alice')).not.toBe(render('bob'))
  })

  it('昵称与链接做 XML 转义', () => {
    const svg = renderWallSvg({
      sponsors: [sponsor({ username: 'a<b>&"\'', id: 'x' })],
      config: { ...config, footerUrl: 'https://example.com/?a=1&b=2' },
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
