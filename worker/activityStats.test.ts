// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ActivityStatsScopeError,
  ActivityStatsUnauthorizedError,
  ActivityStatsUnavailableError,
  CHUNK_LIST_LIMIT,
  classifyReactionEmoji,
  classifyTarget,
  fetchActivityStatsChunk,
} from './activityStats'

interface RawItemOptions {
  amount: number
  reason?: string
  title?: string | null
  path?: string | null
  comment?: string | null
  emoji?: string | null
  from?: { id?: string; username?: string } | null
  /** 文档里的「打赏人」字段，收到的打赏里等同于给我打赏的人。 */
  rewardUser?: { id?: string; username?: string } | null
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
    emoji: options.emoji ?? null,
    created_at: options.createdAt ?? '2026-11-11T02:14:33.000Z',
    reward_user: options.rewardUser ?? null,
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

interface NotificationOptions {
  amount: number
  title?: string | null
  path?: string | null
  comment?: string | null
  from?: { id?: string; username?: string; avatar?: string | null } | null
  /** 分身通知：from_user 为 null，名字与头像只在 payload.alias_*。 */
  alias?: { id?: string; username?: string; avatar?: string | null } | null
  createdAt?: string
}

function notification(options: NotificationOptions) {
  const from =
    options.from === null
      ? null
      : {
          id: options.from?.id ?? 'u-alice',
          username: options.from?.username ?? 'alice',
          avatar_url: options.from?.avatar ?? 'https://r2.2libra.com/avatars/aa/alice.gif',
        }
  const alias = options.alias ?? null
  return {
    id: `nt-${Math.random().toString(36).slice(2)}`,
    type: 'get_reward',
    from_user_id: alias?.id ?? from?.id ?? null,
    from_user: from,
    payload: {
      amount: options.amount,
      path: options.path ?? null,
      postTitle: options.title ?? null,
      commentText: options.comment ?? null,
      rewardType: options.comment === undefined ? 'post' : 'comment',
      alias_username: alias?.username ?? null,
      alias_avatar_url: alias?.avatar ?? null,
    },
    created_at: options.createdAt ?? '2026-11-11T02:14:33.000Z',
  }
}

function notificationResponse(
  list: unknown[],
  meta: { total?: number; totalPages?: number; page?: number } = {},
): Response {
  return Response.json({
    c: 0,
    m: '请求成功',
    d: {
      list,
      total: meta.total ?? list.length,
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

function reasonFromUrl(input: RequestInfo | URL): string | null {
  return new URL(String(input)).searchParams.get('reason')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('classifyTarget', () => {
  it('评论优先看 relate_comment，其次看路径里的评论锚点', () => {
    expect(classifyTarget('/post/dev/abc', '说得好', '帖子')).toBe('comment')
    expect(classifyTarget('/post/dev/abc?commentId=c1', null, '帖子')).toBe('comment')
    expect(classifyTarget('/post/dev/abc#comment-1', null, '帖子')).toBe('comment')
    expect(classifyTarget('/comment/c1', null, null)).toBe('comment')
  })

  it('帖子、文章与未知落点分开归类', () => {
    expect(classifyTarget('/post/dev/abc', null, '帖子')).toBe('post')
    expect(classifyTarget('/topic/dev/abc', null, '帖子')).toBe('post')
    expect(classifyTarget('/rss/feed/1', null, '文章')).toBe('rss_article')
    expect(classifyTarget('/article/1', null, null)).toBe('rss_article')
    expect(classifyTarget('/shop/item/1', null, '未知')).toBe('other')
    // 没有路径但有标题时按帖子处理，两者都没有则归入其他
    expect(classifyTarget(null, null, '帖子')).toBe('post')
    expect(classifyTarget(null, null, null)).toBe('other')
  })
})

describe('classifyReactionEmoji', () => {
  it('heart / link 兼容 unicode 与短码写法', () => {
    expect(classifyReactionEmoji('❤️')).toBe('heart')
    expect(classifyReactionEmoji(':heart:')).toBe('heart')
    expect(classifyReactionEmoji('HEART')).toBe('heart')
    expect(classifyReactionEmoji('👍')).toBe('link')
    expect(classifyReactionEmoji(':+1:')).toBe('link')
    expect(classifyReactionEmoji(':link:')).toBe('link')
  })

  it('其它表情与缺失值归入 other', () => {
    expect(classifyReactionEmoji('😂')).toBe('other')
    expect(classifyReactionEmoji(null)).toBe('other')
  })
})

describe('fetchActivityStatsChunk', () => {
  it('打赏聚合：金额、去向构成与消耗最多的地方', async () => {
    const items = [
      item({ amount: -60, title: '帖子 A', path: '/post/dev/abc' }),
      item({
        amount: -20,
        title: '帖子 A',
        path: '/post/dev/abc?commentId=c1',
        comment: '说得好',
      }),
      item({ amount: -100, title: '帖子 B', path: '/post/dev/def' }),
      item({ amount: -50, title: '文章 C', path: '/rss/feed/1' }),
      // 以下都不算打赏
      item({ amount: 20, title: '收入', path: '/post/dev/abc' }),
      item({ amount: 0, title: '零金额', path: '/post/dev/abc' }),
      item({ amount: -30, reason: 'post', title: '发帖扣费', path: '/post/dev/abc' }),
    ]
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(pageFromUrl(input)).toBe(1)
      expect(reasonFromUrl(input)).toBe('send_reward')
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer at-1')
      return pageResponse(items, { total: 4, totalPages: 1 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const stats = await fetchActivityStatsChunk('at-1')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(stats).toMatchObject({
      type: 'reward',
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
    // 打赏没有表情维度
    expect(stats.byEmoji).toEqual([])
    // 流水只记录落点，没有被打赏人，因此不生成人物榜单
    expect(stats.topRecipients).toEqual([])
    expect(stats.topTargets[0]).toMatchObject({ title: '帖子 B', coins: 100, count: 1 })
    expect(stats.topTargets.map((target) => target.path)).toEqual([
      '/post/dev/def',
      '/post/dev/abc',
      '/rss/feed/1',
      '/post/dev/abc?commentId=c1',
    ])
    expect(stats.firstAt).toBe('2026-11-11T02:14:33.000Z')
  })

  it('收到的打赏：改读通知接口，只统计收入并按打赏人累计', async () => {
    const list = [
      notification({
        amount: 200,
        title: '我的帖子',
        path: '/post/dev/abc',
        from: { id: 'u2', username: 'alice', avatar: 'https://r2.2libra.com/avatars/aa/new.gif' },
      }),
      notification({
        amount: 50,
        title: '我的评论',
        path: '/post/dev/abc?commentId=c1',
        comment: '写得好',
        from: { id: 'u2', username: 'alice' },
      }),
      // 分身通知：from_user 为 null，对象来自 payload.alias_*
      notification({
        amount: 100,
        title: '我的帖子',
        path: '/post/dev/abc',
        from: null,
        alias: { id: 'u3', username: 'bob', avatar: 'https://r2.2libra.com/avatars/bb/bob.webp' },
      }),
      // 金额非正的通知不算收入
      notification({ amount: -80, path: '/post/dev/abc' }),
    ]
    const calls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      expect(url).toContain('/me/notifications')
      expect(new URL(url).searchParams.get('type')).toBe('get_reward')
      expect(new URL(url).searchParams.get('limit')).toBe('50')
      return notificationResponse(list, { total: 4, totalPages: 1 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const stats = await fetchActivityStatsChunk('at-1', {
      type: 'reward_in',
      self: { id: 'u1', username: 'jimmy' },
    })

    // 不再碰金币流水
    expect(calls.some((url) => url.includes('/coins/transactions'))).toBe(false)
    expect(stats).toMatchObject({
      type: 'reward_in',
      totalCount: 4,
      scannedCount: 3,
      scannedCoins: 350,
    })
    // 打赏没有表情维度
    expect(stats.byEmoji).toEqual([])
    // 通知直接带头像（当前值，不用再查主页）
    expect(stats.topRecipients.map((person) => person.username)).toEqual(['alice', 'bob'])
    expect(stats.topRecipients[0]).toMatchObject({
      count: 2,
      coins: 250,
      avatarUrl: 'https://r2.2libra.com/avatars/aa/new.gif',
    })
    expect(stats.topRecipients[1]).toMatchObject({
      coins: 100,
      avatarUrl: 'https://r2.2libra.com/avatars/bb/bob.webp',
    })
    expect(stats.topTargets[0]).toMatchObject({ path: '/post/dev/abc', count: 2, coins: 300 })
    expect(stats.byKind).toEqual([
      { kind: 'post', count: 2, coins: 300 },
      { kind: 'comment', count: 1, coins: 50 },
    ])
  })

  it('收到的打赏：透传真身与分身的 Pro 标识', async () => {
    const list = [
      {
        id: 'nt-pro-1',
        type: 'get_reward',
        from_user_id: 'u-pro',
        from_user: { id: 'u-pro', username: 'prouser', avatar_url: null, is_pro: true },
        payload: { amount: 100, path: '/post/dev/abc' },
        created_at: '2026-11-11T02:14:33.000Z',
      },
      {
        id: 'nt-pro-2',
        type: 'get_reward',
        from_user_id: 'u-alias-pro',
        from_user: null,
        payload: { amount: 100, alias_username: 'aliaspro', alias_is_pro: true },
        created_at: '2026-11-11T02:15:33.000Z',
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => notificationResponse(list, { total: 2, totalPages: 1 })),
    )
    const stats = await fetchActivityStatsChunk('at-1', {
      type: 'reward_in',
      self: { id: 'u1', username: 'jimmy' },
    })
    expect(stats.topRecipients.map((person) => [person.username, person.isPro])).toEqual([
      ['prouser', true],
      ['aliaspro', true],
    ])
  })

  it('发出的表情：只统计 ❤️，byEmoji 仍保留全部类型供识别失败时提示', async () => {
    const items = [
      item({
        amount: -2,
        reason: 'send_reaction',
        emoji: '❤️',
        title: '帖子 A',
        path: '/post/dev/abc',
      }),
      item({
        amount: -2,
        reason: 'send_reaction',
        emoji: ':heart:',
        title: '帖子 B',
        path: '/post/dev/def',
      }),
      item({
        amount: -2,
        reason: 'send_reaction',
        emoji: '👍',
        title: '帖子 C',
        path: '/post/dev/ghi',
      }),
      // 打赏流水不应混进来
      item({ amount: -100, title: '帖子 D', path: '/post/dev/xyz' }),
    ]
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(reasonFromUrl(input)).toBe('send_reaction')
      return pageResponse(items, { total: 3, totalPages: 1 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const stats = await fetchActivityStatsChunk('at-1', { type: 'reaction_out', emoji: 'heart' })

    expect(stats).toMatchObject({
      type: 'reaction_out',
      totalCount: 3,
      scannedCount: 2,
      // 进度按全部表态算：3 笔里 2 个是 ❤️
      scannedAll: 3,
      scannedCoins: 4,
    })
    expect(stats.byEmoji).toEqual([
      { kind: 'heart', emoji: null, count: 2 },
      { kind: 'link', emoji: null, count: 1 },
    ])
    // 发出的表情同样只有落点，没有对手方
    expect(stats.topRecipients).toEqual([])
    expect(stats.topTargets.map((target) => target.path)).toEqual(['/post/dev/abc', '/post/dev/def'])
    expect(stats.byKind).toEqual([{ kind: 'post', count: 2, coins: 4 }])
  })

  it('收到的表情：互动对象退回 from_user，金额按收入取绝对值', async () => {
    const items = [
      item({
        amount: 5,
        reason: 'get_reaction',
        emoji: '👍',
        title: '我的帖子',
        path: '/post/dev/abc',
        from: { id: 'u9', username: 'dave' },
      }),
      item({
        amount: 5,
        reason: 'get_reaction',
        emoji: '👍',
        title: '我的帖子',
        path: '/post/dev/abc',
        from: { id: 'u8', username: 'erin' },
      }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => pageResponse(items, { total: 2, totalPages: 1 })),
    )

    const stats = await fetchActivityStatsChunk('at-1', {
      type: 'reaction_in',
      emoji: 'link',
      self: { id: 'self', username: 'jimmy' },
    })

    expect(stats.scannedCount).toBe(2)
    expect(stats.scannedCoins).toBe(10)
    expect(stats.topRecipients.map((person) => person.username)).toEqual(['dave', 'erin'])
    expect(stats.topRecipients[0]).toMatchObject({ count: 1, coins: 5 })
    expect(stats.topTargets[0]).toMatchObject({ path: '/post/dev/abc', count: 2, coins: 10 })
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

    const stats = await fetchActivityStatsChunk('at-1')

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

    const stats = await fetchActivityStatsChunk('at-1', { page: 1 })

    expect(fetchMock).toHaveBeenCalledTimes(40)
    expect(stats.page).toBe(1)
    expect(stats.nextPage).toBe(41)
    expect(stats.totalPages).toBe(100)
    expect(stats.scannedCount).toBe(40)
    expect(stats.totalCount).toBe(5000)
  })

  it('打赏流水即使带了 from_user 也不生成人物榜单', async () => {
    const items = [
      item({ amount: -10, path: '/post/a', from: { id: 'self', username: 'jimmy' } }),
      item({ amount: -20, path: '/post/b', from: { id: 'u9', username: 'dave' } }),
      item({ amount: -5, path: '/post/c' }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => pageResponse(items, { total: 3, totalPages: 1 })),
    )

    const stats = await fetchActivityStatsChunk('at-1', {
      self: { id: 'self', username: 'jimmy' },
    })

    expect(stats.scannedCount).toBe(3)
    // 打赏支出没有被打赏人字段，不能拿 from_user 硬凑
    expect(stats.topRecipients).toEqual([])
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

    const stats = await fetchActivityStatsChunk('at-1')

    expect(stats.topTargets[0]).toMatchObject({ path: null, kind: 'comment' })
    expect(stats.topTargets[0].excerpt).toHaveLength(121)
    expect(stats.topTargets[0].excerpt?.endsWith('…')).toBe(true)
  })

  it('单段榜单上限远大于展示条数，跨段合并才不会漏掉分散的对象', async () => {
    const items = Array.from({ length: CHUNK_LIST_LIMIT + 50 }, (_, index) =>
      item({
        amount: -1,
        path: `/post/dev/${index}`,
      }),
    )
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => pageResponse(items, { total: items.length, totalPages: 1 })),
    )

    const stats = await fetchActivityStatsChunk('at-1')

    expect(stats.scannedCount).toBe(CHUNK_LIST_LIMIT + 50)
    expect(stats.topTargets).toHaveLength(CHUNK_LIST_LIMIT)
    expect(stats.topRecipients).toEqual([])
  })

  it('401 / 403 insufficient_scope / 限流分别抛出可区分的错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    )
    await expect(fetchActivityStatsChunk('at-1')).rejects.toThrow(ActivityStatsUnauthorizedError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { c: 403, code: 'insufficient_scope', m: '缺少权限范围：read:economy', d: null },
          { status: 403 },
        ),
      ),
    )
    await expect(fetchActivityStatsChunk('at-1')).rejects.toThrow(ActivityStatsScopeError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ c: 429, m: '请求过于频繁', d: null }, { status: 429 })),
    )
    await expect(fetchActivityStatsChunk('at-1')).rejects.toMatchObject({
      message: '2libra 接口调用过于频繁，请稍后重试',
      status: 429,
    })
  })

  it('信封异常或网络失败时抛出不可用错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ c: 0, d: { items: null } })),
    )
    await expect(fetchActivityStatsChunk('at-1')).rejects.toThrow(ActivityStatsUnavailableError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(fetchActivityStatsChunk('at-1')).rejects.toMatchObject({
      message: '无法连接 2libra 开放 API',
    })
  })
})
