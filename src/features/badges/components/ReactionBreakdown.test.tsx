import { MemoryRouter } from 'react-router-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import { ReactionBreakdown } from './ReactionBreakdown'
import { resetActivityStatsCache } from '@/features/economy/useActivityStats'

const testUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
}

interface ChunkOverrides {
  type?: string
  page?: number
  nextPage?: number | null
  totalCount?: number
  scannedCount?: number
  scannedCoins?: number
  byKind?: unknown[]
  byEmoji?: unknown[]
  topRecipients?: unknown[]
  topTargets?: unknown[]
  firstAt?: string | null
  lastAt?: string | null
}

function chunk(overrides: ChunkOverrides = {}) {
  return {
    username: 'jimmy',
    type: 'reaction_out',
    page: 1,
    nextPage: null,
    totalPages: 1,
    totalCount: 6,
    scannedCount: 5,
    scannedCoins: 10,
    firstAt: '2025-06-01T00:00:00.000Z',
    lastAt: '2026-12-01T00:00:00.000Z',
    byKind: [
      { kind: 'post', count: 4, coins: 8 },
      { kind: 'comment', count: 1, coins: 2 },
    ],
    byEmoji: [
      { kind: 'heart', emoji: null, count: 5 },
      { kind: 'link', emoji: null, count: 1 },
    ],
    topRecipients: [
      { id: 'u2', username: 'alice', avatarUrl: null, count: 3, coins: 6 },
      { id: 'u3', username: 'bob', avatarUrl: null, count: 2, coins: 4 },
    ],
    topTargets: [
      {
        path: '/post/dev/abc',
        title: '温暖的帖子',
        excerpt: null,
        kind: 'post',
        count: 3,
        coins: 6,
      },
    ],
    ...overrides,
  }
}

let sessionUser: typeof testUser | null = null
/** 按页码返回分段的处理器；默认只返回一段。 */
let chunkHandler: (page: number, url: URL) => Response = () => Response.json(chunk())

const fetchMock = vi.fn((input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/activity-stats')) {
    const parsed = new URL(url, 'https://app')
    return Promise.resolve(chunkHandler(Number(parsed.searchParams.get('page')), parsed))
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  chunkHandler = () => Response.json(chunk())
  resetActivityStatsCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPanel(badgeId: 'warm_hearted' | 'good_point', total: number | null = 240) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ReactionBreakdown badgeId={badgeId} total={total} />
      </AuthProvider>
    </MemoryRouter>,
  )
}

function statsCalls(): URL[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.includes('/api/auth/activity-stats'))
    .map((url) => new URL(url, 'https://app'))
}

