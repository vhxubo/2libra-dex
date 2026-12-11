// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addDays,
  countWords,
  fetchUserReport,
  htmlToText,
  readCachedReport,
  reportCacheKey,
  REPORT_STAGES,
  reportWindow,
  ReportScopeError,
  shanghaiDate,
  writeCachedReport,
  type ReportKV,
  type ReportProgressEvent,
} from './report'

const NOW = Date.parse('2026-12-11T02:00:00.000Z')

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })
}

interface MockRoutes {
  [key: string]: unknown
}

function stubFetch(routes: MockRoutes) {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    for (const [path, body] of Object.entries(routes)) {
      if (url.includes(path)) {
        if (typeof body === 'function') {
          return (body as (url: string) => Response)(url)
        }
        return json(body)
      }
    }
    return json({ c: 1, m: `unexpected ${url}` })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

function baseRoutes(): MockRoutes {
  return {
    '/users/jimmy/about': {
      c: 0,
      d: {
        achievement_count: {
          coins: '1200',
          exp: '900',
          level: '5',
          follower_count: '50',
          following_count: '30',
          post_count: '10',
          comment_count: '100',
          heart_reaction_in: '150',
          link_reaction_in: '50',
          streak: '4',
          max_streak: '9',
        },
        constantsLabel: { level: '等级', coins: '金币' },
      },
    },
    '/users/jimmy/badges': {
      c: 0,
      d: [
        {
          achieved_at: '2026-12-05T01:00:00.000Z',
          badge: { code: 'silicon', name: '硅基认可', icon_url: 'https://x/a.svg', level: 1 },
        },
      ],
    },
    '/users/jimmy/topics': {
      c: 0,
      d: {
        posts: [
          {
            short_id: 'new1',
            title: '新帖',
            content: '你好世界 hello 词云',
            created_at: '2026-12-09T02:00:00.000Z',
            comment_count: 3,
            node: { slug: 'work', name: '职场' },
          },
          {
            short_id: 'old1',
            title: '旧帖',
            content: '旧的',
            created_at: '2026-11-01T02:00:00.000Z',
            comment_count: 1,
            node: { slug: 'life', name: '生活' },
          },
        ],
        total: 2,
        page: 1,
        total_pages: 1,
      },
    },
    '/users/jimmy/replies': {
      c: 0,
      d: {
        items: [
          {
            id: 'c1',
            content_html: '<p>说得好 &amp; 有道理</p>',
            created_at: '2026-12-10T01:00:00.000Z',
            post: { short_id: 'p9', title: '别人的帖子', node: { slug: 'work', name: '职场' } },
          },
          {
            id: 'c0',
            content_html: '很旧的评论',
            created_at: '2026-10-01T01:00:00.000Z',
            post: { short_id: 'p0', title: '旧帖' },
          },
        ],
        total: 2,
        page: 1,
        total_pages: 1,
      },
    },
    '/me/notifications?page=1': {
      c: 0,
      d: {
        list: [
          {
            id: 'n1',
            type: 'reply',
            created_at: '2026-12-09T04:00:00.000Z',
            from_user: { id: 'u2', username: 'alice', avatar_url: 'https://x/a.png' },
            payload: { postTitle: '新帖', commentText: '写得不错' },
          },
          {
            id: 'n2',
            type: 'get_reward',
            created_at: '2026-12-08T04:00:00.000Z',
            from_user: null,
            payload: { amount: 50, alias_username: 'alice', postTitle: '新帖' },
          },
        ],
        total: 3,
        page: 1,
        limit: 50,
        total_pages: 2,
      },
    },
    '/me/notifications?page=2': {
      c: 0,
      d: {
        list: [
          {
            id: 'n0',
            type: 'reply',
            created_at: '2026-11-01T04:00:00.000Z',
            from_user: { id: 'u3', username: 'dave' },
            payload: {},
          },
        ],
        total: 3,
        page: 2,
        limit: 50,
        total_pages: 2,
      },
    },
    '/me/coins/transactions': {
      c: 0,
      d: {
        items: [
          {
            id: 't1',
            amount: -60,
            reason: 'post',
            relate_title: '新帖',
            relate_path: '/post/work/new1',
            relate_comment: '写得不错，点赞支持',
            created_at: '2026-12-09T02:00:00.000Z',
            discount_info: { badge_name: '硅基认可', base_amount: 120 },
          },
          {
            id: 't2',
            amount: -30,
            reason: 'send_reward',
            relate_title: '新帖',
            relate_path: '/post/work/new1',
            created_at: '2026-12-09T03:00:00.000Z',
            reward_user: { id: 'u2', username: 'alice', avatar_url: 'https://x/a.png' },
          },
          {
            id: 't3',
            amount: 100,
            reason: 'receive_reward',
            created_at: '2026-12-10T03:00:00.000Z',
            from_user: { id: 'u4', username: 'bob' },
          },
        ],
        total: 3,
        page: 1,
        total_pages: 1,
      },
    },
    '/me/follows/followers': {
      c: 0,
      d: {
        items: [
          {
            id: 'u2',
            username: 'alice',
            avatar_url: 'https://x/a.png',
            is_following: true,
            followed_at: '2026-12-06T04:00:00.000Z',
          },
        ],
        total: 1,
        page: 1,
        total_pages: 1,
      },
    },
    '/users/jimmy': {
      c: 0,
      d: {
        username: 'jimmy',
        display_name: 'Jimmy',
        level: 5,
        follower_count: 50,
        following_count: 30,
        post_count: 10,
        comment_count: 100,
        home_view: 1000,
        equipped_badges: [{ badge: { name: '硅基认可', icon_url: 'https://x/a.svg' } }],
      },
    },
  }
}

function memoryKv(initial: Record<string, string> = {}): ReportKV & { store: Map<string, string> } {
  const store = new Map(Object.entries(initial))
  return {
    store,
    async get(key) {
      return store.get(key) ?? null
    },
    async put(key, value) {
      store.set(key, value)
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('countWords', () => {
  it('中文按字、西文按词，去掉图片、链接地址与表情短码', () => {
    expect(countWords('你好世界')).toBe(4)
    expect(countWords('hello world')).toBe(2)
    expect(countWords('你好 hello')).toBe(3)
    expect(countWords('![img](https://x/y.png) :heart: 内容')).toBe(2)
    expect(countWords('https://2libra.com/post/a')).toBe(0)
    expect(countWords('')).toBe(0)
  })
})

describe('htmlToText', () => {
  it('剥掉标签并还原常见实体', () => {
    expect(htmlToText('<p>a &amp; b</p><br/><span>c</span>')).toContain('a & b')
    expect(htmlToText('<p>a &amp; b</p>')).not.toContain('<p>')
  })
})

describe('reportWindow', () => {
  it('结束日是东八区昨天，共 7 天', () => {
    // 2026-12-11 10:00 +08
    const window = reportWindow(NOW)
    expect(window.end).toBe('2026-12-10')
    expect(window.start).toBe('2026-12-04')
    expect(window.days).toBe(7)
  })

  it('跨月与东八区零点边界', () => {
    // 2026-12-01 00:30 +08 → 昨天是 11-30，窗口起点 11-24
    expect(shanghaiDate(Date.parse('2026-11-30T16:30:00.000Z'))).toBe('2026-12-01')
    expect(reportWindow(Date.parse('2026-11-30T16:30:00.000Z'))).toMatchObject({
      end: '2026-11-30',
      start: '2026-11-24',
    })
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30')
  })
})

describe('当天报告缓存', () => {
  const report = {
    username: 'jimmy',
    generatedAt: '2026-12-11T02:00:00.000Z',
    window: { start: '2026-12-04', end: '2026-12-10', days: 7 },
    profile: {},
    posts: [],
    comments: [],
    notifications: [],
    transactions: [],
    badges: [],
    followers: [],
    errors: [],
    coverage: {},
  }

  it('按「用户名 + 自然日」写入，用户名大小写不敏感', async () => {
    const kv = memoryKv()
    await writeCachedReport(kv, 'Jimmy', '2026-12-11', report as never)
    expect(kv.store.has('report:day:v5:jimmy:2026-12-11')).toBe(true)
    expect(reportCacheKey('Jimmy', '2026-12-11')).toBe('report:day:v5:jimmy:2026-12-11')
    expect(await readCachedReport(kv, 'jimmy', '2026-12-11')).toMatchObject({
      username: 'jimmy',
      window: { start: '2026-12-04' },
    })
  })

  it('读取时归一化 degraded，老缓存缺字段按正常报告处理', async () => {
    const kv = memoryKv()
    await writeCachedReport(kv, 'jimmy', '2026-12-11', { ...report, degraded: true } as never)
    expect(await readCachedReport(kv, 'jimmy', '2026-12-11')).toMatchObject({ degraded: true })
    await writeCachedReport(kv, 'jimmy', '2026-12-12', report as never)
    expect(await readCachedReport(kv, 'jimmy', '2026-12-12')).toMatchObject({ degraded: false })
  })

  it('换一天不再命中，缓存被写坏时也当作没有', async () => {
    const kv = memoryKv({ 'report:day:v5:jimmy:2026-12-11': '{"broken":true}' })
    expect(await readCachedReport(kv, 'jimmy', '2026-12-11')).toBeNull()
    await writeCachedReport(kv, 'jimmy', '2026-12-11', report as never)
    expect(await readCachedReport(kv, 'jimmy', '2026-12-12')).toBeNull()
  })

  it('KV 未绑定时读不到也不报错', async () => {
    expect(await readCachedReport(undefined, 'jimmy', '2026-12-11')).toBeNull()
    await expect(
      writeCachedReport(undefined, 'jimmy', '2026-12-11', report as never),
    ).resolves.toBeUndefined()
  })
})

describe('fetchUserReport', () => {
  it('只保留窗口内的通知与内容，并把折扣、对手方解析出来', async () => {
    stubFetch(baseRoutes())

    const report = await fetchUserReport('jimmy', 'token', { id: 'u1', username: 'jimmy' }, {
      now: NOW,
    })

    expect(report.window).toMatchObject({ start: '2026-12-04', end: '2026-12-10' })
    expect(report.posts.map((post) => post.shortId)).toEqual(['new1'])
    expect(report.posts[0]?.words).toBe(7)
    expect(report.posts[0]?.content).toBe('你好世界 hello 词云')
    expect(report.posts[0]).toMatchObject({ commentCount: 3 })
    expect(report.comments.map((comment) => comment.id)).toEqual(['c1'])
    expect(report.notifications.map((item) => item.id)).toEqual(['n1', 'n2'])
    expect(report.notifications[1]?.from).toMatchObject({ username: 'alice' })
    expect(report.notifications[1]?.amount).toBe(50)
    expect(report.transactions).toHaveLength(3)
    expect(report.transactions[0]?.discount).toEqual({ base: 120, saved: 60, extra: 0 })
    expect(report.transactions[0]?.commentText).toBe('写得不错，点赞支持')
    expect(report.transactions[1]?.person).toMatchObject({ username: 'alice' })
    expect(report.followers[0]).toMatchObject({ username: 'alice', isFollowing: true })
    expect(report.errors).toEqual([])
  })

  it('缺少 read:me 时抛 scope 错误，交给路由引导重新授权', async () => {
    const routes = baseRoutes()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/me/notifications')) {
          return new Response(JSON.stringify({ c: 1, code: 'insufficient_scope' }), { status: 403 })
        }
        for (const [path, body] of Object.entries(routes)) {
          if (typeof body !== 'function' && url.includes(path)) return json(body)
        }
        return json({ c: 1 })
      }),
    )
    await expect(
      fetchUserReport('jimmy', 'token', { id: 'u1', username: 'jimmy' }, { now: NOW }),
    ).rejects.toBeInstanceOf(ReportScopeError)
  })
})

