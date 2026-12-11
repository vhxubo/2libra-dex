// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from './index'
import { createSessionToken, readSessionToken, verifySessionData } from './session'
import { openTokens, sealTokens } from './tokens'

const env = {
  ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
}

function makeRequest(path: string): Request {
  return new Request(`https://example.com${path}`)
}

interface SseFrame {
  event: string
  data: Record<string, unknown> | null
}

async function readSse(response: Response): Promise<SseFrame[]> {
  const body = await response.text()
  return body
    .split('\n\n')
    .filter((frame) => frame.trim() !== '')
    .map((frame) => {
      let event = 'message'
      let data = ''
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data = line.slice(5).trim()
      }
      return {
        event,
        data: data === '' ? null : (JSON.parse(data) as Record<string, unknown>),
      }
    })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GET /api/badge-icon', () => {
  it('合法 id 时代理 R2 上的 SVG 并附缓存头', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('<svg></svg>', {
          headers: { 'content-type': 'image/svg+xml' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await worker.fetch(makeRequest('/api/badge-icon?id=followers'), env)

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/svg+xml')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await res.text()).toBe('<svg></svg>')
    expect(fetchMock).toHaveBeenCalledWith('https://r2.2libra.com/badge/followers.svg')
  })

  it('size=small 时代理 svg/ 目录下的小图标，与默认大图标路径彼此隔离', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('<svg></svg>', {
          headers: { 'content-type': 'image/svg+xml' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const small = await worker.fetch(
      makeRequest('/api/badge-icon?id=listen_to_me&size=small'),
      env,
    )
    expect(small.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith('https://r2.2libra.com/badge/svg/listen_to_me.svg')

    await worker.fetch(makeRequest('/api/badge-icon?id=listen_to_me&size=large'), env)
    expect(fetchMock).toHaveBeenLastCalledWith('https://r2.2libra.com/badge/listen_to_me.svg')
  })

  it('size 只允许 small|large，其余取值返回 400', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await worker.fetch(makeRequest('/api/badge-icon?id=followers&size=huge'), env)

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('id 缺失或含非法字符返回 400', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const missing = await worker.fetch(makeRequest('/api/badge-icon'), env)
    expect(missing.status).toBe(400)

    const illegal = await worker.fetch(makeRequest('/api/badge-icon?id=../secret'), env)
    expect(illegal.status).toBe(400)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('上游返回非 200 或非 SVG 时返回 502', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    )
    expect((await worker.fetch(makeRequest('/api/badge-icon?id=ghost'), env)).status).toBe(502)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })),
    )
    expect((await worker.fetch(makeRequest('/api/badge-icon?id=followers'), env)).status).toBe(502)
  })

  it('上游请求抛错时返回 502', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down')
      }),
    )

    const res = await worker.fetch(makeRequest('/api/badge-icon?id=followers'), env)

    expect(res.status).toBe(502)
  })
})

const authEnv = {
  ...env,
  OAUTH_CLIENT_ID: 'cid',
  OAUTH_CLIENT_SECRET: 'secret',
  OAUTH_REDIRECT_URI: 'https://example.com/auth/callback',
  AUTH_SESSION_KEY: 'session-secret',
}

const testUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
  is_pro: false,
}

