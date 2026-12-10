// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SponsorWallEnv } from './config'
import { buildWall, formatWallTime } from './generate'
import type { SessionUser } from '../session'

const user: SessionUser = {
  id: 'me',
  username: 'vhxubo',
  user_number: '8567',
  avatar_url: null,
  level: 11,
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** 最小的合法 webp 头：头像内联会按文件头校验，随便几个字节会被判成 not-image。 */
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
])

const notifications = [
  {
    id: 't1',
    type: 'get_reward',
    from_user: {
      id: 'u-alice',
      username: 'alice',
      avatar_url: 'https://r2.2libra.com/avatars/aa/bb/alice.gif',
      is_pro: true,
    },
    payload: { amount: 300, rewardType: 'post' },
    created_at: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 't2',
    type: 'get_reward',
    from_user: { id: 'u-alice', username: 'alice', avatar_url: null },
    payload: { amount: 200, rewardType: 'comment' },
    created_at: '2026-12-02T10:00:00.000Z',
  },
  {
    id: 't3',
    type: 'get_reward',
    from_user: { id: 'u-bob', username: 'bob', avatar_url: null },
    payload: { amount: 50, rewardType: 'post' },
    created_at: '2026-12-03T10:00:00.000Z',
  },
  // 自己打赏自己：不计入
  {
    id: 't4',
    type: 'get_reward',
    from_user: { id: 'me', username: 'vhxubo', avatar_url: null },
    payload: { amount: 999, rewardType: 'post' },
    created_at: '2026-12-04T10:00:00.000Z',
  },
  // 别的类型混进来（上游不该给，防御性过滤）
  {
    id: 't5',
    type: 'reaction',
    from_user: { id: 'u-carol', username: 'carol', avatar_url: null },
    payload: { amount: 888 },
    created_at: '2026-12-05T10:00:00.000Z',
  },
]

interface RecordedCall {
  method: string
  url: string
}

function stubFetch() {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: input })
      if (input.includes('/me/notifications')) {
        return jsonResponse({ c: 0, d: { list: notifications, total: 5, total_pages: 1 } })
      }
      if (input.includes('cdn-cgi/image')) {
        return new Response(WEBP_BYTES, { headers: { 'content-type': 'image/webp' } })
      }
      throw new Error(`unexpected fetch ${input}`)
    }),
  )
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('buildWall', () => {
  it('扫打赏通知 → 内联头像 → 渲染，页脚固定为赞助墙线上路径', async () => {
    const calls = stubFetch()
    const built = await buildWall({
      env: {} as SponsorWallEnv,
      user,
      accessToken: 'token',
    })

    // 只认 get_reward；自己打赏自己的那笔被排除
    expect(built.sponsors).toBe(2)
    expect(built.stats.totalCoins).toBe(550)
    expect(built.stats.skippedSelf).toBe(1)
    expect(built.username).toBe('vhxubo')
    expect(built.footerUrl).toBe('https://2libra-dex.vhxubo.com/sponsor-wall')
    expect(built.svg).toContain('>alice · 2Libra Pro<')
    expect(built.svg).toContain('class="pro-ring"')
    expect(built.svg).toContain('data:image/png;base64,')
    expect(built.svg).toContain('data:image/webp;base64,')
    // 左下角是赞助墙页面的完整路径，不再是个人主页
    expect(built.svg).toContain('https://2libra-dex.vhxubo.com/sponsor-wall</text>')
    expect(built.svg).toContain(`更新于 ${built.updatedAt}`)

    // 固定 type=get_reward，头像直接来自通知，不再逐人查 /users
    expect(calls[0]?.url).toContain('/me/notifications?page=1&limit=50&type=get_reward')
    expect(calls.some((call) => call.url.includes('/users/'))).toBe(false)
    // 动图头像必须要求静帧，否则缩放结果仍是动图、体积超标被丢弃
    expect(
      calls.some((call) => call.url.includes('cdn-cgi/image') && call.url.includes('anim=false')),
    ).toBe(true)
    // 只有 alice 有头像：bob 没有，占位图不算失败
    expect(built.avatars).toMatchObject({ total: 2, loaded: 1, placeholder: 1, reasons: {} })
  })

  it('按顺序回调 scan → avatars → render 三个阶段', async () => {
    stubFetch()
    const stages: string[] = []
    await buildWall({
      env: {} as SponsorWallEnv,
      user,
      accessToken: 'token',
      onProgress: (stage) => stages.push(stage),
    })
    expect(stages).toEqual(['scan', 'avatars', 'render'])
  })

  it('401 时抛错，交给上层刷新令牌重试', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ c: 401, m: 'unauthorized' }, 401)),
    )
    await expect(
      buildWall({ env: {} as SponsorWallEnv, user, accessToken: 'expired' }),
    ).rejects.toThrow('2libra 登录态已过期')
  })

  it('403 insufficient_scope 时抛权限错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ c: 403, code: 'insufficient_scope' }, 403)),
    )
    await expect(
      buildWall({ env: {} as SponsorWallEnv, user, accessToken: 'token' }),
    ).rejects.toThrow('2libra 授权缺少读取通知的权限')
  })

  it('头像下载失败时降级成默认头像并给出原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.includes('/me/notifications')) {
          return jsonResponse({ c: 0, d: { list: notifications, total: 5, total_pages: 1 } })
        }
        return new Response('not an image', { status: 200 })
      }),
    )
    const built = await buildWall({ env: {} as SponsorWallEnv, user, accessToken: 'token' })
    expect(built.avatars.loaded).toBe(0)
    expect(built.avatars.placeholder).toBe(2)
    expect(built.avatars.reasons['not-image:text/plain;charset=UTF-8']).toBe(1)
    // 没有可用头像时不出现头像位图，全部退回 identicon（Pro 徽标是内联图标，不算头像）
    expect(built.svg).not.toContain('data:image/webp;base64,')
    expect(built.svg).toContain('scale(0.56)')
  })
})

describe('formatWallTime', () => {
  it('固定按北京时间格式化', () => {
    expect(formatWallTime(new Date('2026-12-09T04:05:00.000Z'))).toBe('2026-12-09 12:05')
  })
})
