// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../index'
import { createSessionToken } from '../session'
import { sealTokens } from '../tokens'
import type { SponsorWallKV } from './config'
import { latestKey } from './paths'
import { signTicket } from './ticket'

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

/** 只带 PNG 头的最小合法图片（8 字节魔数），老客户端上传用。 */
const PNG_BASE64 = 'iVBORw0KGgo='
/** 带 IHDR 的 PNG：稳定地址需要从中读尺寸才能包主题 SVG。 */
function pngWithSize(width: number, height: number): string {
  const bytes = new Uint8Array(29)
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  signature.forEach((value, index) => {
    bytes[index] = value
  })
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set([73, 72, 68, 82], 12) // IHDR
  view.setUint32(16, width)
  view.setUint32(20, height)
  return btoa(String.fromCharCode(...bytes))
}
const PNG_BASE64_SIZED = pngWithSize(1600, 480)
const DARK_IMAGE_URL = 'https://r2.2libra.com/public/abc-dark.png'
const IMAGE_URL = 'https://r2.2libra.com/public/abc.png'
const UPLOAD_ENDPOINT = 'https://2libra.com/api/v1/upload/image'

/** 2libra 图床的成功响应：`c: 0` + `d.image_key/image_url`。 */
function uploaded(url: string, key = 'key'): Response {
  return jsonResponse({ c: 0, m: '请求成功', d: { image_key: key, image_url: url } }, 201)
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
      scope: 'read profile read:me',
    },
    SECRET,
  )
  return `session=${await createSessionToken(user, SECRET, sealed)}`
}

