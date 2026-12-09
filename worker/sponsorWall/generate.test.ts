// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SponsorWallConfig, SponsorWallEnv } from './config'
import { buildWall, formatWallTime, parseUploadFlag, parseWallInput, uploadWall } from './generate'
import type { SessionUser } from '../session'

const config: SponsorWallConfig = {
  repo: 'vhxubo/2libra-assets',
  branch: 'main',
  token: 'gh-token',
  cdnBase: 'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main',
  maxPages: 40,
  maxSponsors: 60,
}

const user: SessionUser = {
  id: 'me',
  username: 'vhxubo',
  user_number: '8567',
  avatar_url: null,
  level: 11,
}

const input = {
  domain: 'blog.example.com',
  title: '赞助墙',
  github: 'https://github.com/vhxubo',
  width: 800,
  maxSponsors: 30,
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const transactions = [
  {
    id: 't1',
    reason: 'receive_reward',
    amount: 300,
    created_at: '2026-12-01T10:00:00.000Z',
    from_user: { id: 'u-alice', username: 'alice', avatar_url: 'https://r2.2libra.com/avatars/old.jpg' },
  },
  {
    id: 't2',
    reason: 'receive_reward',
    amount: 200,
    created_at: '2026-12-02T10:00:00.000Z',
    from_user: { id: 'u-alice', username: 'alice', avatar_url: null },
  },
  {
    id: 't3',
    reason: 'receive_reward',
    amount: 50,
    created_at: '2026-12-03T10:00:00.000Z',
    from_user: { id: 'u-bob', username: 'bob', avatar_url: null },
  },
  // 自己打赏自己：不计入
  {
    id: 't4',
    reason: 'receive_reward',
    amount: 999,
    created_at: '2026-12-04T10:00:00.000Z',
    from_user: { id: 'me', username: 'vhxubo', avatar_url: null },
  },
]

interface RecordedCall {
  method: string
  url: string
  body?: string
}

function stubFetch() {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: input, body: String(init?.body ?? '') })
      if (input.includes('/me/coins/transactions')) {
        return jsonResponse({ c: 0, d: { items: transactions, total: 4, total_pages: 1 } })
      }
      if (input.includes('/users/alice')) {
        return jsonResponse({
          c: 0,
          d: { username: 'Alice', avatar_url: 'https://r2.2libra.com/avatars/new.jpg' },
        })
      }
      if (input.includes('/users/bob')) {
        return jsonResponse({ c: 0, d: { username: 'bob', avatar_url: null } })
      }
      if (input.includes('cdn-cgi/image')) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          headers: { 'content-type': 'image/webp' },
        })
      }
      if (input.includes('api.github.com')) {
        if (init?.method === 'PUT') return jsonResponse({ commit: { sha: 'commit-1' } })
        return jsonResponse({ message: 'Not Found' }, 404)
      }
      throw new Error(`unexpected fetch ${input}`)
    }),
  )
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseWallInput', () => {
  const base = { domain: 'blog.example.com', title: '赞助墙', github: '', width: 800, maxSponsors: 30 }

  it('归一化域名并给出默认标题', () => {
    const parsed = parseWallInput({ ...base, domain: 'https://www.Blog.Example.com/x' }, 60)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.input.domain).toBe('blog.example.com')
    expect(parsed.input.width).toBe(800)
  })

  it('缺域名或域名非法时拒绝', () => {
    expect(parseWallInput({ ...base, domain: '' }, 60).ok).toBe(false)
    expect(parseWallInput({ ...base, domain: '///' }, 60).ok).toBe(false)
    expect(parseWallInput(null, 60).ok).toBe(false)
  })

  it('宽度越界、链接非法、标题过长都拒绝', () => {
    expect(parseWallInput({ ...base, width: 200 }, 60).ok).toBe(false)
    expect(parseWallInput({ ...base, github: 'javascript:alert(1)' }, 60).ok).toBe(false)
    expect(parseWallInput({ ...base, title: 'x'.repeat(81) }, 60).ok).toBe(false)
  })

  it('展示人数不超过服务端上限', () => {
    const parsed = parseWallInput({ ...base, maxSponsors: 999 }, 40)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.input.maxSponsors).toBe(40)
  })
})