function postExchange(body: unknown): Request {
  return new Request('https://example.com/api/auth/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/auth/exchange', () => {
  it('缺少 PKCE verifier 时返回 400，不请求 2libra', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await worker.fetch(postExchange({ code: 'abc' }), authEnv)

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('verifier 格式非法时返回 400', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await worker.fetch(postExchange({ code: 'abc', code_verifier: 'short' }), authEnv)

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('携带合法 verifier 时用 /v1/me 拉取资料并签发会话', async () => {
    const fetchMock = vi.fn(async (...args: [RequestInfo | URL, RequestInit?]): Promise<Response> => {
      const url = String(args[0])
      if (url.endsWith('/oauth/token')) {
        return Response.json({
          c: 0,
          d: {
            access_token: 'at-1',
            refresh_token: 'rt-1',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'profile',
          },
        })
      }
      if (url.endsWith('/v1/me')) return Response.json({ c: 0, d: testUser })
      throw new Error(`unexpected url: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await worker.fetch(
      postExchange({ code: 'abc', code_verifier: 'a'.repeat(43) }),
      authEnv,
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user: testUser })
    const form = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body))
    expect(form.get('code_verifier')).toBe('a'.repeat(43))
    expect(fetchMock.mock.calls[1][0]).toBe('https://2libra.com/api/v1/me')

    const cookie = res.headers.get('set-cookie') ?? ''
    const sessionToken = cookie.split(';')[0]?.replace('session=', '') ?? ''
    const data = await verifySessionData(sessionToken, authEnv.AUTH_SESSION_KEY)
    expect(data?.tokens).toBeDefined()
    const opened = await openTokens(data?.tokens ?? '', authEnv.AUTH_SESSION_KEY)
    expect(opened?.access_token).toBe('at-1')
    expect(opened?.refresh_token).toBe('rt-1')
  })
})

describe('GET /api/auth/session', () => {
  function sessionRequest(token: string): Request {
    return new Request('https://example.com/api/auth/session', {
      headers: { cookie: `session=${token}` },
    })
  }

  it('令牌未过期时不请求上游，也不轮换 cookie', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'read profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)

    const res = await worker.fetch(sessionRequest(token), authEnv)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user: testUser, scope: 'read profile' })
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('access_token 过期时提前刷新并回写轮换后的 cookie', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          c: 0,
          d: {
            access_token: 'at-2',
            refresh_token: 'rt-2',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'read profile',
          },
        }),
      ),
    )
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: -1,
        scope: 'read profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)

    const res = await worker.fetch(sessionRequest(token), authEnv)

    expect(res.status).toBe(200)
    const cookie = res.headers.get('set-cookie') ?? ''
    const data = await verifySessionData(
      cookie.split(';')[0]?.replace('session=', '') ?? '',
      authEnv.AUTH_SESSION_KEY,
    )
    expect((await openTokens(data?.tokens ?? '', authEnv.AUTH_SESSION_KEY))?.refresh_token).toBe(
      'rt-2',
    )
  })

  it('刷新令牌失效时清除 cookie，不再让页面停留在「已登录」', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ c: 401, m: '刷新令牌已失效' }, { status: 401 })),
    )
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: -1,
        scope: 'read profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)

    const res = await worker.fetch(sessionRequest(token), authEnv)

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({
      user: null,
      code: 'reauthorization_required',
      message: '刷新令牌已失效',
      scope: 'read profile',
    })
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('没有 Cookie 时返回未登录；格式损坏的 Cookie 返回可重新授权的 401', async () => {
    const anonymous = await worker.fetch(makeRequest('/api/auth/session'), authEnv)
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get('set-cookie')).toBeNull()

    const invalid = await worker.fetch(sessionRequest('payload.a'), authEnv)
    expect(invalid.status).toBe(401)
    expect(await invalid.json()).toMatchObject({ code: 'reauthorization_required' })
    expect(invalid.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('恢复会话遇到限流时保留 Cookie，重试成功后保留未轮换的刷新令牌与权限', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ c: 429 }, { status: 429 }))
      .mockResolvedValueOnce(Response.json({
        c: 0,
        d: { access_token: 'at-2', token_type: 'Bearer', expires_in: 3600 },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens({
      access_token: 'at-1',
      refresh_token: 'rt-1',
      token_type: 'Bearer',
      expires_in: -1,
      scope: 'read profile read:economy read:me',
    }, authEnv.AUTH_SESSION_KEY)
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)

    const unavailable = await worker.fetch(sessionRequest(token), authEnv)
    expect(unavailable.status).toBe(502)
    expect(unavailable.headers.get('set-cookie')).toBeNull()

    const recovered = await worker.fetch(sessionRequest(token), authEnv)
    expect(recovered.status).toBe(200)
    expect(await recovered.json()).toMatchObject({ scope: 'read profile read:economy read:me' })
    const rotatedToken = readSessionToken(recovered.headers.get('set-cookie')) ?? ''
    const session = await verifySessionData(rotatedToken, authEnv.AUTH_SESSION_KEY)
    expect(await openTokens(session?.tokens ?? '', authEnv.AUTH_SESSION_KEY)).toMatchObject({
      access_token: 'at-2',
      refresh_token: 'rt-1',
    })
    expect((await worker.fetch(sessionRequest(rotatedToken), authEnv)).status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('GET /api/auth/user-progress', () => {
  it('未登录返回 401', async () => {
    const res = await worker.fetch(makeRequest('/api/auth/user-progress'), authEnv)
    expect(res.status).toBe(401)
  })

  it('旧会话缺少令牌快照时要求重新登录，而不是匿名读个人介绍', async () => {
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY)
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })
    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ message: '会话缺少 2libra 授权信息，请重新登录' })
  })

  it('登录后携带 Bearer 令牌直连 about 接口取个人常量', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        expect(String(input)).toBe('https://2libra.com/api/v1/users/jimmy/about')
        expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer at-1')
        return Response.json({
          c: 0,
          d: {
            achievement_count: { level: '10', exp: '13793' },
            constantsLabel: { level: '等级', exp: '经验值' },
          },
        })
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })

    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      username: 'jimmy',
      metrics: [
        { key: 'level', label: '等级', value: 10 },
        { key: 'exp', label: '经验值', value: 13793 },
      ],
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('令牌 401 时刷新并重试，回写轮换后的会话 cookie', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input)
        if (url.endsWith('/about')) {
          const authorization = (init?.headers as Record<string, string>).Authorization
          if (authorization === 'Bearer at-1') return new Response(null, { status: 401 })
          expect(authorization).toBe('Bearer at-2')
          return Response.json({
            c: 0,
            d: {
              achievement_count: { level: '10' },
              constantsLabel: { level: '等级' },
            },
          })
        }
        if (url.endsWith('/oauth/token')) {
          return Response.json({
            c: 0,
            d: {
              access_token: 'at-2',
              refresh_token: 'rt-2',
              token_type: 'Bearer',
              expires_in: 3600,
              scope: 'profile',
            },
          })
        }
        throw new Error(`unexpected url: ${url}`)
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })

    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      username: 'jimmy',
      metrics: [{ key: 'level', label: '等级', value: 10 }],
    })
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('session=')
    const sessionToken = cookie.split(';')[0]?.replace('session=', '') ?? ''
    const data = await verifySessionData(sessionToken, authEnv.AUTH_SESSION_KEY)
    const opened = await openTokens(data?.tokens ?? '', authEnv.AUTH_SESSION_KEY)
    expect(opened?.refresh_token).toBe('rt-2')
  })

  it('刷新令牌失效时清除会话 cookie，避免前端一直显示已登录却拿到 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ c: 401, m: '刷新令牌已失效' }, { status: 401 })),
    )
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: -1,
        scope: 'read profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })

    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('令牌缺少 read scope 时降级匿名读公开介绍，不把 403 当成上游故障', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        if (init?.headers !== undefined) {
          return Response.json(
            { c: 403, code: 'insufficient_scope', m: '缺少权限范围：read', d: null },
            { status: 403 },
          )
        }
        return Response.json({
          c: 0,
          d: {
            achievement_count: { level: '10' },
            constantsLabel: { level: '等级' },
          },
        })
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })

    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      username: 'jimmy',
      metrics: [{ key: 'level', label: '等级', value: 10 }],
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][1]?.headers).toBeUndefined()
  })

  it('缺少 read scope 且介绍不公开时要求重新登录，而不是报上游不可用', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
        init?.headers !== undefined
          ? Response.json(
              { c: 403, code: 'insufficient_scope', m: '缺少权限范围：read', d: null },
              { status: 403 },
            )
          : Response.json(
              { c: 404, code: 'not_found', m: '资源不存在', d: null },
              { status: 404 },
            ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })

    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ message: '2libra 授权缺少读取权限，请重新登录' })
  })

  it('令牌密文解不开时要求重新登录，不静默退回匿名', async () => {
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, 'broken.cipher')
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })

    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ message: '会话授权信息已失效，请重新登录' })
  })

  it('上游限流时把具体原因透出给前端', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (): Promise<Response> =>
          Response.json(
            { c: 429, code: 'rate_limited', m: '请求过于频繁', d: null },
            { status: 429 },
          ),
      ),
    )
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'read profile',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = new Request('https://example.com/api/auth/user-progress', {
      headers: { cookie: `session=${token}` },
    })

    const res = await worker.fetch(request, authEnv)

    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ message: '2libra 接口调用过于频繁，请稍后重试' })
  })
})

describe('GET /api/auth/reward-stats', () => {
  async function sessionRequest(path: string, token: string): Promise<Request> {
    return new Request(`https://example.com${path}`, {
      headers: { cookie: `session=${token}` },
    })
  }

  async function sealedSession(scope = 'read profile read:economy') {
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope,
      },
      authEnv.AUTH_SESSION_KEY,
    )
    return createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
  }

  it('未登录返回 401', async () => {
    const res = await worker.fetch(makeRequest('/api/auth/reward-stats'), authEnv)
    expect(res.status).toBe(401)
  })

  it('page 参数非法时直接返回 400，不请求上游', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const token = await sealedSession()

    const res = await worker.fetch(await sessionRequest('/api/auth/reward-stats?page=0', token), authEnv)

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('带令牌代理金币流水并返回聚合结果', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        expect(String(input)).toBe(
          'https://2libra.com/api/v1/me/coins/transactions?reason=send_reward&page=1',
        )
        expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer at-1')
        return Response.json({
          c: 0,
          d: {
            items: [
              {
                id: 'tx-1',
                amount: -80,
                reason: 'send_reward',
                relate_title: '帖子 A',
                relate_path: '/post/dev/abc',
                relate_comment: null,
                created_at: '2026-11-11T02:14:33.000Z',
                from_user: null,
              },
            ],
            total: 1,
            page: 1,
            limit: 50,
            total_pages: 1,
          },
        })
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    const token = await sealedSession()

    const res = await worker.fetch(await sessionRequest('/api/auth/reward-stats', token), authEnv)

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body).toMatchObject({
      username: 'jimmy',
      page: 1,
      nextPage: null,
      totalCount: 1,
      scannedCount: 1,
      scannedCoins: 80,
      topRecipients: [],
    })
  })

  it('缺少 read:economy 时返回 403 与所需 scope，前端据此引导重新授权', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { c: 403, code: 'insufficient_scope', m: '缺少权限范围：read:economy', d: null },
          { status: 403 },
        ),
      ),
    )
    const token = await sealedSession('read profile')

    const res = await worker.fetch(await sessionRequest('/api/auth/reward-stats', token), authEnv)

    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({
      code: 'insufficient_scope',
      required_scope: 'read:economy',
    })
  })

  it('上游 401 时刷新令牌后重试，并回写轮换后的 cookie', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input)
        if (url.includes('/me/coins/transactions')) {
          const authorization = (init?.headers as Record<string, string>).Authorization
          if (authorization === 'Bearer at-1') return new Response(null, { status: 401 })
          expect(authorization).toBe('Bearer at-2')
          return Response.json({
            c: 0,
            d: { items: [], total: 0, page: 1, limit: 50, total_pages: 0 },
          })
        }
        if (url.endsWith('/oauth/token')) {
          return Response.json({
            c: 0,
            d: {
              access_token: 'at-2',
              refresh_token: 'rt-2',
              token_type: 'Bearer',
              expires_in: 3600,
              scope: 'read profile read:economy',
            },
          })
        }
        throw new Error(`unexpected url: ${url}`)
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    const token = await sealedSession()

    const res = await worker.fetch(await sessionRequest('/api/auth/reward-stats', token), authEnv)

    expect(res.status).toBe(200)
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('session=')
    const data = await verifySessionData(
      cookie.split(';')[0]?.replace('session=', '') ?? '',
      authEnv.AUTH_SESSION_KEY,
    )
    expect((await openTokens(data?.tokens ?? '', authEnv.AUTH_SESSION_KEY))?.refresh_token).toBe('rt-2')
  })

  it('type/emoji 参数非法时返回 400，不请求上游', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const token = await sealedSession()

    const badType = await worker.fetch(
      await sessionRequest('/api/auth/activity-stats?type=reaction', token),
      authEnv,
    )
    expect(badType.status).toBe(400)

    const badEmoji = await worker.fetch(
      await sessionRequest('/api/auth/activity-stats?type=reaction-out&emoji=heart_eyes', token),
      authEnv,
    )
    expect(badEmoji.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('activity-stats 按 type 选 reason，并把表情筛选透传给聚合', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL): Promise<Response> => {
        expect(String(input)).toBe(
          'https://2libra.com/api/v1/me/coins/transactions?reason=send_reaction&page=1',
        )
        return Response.json({
          c: 0,
          d: {
            items: [
              {
                id: 'tx-1',
                amount: -2,
                reason: 'send_reaction',
                relate_title: '帖子 A',
                relate_path: '/post/dev/abc',
                relate_comment: null,
                emoji: '❤️',
                created_at: '2026-11-11T02:14:33.000Z',
                from_user: null,
              },
              {
                id: 'tx-2',
                amount: -2,
                reason: 'send_reaction',
                relate_title: '帖子 B',
                relate_path: '/post/dev/def',
                relate_comment: null,
                emoji: '👍',
                created_at: '2026-11-12T02:14:33.000Z',
                from_user: null,
              },
            ],
            total: 2,
            page: 1,
            limit: 50,
            total_pages: 1,
          },
        })
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    const token = await sealedSession()

    const res = await worker.fetch(
      await sessionRequest('/api/auth/activity-stats?type=reaction-out&emoji=heart', token),
      authEnv,
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      username: 'jimmy',
      type: 'reaction_out',
      totalCount: 2,
      scannedCount: 1,
      scannedCoins: 2,
      byEmoji: [
        { kind: 'heart', emoji: null, count: 1 },
        { kind: 'link', emoji: null, count: 1 },
      ],
      topRecipients: [],
    })
  })

  it('type=reward-in 改读打赏通知，并带回打赏人与头像', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      expect(String(input)).toBe(
        'https://2libra.com/api/v1/me/notifications?page=1&limit=50&type=get_reward',
      )
      return Response.json({
        c: 0,
        d: {
          list: [
            {
              id: 'nt-1',
              type: 'get_reward',
              created_at: '2026-11-11T02:14:33.000Z',
              from_user: {
                id: 'u2',
                username: 'alice',
                avatar_url: 'https://r2.2libra.com/avatars/aa/alice.webp',
              },
              payload: { amount: 30, postTitle: '帖子 A', path: '/post/dev/abc' },
            },
          ],
          total: 1,
          page: 1,
          limit: 50,
          total_pages: 1,
        },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const token = await sealedSession()

    const res = await worker.fetch(
      await sessionRequest('/api/auth/activity-stats?type=reward-in', token),
      authEnv,
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      type: 'reward_in',
      totalCount: 1,
      scannedCoins: 30,
      topRecipients: [
        {
          username: 'alice',
          coins: 30,
          count: 1,
          avatarUrl: 'https://r2.2libra.com/avatars/aa/alice.webp',
        },
      ],
    })
  })
})