function post(path: string, body: unknown, cookie?: string): Request {
  return new Request(`https://example.com${path}`, {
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
    vi.fn(async (input: string) => {
      if (input.includes('/me/notifications')) {
        return jsonResponse({
          c: 0,
          d: {
            list: [
              {
                id: 't1',
                type: 'get_reward',
                created_at: '2026-12-01T00:00:00.000Z',
                from_user: { id: 'u1', username: 'alice', avatar_url: null },
                payload: { amount: 120, rewardType: 'post' },
              },
            ],
            total: 1,
            total_pages: 1,
          },
        })
      }
      throw new Error(`unexpected fetch ${input}`)
    }),
  )
}

/** 生成时服务端签的凭据；上传端必须带上同一张。 */
function ticketFor(username = 'vhxubo'): Promise<string> {
  return signTicket(SECRET, { username, updatedAt: '2026-12-09 12:00', sponsors: 3 })
}

function memoryKv(): SponsorWallKV & { store: Map<string, string> } {
  const store = new Map<string, string>()
  return {
    store,
    get: async (key) => store.get(key) ?? null,
    put: async (key, value) => {
      store.set(key, value)
    },
    list: async ({ prefix = '', limit = 100, cursor } = {}) => {
      const keys = [...store.keys()]
        .filter((key) => key.startsWith(prefix))
        .sort()
        .slice(Number(cursor ?? 0), Number(cursor ?? 0) + limit)
      const next = Number(cursor ?? 0) + keys.length
      return {
        keys: keys.map((name) => ({ name })),
        list_complete: next >= [...store.keys()].filter((key) => key.startsWith(prefix)).length,
        ...(next < [...store.keys()].filter((key) => key.startsWith(prefix)).length
          ? { cursor: String(next) }
          : {}),
      }
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GET /api/sponsor-wall/config', () => {
  it('登录可用即可上传（不再依赖服务端图床密钥）', async () => {
    const res = await worker.fetch(
      new Request('https://example.com/api/sponsor-wall/config'),
      baseEnv,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      enabled: true,
      uploadEnabled: true,
      width: 800,
      maxSponsors: 60,
      pageUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall',
    })
  })

  it('没配登录会话密钥时生成与上传都不可用', async () => {
    const res = await worker.fetch(new Request('https://example.com/api/sponsor-wall/config'), {
      ...baseEnv,
      AUTH_SESSION_KEY: undefined,
    })
    expect(await res.json()).toMatchObject({ enabled: false, uploadEnabled: false })
  })
})

describe('GET /api/sponsor-wall/gallery', () => {
  const gallery = (): Request => new Request('https://example.com/api/sponsor-wall/gallery')

  it('没绑 KV 时返回空列表（还没人上传）', async () => {
    const res = await worker.fetch(gallery(), baseEnv)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ count: 0, walls: [] })
    expect(res.headers.get('cache-control')).toContain('max-age=60')
  })

  it('列出所有已上传的墙，按更新时间倒序，只回公开字段', async () => {
    const kv = memoryKv()
    kv.store.set(
      latestKey('alice'),
      JSON.stringify({
        url: IMAGE_URL,
        thumb: 'https://pic.mxpy.cn/a-thumb.png',
        deleteUrl: 'https://pic.mxpy.cn/a-del.php',
        updatedAt: '2026-12-08 10:00',
        sponsors: 12,
      }),
    )
    kv.store.set(
      latestKey('bob'),
      JSON.stringify({
        url: 'https://pic.mxpy.cn/bob.png',
        updatedAt: '2026-12-09 12:00',
        sponsors: 3,
      }),
    )
    // 冷却键不能混进画廊
    kv.store.set('wall:cooldown:publish:me', String(Date.now()))
    // 坏数据不能让整页失败
    kv.store.set(latestKey('broken'), '{not json')

    const res = await worker.fetch(gallery(), { ...baseEnv, SPONSOR_WALL_KV: kv })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      count: 2,
      walls: [
        {
          username: 'bob',
          thumb: null,
          stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/bob.svg',
          sponsors: 3,
          updatedAt: '2026-12-09 12:00',
        },
        {
          username: 'alice',
          thumb: 'https://pic.mxpy.cn/a-thumb.png',
          stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/alice.svg',
          sponsors: 12,
          updatedAt: '2026-12-08 10:00',
        },
      ],
    })
  })

  it('不需要登录，分页扫完所有页', async () => {
    const kv = memoryKv()
    for (let index = 0; index < 5; index += 1) {
      kv.store.set(
        latestKey(`user${index}`),
        JSON.stringify({
          url: `https://pic.mxpy.cn/u${index}.png`,
          updatedAt: `2026-12-0${index + 1} 12:00`,
          sponsors: index,
        }),
      )
    }
    // 把页大小压到 2，确保走多次 cursor
    const smallPageKv = {
      ...kv,
      list: async (options: { prefix?: string; limit?: number; cursor?: string } = {}) =>
        kv.list!({ ...options, limit: 2 }),
    }
    const res = await worker.fetch(gallery(), {
      ...baseEnv,
      SPONSOR_WALL_KV: smallPageKv,
    })
    expect((await res.json()) as { count: number }).toMatchObject({ count: 5 })
  })
})

describe('GET /api/sponsor-wall/mine', () => {
  const mine = (cookie?: string): Request =>
    new Request('https://example.com/api/sponsor-wall/mine', {
      headers: cookie === undefined ? {} : { Cookie: cookie },
    })

  it('没登录时 401', async () => {
    const res = await worker.fetch(mine(), baseEnv)
    expect(res.status).toBe(401)
  })

  it('没有记录时返回 wall:null，页面继续走空态', async () => {
    const res = await worker.fetch(mine(await sessionCookie()), baseEnv)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ wall: null })

    const withKv = await worker.fetch(mine(await sessionCookie()), {
      ...baseEnv,
      SPONSOR_WALL_KV: memoryKv(),
    })
    expect(await withKv.json()).toEqual({ wall: null })
  })

  it('按当前用户名返回已发布的那张与稳定地址', async () => {
    const kv = memoryKv()
    kv.store.set(
      latestKey('vhxubo'),
      JSON.stringify({
        url: IMAGE_URL,
        thumb: 'https://pic.mxpy.cn/thumb.png',
        deleteUrl: 'https://pic.mxpy.cn/del.php?hash=x',
        darkUrl: DARK_IMAGE_URL,
        darkThumb: null,
        darkDeleteUrl: null,
        updatedAt: '2026-12-09 12:00',
        sponsors: 3,
      }),
    )
    kv.store.set(
      latestKey('someone-else'),
      JSON.stringify({ url: 'https://example.com/other.png', updatedAt: '2026-12-09 13:00' }),
    )

    const res = await worker.fetch(mine(await sessionCookie()), {
      ...baseEnv,
      SPONSOR_WALL_KV: kv,
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      wall: {
        url: IMAGE_URL,
        thumb: 'https://pic.mxpy.cn/thumb.png',
        darkUrl: DARK_IMAGE_URL,
        updatedAt: '2026-12-09 12:00',
        sponsors: 3,
        stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/vhxubo.svg',
        stablePath: '/sponsor-wall/image/vhxubo.svg',
      },
    })
  })
})