describe('parseUploadFlag', () => {
  it('只有显式 true 才算上传', () => {
    expect(parseUploadFlag({ upload: true })).toBe(true)
    expect(parseUploadFlag({ upload: 'true' })).toBe(false)
    expect(parseUploadFlag({})).toBe(false)
    expect(parseUploadFlag(null)).toBe(false)
  })
})

describe('buildWall', () => {
  it('扫流水 → 内联头像 → 渲染，且不请求 GitHub', async () => {
    const calls = stubFetch()
    const built = await buildWall({
      env: {} as SponsorWallEnv,
      user,
      accessToken: 'token',
      input,
      maxPages: 40,
    })

    // 自己打赏自己的那笔被排除
    expect(built.sponsors).toBe(2)
    expect(built.stats.totalCoins).toBe(550)
    expect(built.stats.skippedSelf).toBe(1)
    expect(built.folder).toBe('sponsors/vhxubo/blog.example.com')
    expect(built.svgPath).toBe('sponsors/vhxubo/blog.example.com/wall.svg')
    expect(built.svg).toContain('>Alice<')
    expect(built.svg).toContain('data:image/webp;base64,')
    expect(built.svg).toContain('https://github.com/vhxubo')
    expect(JSON.parse(built.meta)).toMatchObject({ domain: 'blog.example.com', sponsors: 2 })

    // 头像按主页当前值回查，并且走 2libra 的图片缩放（不再直接拉原图）
    expect(
      calls.some(
        (call) => call.url.includes('cdn-cgi/image') && call.url.includes('avatars/new.jpg'),
      ),
    ).toBe(true)
    expect(calls.some((call) => call.url.includes('/avatars/old.jpg'))).toBe(false)
    expect(calls.some((call) => call.url.includes('api.github.com'))).toBe(false)
  })

  it('401 时抛 WallUnauthorizedError，交给上层刷新令牌重试', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ c: 401, m: 'unauthorized' }, 401)),
    )
    await expect(
      buildWall({
        env: {} as SponsorWallEnv,
        user,
        accessToken: 'expired',
        input: { ...input, domain: 'a.com' },
        maxPages: 40,
      }),
    ).rejects.toThrow('2libra 登录态已过期')
  })

  it('403 insufficient_scope 时抛 WallScopeError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ c: 403, code: 'insufficient_scope' }, 403)),
    )
    await expect(
      buildWall({
        env: {} as SponsorWallEnv,
        user,
        accessToken: 'token',
        input: { ...input, domain: 'a.com' },
        maxPages: 40,
      }),
    ).rejects.toThrow('2libra 授权缺少读取金币流水的权限')
  })
})

describe('uploadWall', () => {
  it('提交 wall.svg 与 meta.json，返回三种地址', async () => {
    const calls = stubFetch()
    const built = await buildWall({
      env: {} as SponsorWallEnv,
      user,
      accessToken: 'token',
      input,
      maxPages: 40,
    })
    const { commit, urls } = await uploadWall({ config, user, built })

    expect(commit).toBe('commit-1')
    expect(urls.svg).toBe(
      'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main/sponsors/vhxubo/blog.example.com/wall.svg',
    )

    const puts = calls.filter((call) => call.method === 'PUT')
    expect(puts).toHaveLength(2)
    const svg = decodeBase64(
      String((JSON.parse(puts[0]?.body ?? '{}') as { content?: string }).content),
    )
    expect(svg).toContain('>Alice<')
    const meta = JSON.parse(
      decodeBase64(String((JSON.parse(puts[1]?.body ?? '{}') as { content?: string }).content)),
    ) as { domain: string; sponsors: number }
    expect(meta.domain).toBe('blog.example.com')
    expect(meta.sponsors).toBe(2)
  })
})

describe('formatWallTime', () => {
  it('固定按北京时间格式化', () => {
    expect(formatWallTime(new Date('2026-12-09T04:05:00.000Z'))).toBe('2026-12-09 12:05')
  })
})

/** 测试里解码 base64：Worker 侧没有 Buffer，用 atob + TextDecoder 保持一致。 */
function decodeBase64(value: string): string {
  const binary = atob(value)
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
}