describe('ReactionBreakdown', () => {
  it('温暖的人：展示累计送出 ❤️、去向与送出最多的地方', async () => {
    renderPanel('warm_hearted', 240)

    expect(await screen.findByTestId('reaction-total')).toHaveTextContent('240')
    expect(screen.getByText(/5 个 · 平均每个 2 金币/)).toBeInTheDocument()
    expect(screen.getByText(/2025-06 至 2026-12/)).toBeInTheDocument()

    // 只统计 ❤️：同一段流水里的 👍 不进入统计，也不展示「表情构成」
    expect(screen.queryByText('表情构成')).not.toBeInTheDocument()
    expect(screen.queryByText('👍')).not.toBeInTheDocument()

    expect(screen.getByText('去向构成')).toBeInTheDocument()
    expect(screen.getByText(/4 个 · 8 金币/)).toBeInTheDocument()

    expect(screen.getByText('送出最多的地方')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '温暖的帖子' })).toHaveAttribute(
      'href',
      'https://2libra.com/post/dev/abc',
    )

    // 发出的表情只有落点，没有对手方，不展示人物榜单
    expect(screen.queryByText('送给最多的人')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '@alice' })).not.toBeInTheDocument()

    expect(screen.getByText(/send_reaction/)).toBeInTheDocument()
    expect(statsCalls()[0].searchParams.get('type')).toBe('reaction-out')
    expect(statsCalls()[0].searchParams.get('emoji')).toBe('heart')
  })

  it('观点不错：标题与榜单口径切到「收到 👍」，谁给的最多', async () => {
    chunkHandler = (_page, url) => {
      expect(url.searchParams.get('type')).toBe('reaction-in')
      expect(url.searchParams.get('emoji')).toBe('link')
      return Response.json(
        chunk({
          type: 'reaction_in',
          byEmoji: [
            { kind: 'link', emoji: null, count: 4 },
            { kind: 'heart', emoji: null, count: 1 },
          ],
          byKind: [{ kind: 'comment', count: 5, coins: 10 }],
          topRecipients: [{ id: 'u7', username: 'dave', avatarUrl: null, count: 4, coins: 8 }],
        }),
      )
    }

    renderPanel('good_point', 312)

    const panel = await screen.findByRole('region', { name: /👍 是谁给的/ })
    expect(await within(panel).findByTestId('reaction-total')).toHaveTextContent('312')
    expect(within(panel).getByText('来源构成')).toBeInTheDocument()
    expect(within(panel).getByText('收到最多的地方')).toBeInTheDocument()
    expect(within(panel).getByText('谁给的最多')).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: '@dave' })).toBeInTheDocument()
    expect(within(panel).getByText(/get_reaction/)).toBeInTheDocument()
  })

  it('多段续拉：同一对象分散在多段时按 key 合并，不会被单段截断丢掉', async () => {
    chunkHandler = (page) => {
      if (page === 1) {
        return Response.json(
          chunk({
            type: 'reaction_in',
            page: 1,
            nextPage: 41,
            totalCount: 6000,
            scannedCount: 2000,
            topRecipients: [
              { id: 'u2', username: 'alice', avatarUrl: null, count: 10, coins: 20 },
              { id: 'u9', username: 'zed', avatarUrl: null, count: 8, coins: 16 },
            ],
            byEmoji: [{ kind: 'link', emoji: null, count: 2000 }],
          }),
        )
      }
      if (page === 41) {
        return Response.json(
          chunk({
            type: 'reaction_in',
            page: 41,
            nextPage: 81,
            totalCount: 6000,
            scannedCount: 2000,
            topRecipients: [{ id: 'u2', username: 'alice', avatarUrl: null, count: 20, coins: 40 }],
            byEmoji: [{ kind: 'link', emoji: null, count: 2000 }],
          }),
        )
      }
      return Response.json(
        chunk({
          page: 81,
          nextPage: null,
          totalCount: 6000,
          scannedCount: 2000,
          topRecipients: [{ id: 'u2', username: 'alice', avatarUrl: null, count: 30, coins: 60 }],
          byEmoji: [{ kind: 'link', emoji: null, count: 2000 }],
        }),
      )
    }

    renderPanel('good_point', 6000)

    const panel = await screen.findByRole('region', { name: /👍 是谁给的/ })
    await waitFor(() => expect(within(panel).getByTestId('reaction-total')).toHaveTextContent('6,000'))

    // 三段各 10 / 20 / 30 个，合并后 60 个，仍排在第一位
    const alice = within(panel).getByRole('link', { name: '@alice' })
    expect(alice.closest('li')).toHaveTextContent('60 个')
    expect(alice.closest('li')).toHaveTextContent('120 金币')
    expect(statsCalls().map((url) => url.searchParams.get('page'))).toEqual(['1', '41', '81'])
  })

  it('上万条记录：多段全部扫完才停，汇总笔数与总笔数一致', async () => {
    const pages = [1, 41, 81, 121, 161]
    chunkHandler = (page) => {
      const index = pages.indexOf(page)
      const isLast = index === pages.length - 1
      return Response.json(
        chunk({
          page,
          nextPage: isLast ? null : page + 40,
          totalCount: 10000,
          scannedCount: 2000,
          scannedCoins: 2000,
          byEmoji: [{ kind: 'heart', emoji: null, count: 2000 }],
        }),
      )
    }

    renderPanel('warm_hearted', 10000)

    const panel = await screen.findByRole('region', { name: /❤️ 送到了哪/ })
    await waitFor(() => expect(within(panel).getByTestId('reaction-total')).toHaveTextContent('10,000'))
    expect(within(panel).getByText(/10,000 个 · 平均每个 1 金币/)).toBeInTheDocument()
    expect(statsCalls()).toHaveLength(5)
    // 覆盖率达到 100%，不再提示「本次统计最近…」
    expect(within(panel).queryByText(/本次统计最近/)).not.toBeInTheDocument()
  })

  it('扫到上限仍未结束时说明覆盖范围', async () => {
    chunkHandler = (page) =>
      Response.json(
        chunk({
          page,
          nextPage: page + 40,
          totalCount: 200000,
          scannedCount: 2000,
          byEmoji: [{ kind: 'heart', emoji: null, count: 2000 }],
        }),
      )

    renderPanel('warm_hearted', 200000)

    const panel = await screen.findByRole('region', { name: /❤️ 送到了哪/ })
    await waitFor(
      () => expect(within(panel).getByText(/本次统计最近 120,000 个，覆盖约 60% 数量/)).toBeInTheDocument(),
      { timeout: 10000 },
    )
    expect(statsCalls()).toHaveLength(60)
  })

  it('扫描到表情但没有识别出目标表情时给出提示', async () => {
    chunkHandler = () =>
      Response.json(
        chunk({
          scannedCount: 0,
          scannedCoins: 0,
          byKind: [],
          byEmoji: [{ kind: 'other', emoji: '🐱', count: 12 }],
          topRecipients: [],
          topTargets: [],
          firstAt: null,
          lastAt: null,
        }),
      )

    renderPanel('warm_hearted', 240)

    expect(await screen.findByText(/还没有送出 ❤️/)).toBeInTheDocument()
    expect(screen.getByText(/没有识别出目标表情/)).toBeInTheDocument()
  })

  it('中途某段失败时保留已扫描的部分，并说明覆盖范围', async () => {
    chunkHandler = (page) => {
      if (page === 1) {
        return Response.json(
          chunk({
            page: 1,
            nextPage: 41,
            totalCount: 6000,
            scannedCount: 2000,
            scannedCoins: 4000,
            byEmoji: [{ kind: 'heart', emoji: null, count: 2000 }],
          }),
        )
      }
      return Response.json({ message: '2libra 接口调用过于频繁，请稍后重试' }, { status: 429 })
    }

    renderPanel('warm_hearted', 6000)

    const panel = await screen.findByRole('region', { name: /❤️ 送到了哪/ })
    expect(await within(panel).findByTestId('reaction-total')).toHaveTextContent('6,000')
    expect(within(panel).getByText(/本次统计最近 2,000 个，覆盖约 33% 数量/)).toBeInTheDocument()
    expect(within(panel).queryByText(/接口调用过于频繁/)).not.toBeInTheDocument()
  })

  it('未登录时展示登录入口，不请求互动接口', async () => {
    sessionUser = null
    renderPanel('warm_hearted')

    expect(await screen.findByText(/登录后可以看清每一个 ❤️ 送到了哪/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '登录查看' })).toBeInTheDocument()
    expect(statsCalls()).toHaveLength(0)
  })
})