describe('POST /api/sponsor-wall/generate', () => {
  it('返回 SVG 与固定页脚，不请求图床', async () => {
    stubUpstream()
    const res = await worker.fetch(
      post('/api/sponsor-wall/generate', {}, await sessionCookie()),
      baseEnv,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      username: string
      svg: string
      sponsors: number
      footerUrl: string
      updatedAt: string
      ticket: string
    }
    expect(body.username).toBe('vhxubo')
    expect(body.sponsors).toBe(1)
    expect(body.footerUrl).toBe('https://2libra-dex.vhxubo.com/sponsor-wall')
    expect(body.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    expect(body.svg).toContain('<svg')
    expect(body.svg).toContain('>alice<')
    expect(body.svg).toContain('https://2libra-dex.vhxubo.com/sponsor-wall</text>')
    // 上传凭据由服务端签发，客户端改不了里面的用户名/时间/人数
    expect(body.ticket).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  })

  it('没有会话时 401，且不请求上游', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const res = await worker.fetch(post('/api/sponsor-wall/generate', {}), baseEnv)
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('绑定 KV 后 5 秒内重复生成返回 429', async () => {
    stubUpstream()
    const env = { ...baseEnv, SPONSOR_WALL_KV: memoryKv() }
    const cookie = await sessionCookie()

    expect((await worker.fetch(post('/api/sponsor-wall/generate', {}, cookie), env)).status).toBe(
      200,
    )
    expect((await worker.fetch(post('/api/sponsor-wall/generate', {}, cookie), env)).status).toBe(
      429,
    )
  })
})

describe('POST /api/sponsor-wall/generate/stream', () => {
  /** 把 SSE 流拆成 { event, data } 列表。 */
  async function readEvents(res: Response): Promise<Array<{ event: string; data: Record<string, unknown> }>> {
    const text = await res.text()
    return text
      .split('\n\n')
      .filter((block) => block.trim() !== '')
      .map((block) => {
        const event = block.match(/^event: (.+)$/m)?.[1] ?? ''
        const raw = block.match(/^data: (.+)$/m)?.[1] ?? '{}'
        return { event, data: JSON.parse(raw) as Record<string, unknown> }
      })
  }

  it('依次推送三段 progress，最后 done 带完整结果', async () => {
    stubUpstream()
    const res = await worker.fetch(
      post('/api/sponsor-wall/generate/stream', {}, await sessionCookie()),
      baseEnv,
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    expect(res.headers.get('x-accel-buffering')).toBe('no')

    const events = await readEvents(res)
    expect(events.map((e) => e.event)).toEqual(['progress', 'progress', 'progress', 'done'])
    expect(events.map((e) => e.data.stage)).toEqual(['scan', 'avatars', 'render', undefined])
    const done = events[3]?.data
    expect(done?.username).toBe('vhxubo')
    expect(done?.svg).toContain('<svg')
    expect(done?.footerUrl).toBe('https://2libra-dex.vhxubo.com/sponsor-wall')
    expect(done?.ticket).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  })

  it('没有会话时按普通 401 返回，不开流', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const res = await worker.fetch(post('/api/sponsor-wall/generate/stream', {}), baseEnv)
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('生成中途 502 时流内发 error 事件，带 status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.includes('/me/notifications')) {
          return jsonResponse({ c: 503, m: 'upstream down' }, 503)
        }
        return new Response(null)
      }),
    )
    const res = await worker.fetch(
      post('/api/sponsor-wall/generate/stream', {}, await sessionCookie()),
      baseEnv,
    )
    expect(res.status).toBe(200)
    const events = await readEvents(res)
    const error = events.find((e) => e.event === 'error')
    expect(error?.data.status).toBe(502)
    expect(typeof error?.data.message).toBe('string')
  })
})

