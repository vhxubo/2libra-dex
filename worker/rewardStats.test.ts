// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  classifyReward,
  fetchRewardStatsChunk,
  RewardStatsScopeError,
  RewardStatsUnauthorizedError,
  RewardStatsUnavailableError,
} from './rewardStats'

interface RawItemOptions {
  amount: number
  reason?: string
  title?: string | null
  path?: string | null
  comment?: string | null
  user?: { id?: string; username?: string; avatar_url?: string | null } | null
  from?: { id?: string; username?: string } | null
  createdAt?: string
}

function item(options: RawItemOptions) {
  return {
    id: `tx-${Math.random().toString(36).slice(2)}`,
    amount: options.amount,
    reason: options.reason ?? 'send_reward',
    relate_title: options.title ?? null,
    relate_path: options.path ?? null,
    relate_comment: options.comment ?? null,
    created_at: options.createdAt ?? '2026-11-11T02:14:33.000Z',
    reward_user:
      options.user === undefined || options.user === null
        ? null
        : {
            id: options.user.id ?? 'u',
            username: options.user.username ?? 'someone',
            avatar_url: options.user.avatar_url ?? null,
          },
    from_user: options.from ?? null,
  }
}

function pageResponse(
  items: unknown[],
  meta: { total?: number; totalPages?: number; page?: number } = {},
): Response {
  return Response.json({
    c: 0,
    m: '请求成功',
    d: {
      items,
      total: meta.total ?? items.length,
      page: meta.page ?? 1,
      limit: 50,
      total_pages: meta.totalPages ?? 1,
    },
  })
}