describe('评论不做全量爬取', () => {
  it('一遇到窗口外的评论就停止翻页，不继续扫历史', async () => {
    const routes = baseRoutes()
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        calls.push(url)
        if (url.includes('/users/jimmy/replies')) {
          return json({
            c: 0,
            d: {
              items: [
                {
                  id: 'c1',
                  content_html: '<p>本周评论</p>',
                  created_at: '2026-12-10T01:00:00.000Z',
                  post: { short_id: 'p1', title: '帖子', node: { slug: 'work', name: '职场' } },
                },
                {
                  id: 'c0',
                  content_html: '很久以前的评论',
                  created_at: '2026-11-01T01:00:00.000Z',
                  post: { short_id: 'p0', title: '旧帖' },
                },
              ],
              total: 6590,
              page: 1,
              total_pages: 132,
            },
          })
        }
        for (const [path, body] of Object.entries(routes)) {
          if (typeof body !== 'function' && url.includes(path)) return json(body)
        }
        return json({ c: 1 })
      }),
    )

    const report = await fetchUserReport('jimmy', 'token', { id: 'u1', username: 'jimmy' }, {
      now: NOW,
    })

    expect(report.comments.map((comment) => comment.id)).toEqual(['c1'])
    expect(calls.filter((url) => url.includes('/users/jimmy/replies'))).toHaveLength(1)
    // 帖子表现只用列表自带的 comment_count，不逐帖请求详情
    expect(calls.some((url) => url.includes('/topics/'))).toBe(false)
    expect(calls.some((url) => url.includes('/comments/latest'))).toBe(false)
  })

  it('评论超过 2 页（100 条）时截断并标记，不会无限翻页', async () => {
    const routes = baseRoutes()
    const page = {
      c: 0,
      d: {
        items: Array.from({ length: 50 }, (_, index) => ({
          id: `c${index}`,
          content_html: '本周评论',
          created_at: '2026-12-09T01:00:00.000Z',
          post: { short_id: 'p1', title: '帖子' },
        })),
        total: 600,
        page: 1,
        total_pages: 12,
      },
    }
    const replyCalls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/users/jimmy/replies')) {
          replyCalls.push(url)
          return json({ ...page, d: { ...page.d, page: replyCalls.length } })
        }
        for (const [path, body] of Object.entries(routes)) {
          if (typeof body !== 'function' && url.includes(path)) return json(body)
        }
        return json({ c: 1 })
      }),
    )

    const report = await fetchUserReport('jimmy', 'token', { id: 'u1', username: 'jimmy' }, {
      now: NOW,
    })

    expect(replyCalls).toHaveLength(2)
    expect(report.comments).toHaveLength(100)
    expect(report.coverage.comments.truncated).toBe(true)
  })
})