describe('POST /api/sponsor-wall/publish', () => {
  it('没有会话时 401', async () => {
    const res = await worker.fetch(
      post('/api/sponsor-wall/publish', { image: PNG_BASE64, ticket: await ticketFor() }),
      baseEnv,
    )
    expect(res.status).toBe(401)
  })

  it('提交 PNG → 转存 2libra 图床 → 写入用户名映射', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === UPLOAD_ENDPOINT) {
          requests.push({ url, init })
          return uploaded(IMAGE_URL, 'abc.png')
        }
        throw new Error(`unexpected fetch ${url}`)
      }),
    )
    const kv = memoryKv()
    const env = { ...baseEnv, SPONSOR_WALL_KV: kv }

    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: PNG_BASE64, ticket: await ticketFor() },
        await sessionCookie(),
      ),
      env,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      url: IMAGE_URL,
      thumb: null,
      updatedAt: '2026-12-09 12:00',
      stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/vhxubo.svg',
      stablePath: '/sponsor-wall/image/vhxubo.svg',
    })

    // 令牌走 Authorization 头（不落进表单）；文件名带用户名
    const headers = requests[0]?.init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer access-token')
    const file = (requests[0]?.init?.body as FormData).get('file') as File
    expect(file.type).toBe('image/png')
    expect(file.name).toBe('sponsor-wall-vhxubo-202612091200.png')

    expect(JSON.parse(kv.store.get('wall:latest:v1:vhxubo') ?? '{}')).toMatchObject({
      url: IMAGE_URL,
      thumb: null,
      deleteUrl: null,
      updatedAt: '2026-12-09 12:00',
      sponsors: 3,
    })
  })

  it('同一版连传会被冷却挡住，重新生成后立刻能再传', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => uploaded(IMAGE_URL)),
    )
    const kv = memoryKv()
    const env = { ...baseEnv, SPONSOR_WALL_KV: kv }
    const cookie = await sessionCookie()
    const first = await ticketFor()
    // 重新生成会签一张新凭据（时间不同 → 指纹不同）
    const second = await signTicket(SECRET, {
      username: 'vhxubo',
      updatedAt: '2026-12-09 12:05',
      sponsors: 4,
    })

    const initial = await worker.fetch(
      post('/api/sponsor-wall/publish', { image: PNG_BASE64, ticket: first }, cookie),
      env,
    )
    expect(initial.status).toBe(200)

    // 手滑连点同一版：冷却挡住
    const duplicated = await worker.fetch(
      post('/api/sponsor-wall/publish', { image: PNG_BASE64, ticket: first }, cookie),
      env,
    )
    expect(duplicated.status).toBe(429)

    // 「重新生成 → 上传更新链接」不该被上一版的冷却牵连
    const updated = await worker.fetch(
      post('/api/sponsor-wall/publish', { image: PNG_BASE64, ticket: second }, cookie),
      env,
    )
    expect(updated.status).toBe(200)
    expect(JSON.parse(kv.store.get(latestKey('vhxubo')) ?? '{}')).toMatchObject({
      updatedAt: '2026-12-09 12:05',
      sponsors: 4,
    })
  })

  it('提交浅/深两张 PNG → 图床各存一张 → KV 记录两个地址', async () => {
    const formBodies: FormData[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === UPLOAD_ENDPOINT) {
          formBodies.push(init?.body as FormData)
          return uploaded(formBodies.length === 1 ? IMAGE_URL : DARK_IMAGE_URL)
        }
        throw new Error(`unexpected fetch ${url}`)
      }),
    )
    const kv = memoryKv()
    const env = { ...baseEnv, SPONSOR_WALL_KV: kv }

    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: PNG_BASE64_SIZED, darkImage: PNG_BASE64_SIZED, ticket: await ticketFor() },
        await sessionCookie(),
      ),
      env,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      url: IMAGE_URL,
      darkUrl: DARK_IMAGE_URL,
      stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/vhxubo.svg',
    })
    expect(formBodies).toHaveLength(2)
    expect((formBodies[0]?.get('file') as File).name).toBe(
      'sponsor-wall-vhxubo-202612091200-light.png',
    )
    expect((formBodies[1]?.get('file') as File).name).toBe(
      'sponsor-wall-vhxubo-202612091200-dark.png',
    )
    expect(JSON.parse(kv.store.get('wall:latest:v1:vhxubo') ?? '{}')).toMatchObject({
      url: IMAGE_URL,
      darkUrl: DARK_IMAGE_URL,
    })
  })

  it('没绑 KV 时仍上传，但稳定地址回 null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => uploaded(IMAGE_URL)),
    )
    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: PNG_BASE64, ticket: await ticketFor() },
        await sessionCookie(),
      ),
      baseEnv,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ url: IMAGE_URL, stableUrl: null, stablePath: null })
  })

  it('不是 PNG 就拒绝，且不请求图床', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: btoa('not a png at all') },
        await sessionCookie(),
      ),
      baseEnv,
    )
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('缺少 upload scope 时 403，并告诉前端要重新授权', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { c: 403, m: 'insufficient scope', code: 'insufficient_scope', required_scope: 'upload' },
          403,
        ),
      ),
    )
    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: PNG_BASE64, ticket: await ticketFor() },
        await sessionCookie(),
      ),
      baseEnv,
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      message: '2libra 授权缺少上传图片的权限，请重新授权',
      code: 'insufficient_scope',
      required_scope: 'upload',
    })
  })

  it('当天配额用完时原样回 429', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ c: 429, m: 'rate limited', code: 'rate_limited' }, 429),
      ),
    )
    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: PNG_BASE64, ticket: await ticketFor() },
        await sessionCookie(),
      ),
      baseEnv,
    )
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({
      message: '今天的上传配额用完了（每人每天 20 张），请明天再试',
    })
  })

  it('图床 500 时按上游不可用回 502', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ c: 500, m: 'internal' }, 500)),
    )
    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: PNG_BASE64, ticket: await ticketFor() },
        await sessionCookie(),
      ),
      baseEnv,
    )
    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({
      message: '2libra 图床暂时不可用（HTTP 500），请稍后重试',
    })
  })

  it('凭据与登录账号不一致时 403', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const res = await worker.fetch(
      post(
        '/api/sponsor-wall/publish',
        { image: PNG_BASE64, ticket: await ticketFor('someone-else') },
        await sessionCookie(),
      ),
      baseEnv,
    )
    expect(res.status).toBe(403)
  })

  it('没有凭据时不接受上传', async () => {
    const res = await worker.fetch(
      post('/api/sponsor-wall/publish', { image: PNG_BASE64 }, await sessionCookie()),
      baseEnv,
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ message: '缺少图片内容，请重新生成后再上传' })
  })
})