function pageFromUrl(input: RequestInfo | URL): number {
  const url = new URL(String(input))
  return Number(url.searchParams.get('page'))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('classifyReward', () => {
  it('评论优先看 relate_comment，其次看路径里的评论锚点', () => {
    expect(classifyReward('/post/dev/abc', '说得好', '帖子')).toBe('comment')
    expect(classifyReward('/post/dev/abc?commentId=c1', null, '帖子')).toBe('comment')
    expect(classifyReward('/post/dev/abc#comment-1', null, '帖子')).toBe('comment')
    expect(classifyReward('/comment/c1', null, null)).toBe('comment')
  })

  it('帖子、文章与未知落点分开归类', () => {
    expect(classifyReward('/post/dev/abc', null, '帖子')).toBe('post')
    expect(classifyReward('/topic/dev/abc', null, '帖子')).toBe('post')
    expect(classifyReward('/rss/feed/1', null, '文章')).toBe('rss_article')
    expect(classifyReward('/article/1', null, null)).toBe('rss_article')
    expect(classifyReward('/shop/item/1', null, '未知')).toBe('other')
    // 没有路径但有标题时按帖子处理，两者都没有则归入其他
    expect(classifyReward(null, null, '帖子')).toBe('post')
    expect(classifyReward(null, null, null)).toBe('other')
  })
})

describe('fetchRewardStatsChunk', () => {
  it('聚合金额、去向构成、消耗最多的地方与打赏最多的人', async () => {
    const items = [
      item({ amount: -60, title: '帖子 A', path: '/post/dev/abc', user: { id: 'u1', username: 'alice' } }),
      item({
        amount: -20,
        title: '帖子 A',
        path: '/post/dev/abc?commentId=c1',
        comment: '说得好',
        user: { id: 'u2', username: 'bob' },
      }),
      item({ amount: -100, title: '帖子 B', path: '/post/dev/def', user: { id: 'u1', username: 'alice' } }),
      item({ amount: -50, title: '文章 C', path: '/rss/feed/1', user: { id: 'u3', username: 'carol' } }),
      // 以下都不算打赏
      item({ amount: 20, title: '收入', path: '/post/dev/abc', user: { id: 'u1', username: 'alice' } }),
      item({ amount: 0, title: '零金额', path: '/post/dev/abc' }),
      item({ amount: -30, reason: 'post', title: '发帖扣费', path: '/post/dev/abc' }),
    ]
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(pageFromUrl(input)).toBe(1)
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer at-1')
      return pageResponse(items, { total: 4, totalPages: 1 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const stats = await fetchRewardStatsChunk('at-1')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://2libra.com/api/v1/me/coins/transactions?reason=send_reward&page=1',
    )
    expect(stats).toMatchObject({
      page: 1,
      nextPage: null,
      totalPages: 1,
      totalCount: 4,
      scannedCount: 4,
      scannedCoins: 230,
    })
    expect(stats.byKind).toEqual([
      { kind: 'post', count: 2, coins: 160 },
      { kind: 'rss_article', count: 1, coins: 50 },
      { kind: 'comment', count: 1, coins: 20 },
    ])
    expect(stats.topRecipients[0]).toMatchObject({ id: 'u1', username: 'alice', count: 2, coins: 160 })
    expect(stats.topRecipients.map((recipient) => recipient.username)).toEqual([
      'alice',
      'carol',
      'bob',
    ])
    expect(stats.topTargets[0]).toMatchObject({ title: '帖子 B', coins: 100, count: 1 })
    expect(stats.topTargets.map((target) => target.path)).toEqual([
      '/post/dev/def',
      '/post/dev/abc',
      '/rss/feed/1',
      '/post/dev/abc?commentId=c1',
    ])
    expect(stats.firstAt).toBe('2026-11-11T02:14:33.000Z')
  })

  it('逐页续拉并把时间范围收敛到最早与最晚一笔', async () => {
    const pages: Record<number, unknown[]> = {
      1: [item({ amount: -10, path: '/post/a', createdAt: '2026-11-03T00:00:00.000Z' })],
      2: [item({ amount: -20, path: '/post/b', createdAt: '2026-11-01T00:00:00.000Z' })],
      3: [item({ amount: -30, path: '/post/c', createdAt: '2026-11-05T00:00:00.000Z' })],
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      pageResponse(pages[pageFromUrl(input)] ?? [], { total: 3, totalPages: 3 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const stats = await fetchRewardStatsChunk('at-1')

    expect(fetchMock.mock.calls.map(([input]) => pageFromUrl(input))).toEqual([1, 2, 3])
    expect(stats.scannedCount).toBe(3)
    expect(stats.scannedCoins).toBe(60)
    expect(stats.firstAt).toBe('2026-11-01T00:00:00.000Z')
    expect(stats.lastAt).toBe('2026-11-05T00:00:00.000Z')
  })

  it('超过单段页数上限时只扫描 40 页，并给出下一段起始页', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      pageResponse([item({ amount: -1, path: `/post/${pageFromUrl(input)}` })], {
        total: 5000,
        totalPages: 100,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const stats = await fetchRewardStatsChunk('at-1', 1)

    expect(fetchMock).toHaveBeenCalledTimes(40)
    expect(stats.page).toBe(1)
    expect(stats.nextPage).toBe(41)
    expect(stats.totalPages).toBe(100)
    expect(stats.scannedCount).toBe(40)
    expect(stats.totalCount).toBe(5000)
  })

  it('reward_user 缺失时退回 from_user，但不会把用户自己算成打赏对象', async () => {
    const items = [
      item({ amount: -10, path: '/post/a', from: { id: 'self', username: 'jimmy' } }),
      item({ amount: -20, path: '/post/b', from: { id: 'u9', username: 'dave' } }),
      // 万一 reward_user 下发的是自己，也归入未标注，而不是把自己排到榜首
      item({ amount: -5, path: '/post/c', user: { id: 'self', username: 'jimmy' } }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => pageResponse(items, { total: 3, totalPages: 1 })),
    )

    const stats = await fetchRewardStatsChunk('at-1', 1, { id: 'self', username: 'jimmy' })

    expect(stats.scannedCount).toBe(3)
    expect(stats.topRecipients).toEqual([
      {
        id: 'u9',
        username: 'dave',
        avatarUrl: null,
        count: 1,
        coins: 20,
      },
      {
        id: null,
        username: null,
        avatarUrl: null,
        count: 2,
        coins: 15,
      },
    ])
  })

  it('非站内路径不生成外链，超长评论摘录截断', async () => {
    const items = [
      item({
        amount: -10,
        path: 'https://evil.example.com/post/1',
        title: '帖子',
        comment: '长'.repeat(200),
      }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => pageResponse(items, { total: 1, totalPages: 1 })),
    )

    const stats = await fetchRewardStatsChunk('at-1')

    expect(stats.topTargets[0]).toMatchObject({ path: null, kind: 'comment' })
    expect(stats.topTargets[0].excerpt).toHaveLength(121)
    expect(stats.topTargets[0].excerpt?.endsWith('…')).toBe(true)
  })

  it('401 / 403 insufficient_scope / 限流分别抛出可区分的错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    )
    await expect(fetchRewardStatsChunk('at-1')).rejects.toThrow(RewardStatsUnauthorizedError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { c: 403, code: 'insufficient_scope', m: '缺少权限范围：read:economy', d: null },
          { status: 403 },
        ),
      ),
    )
    await expect(fetchRewardStatsChunk('at-1')).rejects.toThrow(RewardStatsScopeError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ c: 429, m: '请求过于频繁', d: null }, { status: 429 })),
    )
    await expect(fetchRewardStatsChunk('at-1')).rejects.toMatchObject({
      message: '2libra 接口调用过于频繁，请稍后重试',
      status: 429,
    })
  })

  it('信封异常或网络失败时抛出不可用错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ c: 0, d: { items: null } })),
    )
    await expect(fetchRewardStatsChunk('at-1')).rejects.toThrow(RewardStatsUnavailableError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(fetchRewardStatsChunk('at-1')).rejects.toMatchObject({
      message: '无法连接 2libra 开放 API',
    })
  })
})