describe('GET /api/auth/report', () => {
  it('未登录返回 401', async () => {
    const res = await worker.fetch(makeRequest('/api/auth/report'), authEnv)
    expect(res.status).toBe(401)
  })

  it('缺少 read:me 时返回 403 insufficient_scope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input)
        if (url.includes('/me/notifications')) {
          return new Response(JSON.stringify({ c: 1, code: 'insufficient_scope' }), { status: 403 })
        }
        if (url.endsWith('/users/jimmy')) {
          return Response.json({ c: 0, d: { username: 'jimmy', level: 4 } })
        }
        return Response.json({ c: 0, d: [] })
      }),
    )
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile read',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const res = await worker.fetch(
      new Request('https://example.com/api/auth/report', {
        headers: { cookie: `session=${token}` },
      }),
      authEnv,
    )

    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({
      code: 'insufficient_scope',
      required_scope: 'read:me',
    })
  })

  it('同一天只生成一次：第二次请求直接复用 KV 缓存', async () => {
    const store = new Map<string, string>()
    const kvEnv = {
      ...authEnv,
      SPONSOR_WALL_KV: {
        get: async (key: string) => store.get(key) ?? null,
        put: async (key: string, value: string) => {
          store.set(key, value)
        },
      },
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input)
      if (url.endsWith('/users/jimmy')) {
        return Response.json({
          c: 0,
          d: { username: 'jimmy', level: 4, follower_count: 50, home_view: 1000 },
        })
      }
      return Response.json({ c: 0, d: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile read read:me read:economy',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const reportRequest = () =>
      new Request('https://example.com/api/auth/report', {
        headers: { cookie: `session=${token}` },
      })

    const first = await worker.fetch(reportRequest(), kvEnv)
    expect(first.status).toBe(200)
    expect(first.headers.get('x-report-cache')).toBe('miss')
    const firstBody = await first.json()
    const callsAfterFirst = fetchMock.mock.calls.length
    expect(callsAfterFirst).toBeGreaterThan(0)
    expect([...store.keys()].some((key) => key.startsWith('report:day:v4:jimmy:'))).toBe(true)

    const second = await worker.fetch(reportRequest(), kvEnv)
    expect(second.status).toBe(200)
    expect(second.headers.get('x-report-cache')).toBe('hit')
    // 命中缓存后不再打上游，内容与第一次完全一致
    expect(fetchMock.mock.calls).toHaveLength(callsAfterFirst)
    expect(await second.json()).toEqual(firstBody)
  })

  it('健康报告即使带 force=1 也直接复用缓存，不重复打上游', async () => {
    const store = new Map<string, string>()
    const kvEnv = {
      ...authEnv,
      SPONSOR_WALL_KV: {
        get: async (key: string) => store.get(key) ?? null,
        put: async (key: string, value: string) => {
          store.set(key, value)
        },
      },
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input)
      if (url.endsWith('/users/jimmy')) {
        return Response.json({ c: 0, d: { username: 'jimmy', level: 4 } })
      }
      return Response.json({ c: 0, d: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile read read:me read:economy',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = (path: string) =>
      new Request(`https://example.com${path}`, {
        headers: { cookie: `session=${token}` },
      })

    const first = await worker.fetch(request('/api/auth/report'), kvEnv)
    expect(first.headers.get('x-report-cache')).toBe('miss')
    const firstBody = await first.json()
    expect(firstBody).toMatchObject({ degraded: false })
    const callsAfterFirst = fetchMock.mock.calls.length

    const forced = await worker.fetch(request('/api/auth/report?force=1'), kvEnv)
    expect(forced.headers.get('x-report-cache')).toBe('hit')
    expect(fetchMock.mock.calls).toHaveLength(callsAfterFirst)
    expect(await forced.json()).toEqual(firstBody)
  })

  it('降级报告带 force=1 才重算并覆盖缓存，修好后不再显示降级', async () => {
    const store = new Map<string, string>()
    const kvEnv = {
      ...authEnv,
      SPONSOR_WALL_KV: {
        get: async (key: string) => store.get(key) ?? null,
        put: async (key: string, value: string) => {
          store.set(key, value)
        },
      },
    }
    let notificationsFailing = true
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input)
      if (url.includes('/me/notifications') && notificationsFailing) {
        return Response.json({ c: 1, m: 'boom' }, { status: 500 })
      }
      if (url.endsWith('/users/jimmy')) {
        return Response.json({ c: 0, d: { username: 'jimmy', level: 4 } })
      }
      return Response.json({ c: 0, d: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile read read:me read:economy',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const request = (path: string) =>
      new Request(`https://example.com${path}`, {
        headers: { cookie: `session=${token}` },
      })

    const first = await worker.fetch(request('/api/auth/report'), kvEnv)
    expect(first.headers.get('x-report-cache')).toBe('miss')
    expect(await first.json()).toMatchObject({ degraded: true })
    const callsAfterFirst = fetchMock.mock.calls.length

    const cached = await worker.fetch(request('/api/auth/report'), kvEnv)
    expect(cached.headers.get('x-report-cache')).toBe('hit')
    expect(fetchMock.mock.calls).toHaveLength(callsAfterFirst)

    notificationsFailing = false
    const forced = await worker.fetch(request('/api/auth/report?force=1'), kvEnv)
    expect(forced.headers.get('x-report-cache')).toBe('miss')
    const regenerated = await forced.json()
    expect(regenerated).toMatchObject({ degraded: false })
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFirst)

    const after = await worker.fetch(request('/api/auth/report'), kvEnv)
    expect(after.headers.get('x-report-cache')).toBe('hit')
    expect(await after.json()).toEqual(regenerated)
  })

  it('stream 端点边抓边推 progress，最终推 done；命中缓存直接推完整报告', async () => {
    const store = new Map<string, string>()
    const kvEnv = {
      ...authEnv,
      SPONSOR_WALL_KV: {
        get: async (key: string) => store.get(key) ?? null,
        put: async (key: string, value: string) => {
          store.set(key, value)
        },
      },
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input)
      if (url.endsWith('/users/jimmy')) {
        return Response.json({ c: 0, d: { username: 'jimmy', level: 4 } })
      }
      return Response.json({ c: 0, d: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile read read:me read:economy',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const streamRequest = () =>
      new Request('https://example.com/api/auth/report/stream', {
        headers: { cookie: `session=${token}` },
      })

    const first = await worker.fetch(streamRequest(), kvEnv)
    expect(first.status).toBe(200)
    expect(first.headers.get('content-type')).toContain('text/event-stream')
    expect(first.headers.get('x-report-cache')).toBe('miss')
    const events = await readSse(first)
    expect(events.some((event) => event.event === 'progress')).toBe(true)
    expect(
      events.some(
        (event) => event.event === 'progress' && event.data?.stage === 'notifications',
      ),
    ).toBe(true)
    const done = events.find((event) => event.event === 'done')
    expect(done?.data).toMatchObject({ cache: 'miss' })
    expect(done?.data?.report).toMatchObject({ username: 'jimmy' })
    const callsAfterFirst = fetchMock.mock.calls.length

    const second = await worker.fetch(streamRequest(), kvEnv)
    expect(second.headers.get('x-report-cache')).toBe('hit')
    const secondEvents = await readSse(second)
    expect(secondEvents.map((event) => event.event)).toEqual(['done'])
    expect(secondEvents[0]?.data).toMatchObject({ cache: 'hit' })
    expect(fetchMock.mock.calls).toHaveLength(callsAfterFirst)
  })

  it('stream 端点认证失败仍是 HTTP 错误，scope 不足走 error 事件', async () => {
    const anonymous = await worker.fetch(makeRequest('/api/auth/report/stream'), authEnv)
    expect(anonymous.status).toBe(401)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input)
        if (url.includes('/me/notifications')) {
          return new Response(JSON.stringify({ c: 1, code: 'insufficient_scope' }), { status: 403 })
        }
        if (url.endsWith('/users/jimmy')) {
          return Response.json({ c: 0, d: { username: 'jimmy', level: 4 } })
        }
        return Response.json({ c: 0, d: [] })
      }),
    )
    const sealed = await sealTokens(
      {
        access_token: 'at-1',
        refresh_token: 'rt-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'profile read',
      },
      authEnv.AUTH_SESSION_KEY,
    )
    const token = await createSessionToken(testUser, authEnv.AUTH_SESSION_KEY, sealed)
    const res = await worker.fetch(
      new Request('https://example.com/api/auth/report/stream', {
        headers: { cookie: `session=${token}` },
      }),
      authEnv,
    )
    expect(res.status).toBe(200)
    const error = (await readSse(res)).find((event) => event.event === 'error')
    expect(error?.data).toMatchObject({
      code: 'insufficient_scope',
      required_scope: 'read:me',
    })
  })
})