describe('GET /sponsor-wall/image/<username>.svg', () => {
  it('按用户名代理最新一张图', async () => {
    const kv = memoryKv()
    kv.store.set(
      'wall:latest:v1:vhxubo',
      JSON.stringify({ url: IMAGE_URL, updatedAt: '2026-12-09 12:00', sponsors: 3 }),
    )
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input === IMAGE_URL) {
          return new Response(new Uint8Array([137, 80, 78, 71]), {
            headers: { 'content-type': 'image/png' },
          })
        }
        throw new Error(`unexpected fetch ${input}`)
      }),
    )
    const res = await worker.fetch(
      new Request('https://example.com/sponsor-wall/image/VHXubo.svg'),
      { ...baseEnv, SPONSOR_WALL_KV: kv },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toBe('public, max-age=60')
    expect(res.headers.get('x-wall-updated-at')).toBe('2026-12-09 12:00')
  })

  it('有深浅两张图时返回单链主题 SVG', async () => {
    const kv = memoryKv()
    kv.store.set(
      'wall:latest:v1:vhxubo',
      JSON.stringify({
        url: IMAGE_URL,
        darkUrl: DARK_IMAGE_URL,
        updatedAt: '2026-12-09 12:00',
        sponsors: 3,
      }),
    )
    const bytes = Uint8Array.from(atob(PNG_BASE64_SIZED), (char) => char.charCodeAt(0))
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input === IMAGE_URL || input === DARK_IMAGE_URL) {
          return new Response(bytes, { headers: { 'content-type': 'image/png' } })
        }
        throw new Error(`unexpected fetch ${input}`)
      }),
    )
    const res = await worker.fetch(
      new Request('https://example.com/sponsor-wall/image/vhxubo.svg'),
      { ...baseEnv, SPONSOR_WALL_KV: kv },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8')
    expect(res.headers.get('x-wall-updated-at')).toBe('2026-12-09 12:00')
    const body = await res.text()
    expect(body).toContain('prefers-color-scheme: dark')
    expect(body).toContain('class="theme-light"')
    expect(body).toContain('class="theme-dark"')
    expect(body).toContain('data:image/png;base64,')
  })

  it('任一图床请求还没返回时就开始请求另一张图', async () => {
    const kv = memoryKv()
    kv.store.set('wall:latest:v1:vhxubo', JSON.stringify({ url: IMAGE_URL, darkUrl: DARK_IMAGE_URL }))
    let unblock = () => {}
    const gate = new Promise<void>((resolve) => { unblock = resolve })
    const bytes = Uint8Array.from(atob(PNG_BASE64_SIZED), (char) => char.charCodeAt(0))
    const fetchImage = vi.fn<typeof fetch>(async () => {
      await gate
      return new Response(bytes)
    })
    vi.stubGlobal('fetch', fetchImage)
    const response = worker.fetch(
      new Request('https://example.com/sponsor-wall/image/vhxubo.svg'),
      { ...baseEnv, SPONSOR_WALL_KV: kv },
    )
    try {
      await vi.waitFor(() => {
        expect(fetchImage.mock.calls.map(([url]) => url)).toEqual([IMAGE_URL, DARK_IMAGE_URL])
      })
    } finally {
      unblock()
      await response
    }
    expect((await response).status).toBe(200)
  })

  it('按版本隔离边缘缓存，HEAD 命中时只返回响应头', async () => {
    const kv = memoryKv()
    const updatedAt = '2026-12-09 12:00'
    const putLatest = (url: string) => kv.store.set(
      'wall:latest:v1:vhxubo', JSON.stringify({ url, darkUrl: DARK_IMAGE_URL, updatedAt }),
    )
    putLatest(IMAGE_URL)
    const store = new Map<string, Response>()
    const put = vi.fn(async (key: Request, response: Response) => {
      store.set(key.url, response)
    })
    vi.stubGlobal('caches', { default: {
      match: async (key: Request) => store.get(key.url)?.clone(),
      put,
    } })
    const pending: Promise<unknown>[] = []
    const context = { waitUntil: (task: Promise<unknown>) => pending.push(task) }
    const bytes = Uint8Array.from(atob(PNG_BASE64_SIZED), (char) => char.charCodeAt(0))
    const fetchImage = vi.fn(async () => new Response(bytes, { headers: { 'Content-Type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchImage)
    const request = (query = '', method = 'GET') => worker.fetch(
      new Request(`https://example.com/sponsor-wall/image/vhxubo.svg${query}`, { method }),
      { ...baseEnv, SPONSOR_WALL_KV: kv },
      context,
    )

    const first = await request()
    const svg = await first.text()
    await Promise.all(pending)
    expect(put.mock.calls[0]?.[1].headers.get('Cache-Control')).toBe('public, max-age=86400')
    expect(first.headers.get('Cache-Control')).toBe('public, max-age=60')
    expect(await (await request('?ignored=1')).text()).toBe(svg)
    const head = await request('', 'HEAD')
    expect(head.body).toBeNull()
    expect(head.headers.get('Content-Type')).toBe('image/svg+xml; charset=utf-8')
    expect(head.headers.get('Cache-Control')).toBe('public, max-age=60')
    expect(fetchImage).toHaveBeenCalledTimes(2)
    expect(put).toHaveBeenCalledTimes(1)

    expect((await request('?theme=dark')).headers.get('Content-Type')).toBe('image/png')
    await Promise.all(pending)
    expect((await request('?theme=dark')).headers.get('Content-Type')).toBe('image/png')
    expect(fetchImage).toHaveBeenCalledTimes(3)

    const newUrl = 'https://pic.mxpy.cn/i/2026/12/09/new.png'
    putLatest(newUrl)
    expect((await request()).status).toBe(200)
    expect(fetchImage).toHaveBeenCalledTimes(5)
    expect(fetchImage).toHaveBeenCalledWith(newUrl, expect.anything())
    await Promise.all(pending)

    putLatest(`${newUrl}?failed`)
    fetchImage.mockResolvedValueOnce(new Response(null, { status: 503 }))
    const failed = await request('?theme=light')
    expect(failed.status).toBe(502)
    expect(failed.headers.get('Cache-Control')).toBe('no-store')
    expect(put).toHaveBeenCalledTimes(3)
    expect((await request('?theme=light')).status).toBe(200)
    await Promise.all(pending)
    expect(put).toHaveBeenCalledTimes(4)
  })

  it('没有映射时 404', async () => {
    const res = await worker.fetch(
      new Request('https://example.com/sponsor-wall/image/nobody.svg'),
      { ...baseEnv, SPONSOR_WALL_KV: memoryKv() },
    )
    expect(res.status).toBe(404)
  })

  it.each([
    { theme: 'light', darkUrl: DARK_IMAGE_URL, expectedUrl: IMAGE_URL },
    { theme: 'dark', darkUrl: DARK_IMAGE_URL, expectedUrl: DARK_IMAGE_URL },
    { theme: 'dark', darkUrl: null, expectedUrl: IMAGE_URL },
  ])('按显式主题代理单张 PNG ($theme, $darkUrl)', async ({ theme, darkUrl, expectedUrl }) => {
    const kv = memoryKv()
    kv.store.set(
      'wall:latest:v1:vhxubo',
      JSON.stringify({ url: IMAGE_URL, darkUrl, updatedAt: '2026-12-09 12:00', sponsors: 3 }),
    )
    const fetchImage = vi.fn(async () => new Response('png', {
      headers: { 'Content-Type': 'image/png' },
    }))
    vi.stubGlobal('fetch', fetchImage)
    const res = await worker.fetch(
      new Request(`https://example.com/sponsor-wall/image/vhxubo.svg?theme=${theme}`),
      { ...baseEnv, SPONSOR_WALL_KV: kv },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(await res.text()).toBe('png')
    expect(fetchImage).toHaveBeenCalledExactlyOnceWith(expectedUrl, expect.anything())
  })

  it('路径非法时 404', async () => {
    const res = await worker.fetch(
      new Request('https://example.com/sponsor-wall/image/'),
      { ...baseEnv, SPONSOR_WALL_KV: memoryKv() },
    )
    expect(res.status).toBe(404)
  })
})