describe('帖子分页', () => {
  it('列表没给 total_pages 时不会只请求 1 页（50 条）就收工', async () => {
    const routes = baseRoutes()
    const topicsCalls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/users/jimmy/topics')) {
          topicsCalls.push(url)
          const page = Number(new URL(url).searchParams.get('page'))
          // 刻意只给 posts，不给 total / total_pages
          return json({
            c: 0,
            d: {
              posts: Array.from({ length: 50 }, (_, index) => ({
                short_id: `p${page}-${index}`,
                title: '帖子',
                created_at: '2026-12-09T02:00:00.000Z',
              })),
            },
          })
        }
        for (const [path, body] of Object.entries(routes)) {
          if (typeof body !== 'function' && url.includes(path)) return json(body)
        }
        return json({ c: 1 })
      }),
    )

    const report = await fetchUserReport('jimmy', 'token', { id: 'u1', username: 'jimmy' }, {
      now: NOW,
    })
    // 翻到页数上限 5 页，而不是拿第一页 50 条冒充一周
    expect(topicsCalls).toHaveLength(5)
    expect(report.posts).toHaveLength(250)
    expect(report.coverage.posts.truncated).toBe(true)
  })
})

describe('并发抓取与进度事件', () => {
  it('最多并发三个请求，七个数据源逐项上报进度', async () => {
    const routes = baseRoutes()
    let active = 0
    let peak = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        active += 1
        peak = Math.max(peak, active)
        await new Promise((resolve) => setTimeout(resolve, 1))
        active -= 1
        for (const [path, body] of Object.entries(routes)) {
          if (url.includes(path)) {
            return typeof body === 'function'
              ? (body as (url: string) => Response)(url)
              : json(body)
          }
        }
        return json({ c: 1, m: `unexpected ${url}` })
      }),
    )
    const events: ReportProgressEvent[] = []
    const report = await fetchUserReport(
      'jimmy',
      'token',
      { id: 'u1', username: 'jimmy' },
      { now: NOW, onProgress: (event) => events.push(event) },
    )

    expect(report.errors).toEqual([])
    expect(new Set(events.map((event) => event.stage))).toEqual(new Set(REPORT_STAGES))
    expect(events.some((event) => event.status === 'start' && event.label === '通知')).toBe(true)
    expect(events.some((event) => event.status === 'done' && event.stage === 'followers')).toBe(true)
    expect(
      events.some(
        (event) => event.stage === 'notifications' && event.status === 'progress' && event.page === 1,
      ),
    ).toBe(true)
    expect(peak).toBe(3)
  })

  it('七个数据源共 41 次请求即完成，不再逐帖补详情', async () => {
    const calls: string[] = []
    const createdAt = '2026-12-09T02:00:00.000Z'
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      const path = url.pathname.replace('/api/v1', '')
      const page = Number(url.searchParams.get('page'))
      calls.push(path)
      expect(init?.redirect).toBe('error')
      const ok = (d: unknown) => json({ c: 0, d })
      const pages = { total: 2000, page, total_pages: 40 }
      switch (path) {
        case '/users/jimmy': return ok({ username: 'jimmy' })
        case '/users/jimmy/badges': return ok([])
        case '/me/notifications': return ok({ ...pages, list: [{ id: `n${page}`, type: 'reply', created_at: createdAt }] })
        case '/me/coins/transactions': return ok({ ...pages, items: [{ id: `t${page}`, amount: 1, created_at: createdAt }] })
        case '/users/jimmy/replies': return ok({ ...pages, items: [{ id: `c${page}`, created_at: createdAt }] })
        case '/me/follows/followers': return ok({ ...pages, items: [{ username: 'alice', followed_at: createdAt }] })
        case '/users/jimmy/topics': return ok({ ...pages, posts: Array.from({ length: 50 }, (_, i) => ({
          short_id: `p${page}-${i}`, title: '帖子', created_at: createdAt, comment_count: i,
        })) })
        default: throw new Error(`unexpected ${path}`)
      }
    }))

    const report = await fetchUserReport('jimmy', 'token', { username: 'jimmy' }, { now: NOW })
    // 20 通知 + 10 金币 + 5 帖子 + 2 评论 + 2 粉丝 + 资料 + 徽章
    expect(calls).toHaveLength(41)
    expect(calls.filter((path) => path.startsWith('/topics/'))).toEqual([])
    expect(report.posts).toHaveLength(250)
    expect(report.posts[0]?.commentCount).toBe(0)
    expect(report.coverage.notifications).toMatchObject({ scanned: 20, truncated: true, error: null })
    expect(report.errors).toEqual([])
    expect(report.degraded).toBe(false)
  })

  it('单源失败时其余数据照常返回，并把原因收进 errors', async () => {
    const routes = baseRoutes()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/me/follows/followers')) {
          return new Response(JSON.stringify({ c: 1, m: '粉丝服务不可用' }), { status: 500 })
        }
        for (const [path, body] of Object.entries(routes)) {
          if (url.includes(path) && typeof body !== 'function') return json(body)
        }
        return json({ c: 1 })
      }),
    )
    const events: ReportProgressEvent[] = []
    const report = await fetchUserReport(
      'jimmy',
      'token',
      { id: 'u1', username: 'jimmy' },
      { now: NOW, onProgress: (event) => events.push(event) },
    )

    expect(report.posts).toHaveLength(1)
    expect(report.followers).toEqual([])
    expect(report.errors).toEqual(['粉丝名单：2libra 服务暂时不可用，请稍后重试'])
    expect(
      events.some(
        (event) => event.stage === 'followers' && event.status === 'error' && event.message,
      ),
    ).toBe(true)
  })
})
