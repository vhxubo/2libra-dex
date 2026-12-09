// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../index'
import { encodeBase64Utf8 } from './base64'
import { createSessionToken } from '../session'
import { sealTokens } from '../tokens'
import type { SponsorWallKV } from './config'

const SECRET = 'session-secret'

const baseEnv = {
  ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
  OAUTH_CLIENT_ID: 'cid',
  OAUTH_CLIENT_SECRET: 'csecret',
  OAUTH_REDIRECT_URI: 'https://example.com/auth/callback',
  AUTH_SESSION_KEY: SECRET,
}

const user = {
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

async function sessionCookie(): Promise<string> {
  const sealed = await sealTokens(
    {
      access_token: 'access-token',
      refresh_token: 'refresh-token',
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'read profile read:economy',
    },
    SECRET,
  )
  return `session=${await createSessionToken(user, SECRET, sealed)}`
}

function postGenerate(body: unknown, cookie?: string): Request {
  return new Request('https://example.com/api/sponsor-wall/generate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie === undefined ? {} : { Cookie: cookie }),
    },
    body: JSON.stringify(body),
  })
}

/** 只桩住生成链路需要的上游，其他请求一律视为意外。 */
function stubUpstream() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes('/me/coins/transactions')) {
        return jsonResponse({
          c: 0,
          d: {
            items: [
              {
                id: 't1',
                reason: 'receive_reward',
                amount: 120,
                created_at: '2026-12-01T00:00:00.000Z',
                from_user: { id: 'u1', username: 'alice', avatar_url: null },
              },
            ],
            total: 1,
            total_pages: 1,
          },
        })
      }
      if (input.includes('/users/alice')) {
        return jsonResponse({ c: 0, d: { username: 'alice', avatar_url: null } })
      }
      if (input.includes('api.github.com')) {
        if (init?.method === 'PUT') return jsonResponse({ commit: { sha: 'sha-1' } })
        return jsonResponse({ message: 'Not Found' }, 404)
      }
      throw new Error(`unexpected fetch ${input}`)
    }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GET /api/sponsor-wall/config', () => {
  it('没配仓库时仍可预览，只是 uploadEnabled=false', async () => {
    const res = await worker.fetch(
      new Request('https://example.com/api/sponsor-wall/config'),
      baseEnv,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      enabled: true,
      uploadEnabled: false,
      repo: null,
      maxSponsors: 60,
    })
  })

  it('配置后回传仓库与上限', async () => {
    const res = await worker.fetch(
      new Request('https://example.com/api/sponsor-wall/config'),
      { ...baseEnv, GITHUB_TOKEN: 'gh', SPONSOR_WALL_MAX_SPONSORS: '30' },
    )
    expect(await res.json()).toMatchObject({
      enabled: true,
      uploadEnabled: true,
      repo: 'vhxubo/2libra-assets',
      branch: 'main',
      maxSponsors: 30,
    })
  })
})

describe('POST /api/sponsor-wall/generate', () => {
  it('默认不上传：返回 SVG 供前端展示与下载，不请求 GitHub', async () => {
    stubUpstream()
    const res = await worker.fetch(
      postGenerate({ domain: 'blog.example.com' }, await sessionCookie()),
      baseEnv,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      uploaded: boolean
      svg: string
      urls: unknown
      commit: unknown
    }
    expect(body.uploaded).toBe(false)
    expect(body.urls).toBeNull()
    expect(body.commit).toBeNull()
    expect(body.svg).toContain('<svg')
    expect(body.svg).toContain('>alice<')
  })

  it('要求上传但没配仓库时 503', async () => {
    stubUpstream()
    const res = await worker.fetch(
      postGenerate({ domain: 'a.com', upload: true }, await sessionCookie()),
      baseEnv,
    )
    expect(res.status).toBe(503)
  })

  it('没有会话时 401，且不请求上游', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const res = await worker.fetch(
      postGenerate({ domain: 'a.com' }),
      { ...baseEnv, GITHUB_TOKEN: 'gh' },
    )
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('域名非法时 400', async () => {
    stubUpstream()
    const res = await worker.fetch(
      postGenerate({ domain: '///' }, await sessionCookie()),
      { ...baseEnv, GITHUB_TOKEN: 'gh' },
    )
    expect(res.status).toBe(400)
  })

  it('登录后生成并返回 CDN 地址', async () => {
    stubUpstream()
    const res = await worker.fetch(
      postGenerate(
        {
          domain: 'blog.example.com',
          title: '赞助墙',
          github: '',
          width: 800,
          maxSponsors: 10,
          upload: true,
        },
        await sessionCookie(),
      ),
      { ...baseEnv, GITHUB_TOKEN: 'gh' },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { urls: { svg: string }; folder: string; commit: string }
    expect(body.folder).toBe('sponsors/vhxubo/blog.example.com')
    expect(body.urls.svg).toBe(
      'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main/sponsors/vhxubo/blog.example.com/wall.svg',
    )
    expect(body.commit).toBe('sha-1')
  })

  it('绑定 KV 后 30 秒内重复生成返回 429', async () => {
    stubUpstream()
    const store = new Map<string, string>()
    const kv: SponsorWallKV = {
      get: async (key) => store.get(key) ?? null,
      put: async (key, value) => {
        store.set(key, value)
      },
    }
    const env = { ...baseEnv, GITHUB_TOKEN: 'gh', SPONSOR_WALL_KV: kv }
    const cookie = await sessionCookie()
    const payload = { domain: 'blog.example.com', maxSponsors: 5 }

    const first = await worker.fetch(postGenerate(payload, cookie), env)
    expect(first.status).toBe(200)

    const second = await worker.fetch(postGenerate(payload, cookie), env)
    expect(second.status).toBe(429)
  })
})

describe('GET /api/sponsor-wall/walls', () => {
  it('没有会话时 401', async () => {
    const res = await worker.fetch(
      new Request('https://example.com/api/sponsor-wall/walls'),
      { ...baseEnv, GITHUB_TOKEN: 'gh' },
    )
    expect(res.status).toBe(401)
  })

  it('列出目录并读取 meta', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.includes('/contents/sponsors/vhxubo?ref=main')) {
          return jsonResponse([{ name: 'blog.example.com', type: 'dir' }])
        }
        if (input.includes('meta.json')) {
          return jsonResponse({
            encoding: 'base64',
            content: encodeBase64Utf8(
              JSON.stringify({ sponsors: 3, updated_at: '2026-12-09 12:00' }),
            ),
          })
        }
        throw new Error(`unexpected fetch ${input}`)
      }),
    )
    const res = await worker.fetch(
      new Request('https://example.com/api/sponsor-wall/walls', {
        headers: { Cookie: await sessionCookie() },
      }),
      { ...baseEnv, GITHUB_TOKEN: 'gh' },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { walls: Array<{ domain: string; sponsors: number }> }
    expect(body.walls).toHaveLength(1)
    expect(body.walls[0]).toMatchObject({ domain: 'blog.example.com', sponsors: 3 })
  })
})
