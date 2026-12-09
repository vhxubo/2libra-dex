import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import { resetActivityStatsCache } from '@/features/economy/useActivityStats'
import InteractionsPage from './InteractionsPage'

const testUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
}

const sampleOutgoing = {
  username: 'jimmy',
  type: 'reward',
  page: 1,
  nextPage: null,
  totalPages: 1,
  totalCount: 12,
  scannedCount: 12,
  scannedAll: 12,
  scannedCoins: 820,
  firstAt: '2025-03-01T12:00:00',
  lastAt: '2026-12-01T12:00:00',
  byKind: [
    { kind: 'post', count: 8, coins: 600 },
    { kind: 'comment', count: 4, coins: 220 },
  ],
  topRecipients: [],
  topTargets: [
    {
      path: '/post/dev/abc',
      title: '如何优雅地打赏',
      excerpt: null,
      kind: 'post',
      count: 3,
      coins: 300,
    },
    {
      path: '/post/dev/def?commentId=c1',
      title: '另一篇帖子',
      excerpt: '说得好',
      kind: 'comment',
      count: 2,
      coins: 120,
    },
  ],
}

const sampleIncoming = {
  username: 'jimmy',
  type: 'reward_in',
  page: 1,
  nextPage: null,
  totalPages: 1,
  totalCount: 5,
  scannedCount: 5,
  scannedAll: 5,
  scannedCoins: 640,
  firstAt: '2026-06-01T12:00:00',
  lastAt: '2026-11-28T12:00:00',
  byKind: [
    { kind: 'post', count: 3, coins: 400 },
    { kind: 'comment', count: 2, coins: 240 },
  ],
  topRecipients: [
    { id: 'u2', username: 'alice', avatarUrl: null, count: 3, coins: 400 },
    { id: 'u3', username: 'bob', avatarUrl: null, count: 2, coins: 240 },
  ],
  topTargets: [
    {
      path: '/post/dev/xyz',
      title: '被打赏最多的帖子',
      excerpt: null,
      kind: 'post',
      count: 3,
      coins: 380,
    },
  ],
}

const sampleSent = {
  username: 'jimmy',
  type: 'reaction_out',
  page: 1,
  nextPage: null,
  totalPages: 1,
  totalCount: 40,
  scannedCount: 40,
  scannedAll: 40,
  scannedCoins: 40,
  firstAt: '2026-01-05T12:00:00',
  lastAt: '2026-12-02T12:00:00',
  byKind: [
    { kind: 'post', count: 25, coins: 25 },
    { kind: 'comment', count: 15, coins: 15 },
  ],
  topRecipients: [],
  topTargets: [
    {
      path: '/post/dev/love',
      title: '最常送表情的帖子',
      excerpt: null,
      kind: 'post',
      count: 12,
      coins: 12,
    },
  ],
}

const sampleReceived = {
  username: 'jimmy',
  type: 'reaction_in',
  page: 1,
  nextPage: null,
  totalPages: 1,
  totalCount: 60,
  scannedCount: 60,
  scannedAll: 60,
  scannedCoins: 60,
  firstAt: '2026-02-01T12:00:00',
  lastAt: '2026-12-03T12:00:00',
  byKind: [
    { kind: 'post', count: 40, coins: 40 },
    { kind: 'comment', count: 20, coins: 20 },
  ],
  topRecipients: [
    { id: 'u5', username: 'carol', avatarUrl: null, count: 18, coins: 18 },
    { id: 'u6', username: 'dave', avatarUrl: null, count: 9, coins: 9 },
  ],
  topTargets: [
    {
      path: '/post/dev/best',
      title: '收到表情最多的帖子',
      excerpt: null,
      kind: 'post',
      count: 22,
      coins: 22,
    },
  ],
}

type Kind = 'out' | 'in' | 'sent' | 'received'

let sessionUser: typeof testUser | null = null
let handlers: Record<Kind, () => Response>

function defaultHandlers(): Record<Kind, () => Response> {
  return {
    out: () => Response.json(sampleOutgoing),
    in: () => Response.json(sampleIncoming),
    sent: () => Response.json(sampleSent),
    received: () => Response.json(sampleReceived),
  }
}

/** type 参数从长到短匹配，否则 `reward` 会命中 `reward-in` 的前缀。 */
function kindOf(url: string): Kind | null {
  if (url.includes('type=reaction-in')) return 'received'
  if (url.includes('type=reaction-out')) return 'sent'
  if (url.includes('type=reward-in')) return 'in'
  if (url.includes('type=reward')) return 'out'
  return null
}

const fetchMock = vi.fn((input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/activity-stats')) {
    const kind = kindOf(url)
    return Promise.resolve(kind === null ? Response.json({}, { status: 400 }) : handlers[kind]())
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  handlers = defaultHandlers()
  resetActivityStatsCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <InteractionsPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

function activityRequests(): string[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.includes('/api/auth/activity-stats'))
}

describe('InteractionsPage', () => {
  it('头部展示四个方向的统计，明细按 tab 切换', async () => {
    renderPage()

    // 四个方向的汇总都在头部：打赏看金币，表情看个数
    expect(await screen.findByTestId('tips-total-out')).toHaveTextContent('820')
    expect(screen.getByTestId('tips-total-in')).toHaveTextContent('640')
    expect(await screen.findByTestId('tips-total-sent')).toHaveTextContent('40')
    expect(screen.getByTestId('tips-total-received')).toHaveTextContent('60')

    // 四个方向各请求一次，reason 由 type 决定
    await waitFor(() => expect(activityRequests()).toHaveLength(4))
    const requests = activityRequests()
    expect(requests.some((url) => url.includes('type=reward-in'))).toBe(true)
    expect(requests.some((url) => url.includes('type=reaction-out'))).toBe(true)
    expect(requests.some((url) => url.includes('type=reaction-in'))).toBe(true)

    // 金币流水 T+1，页面明确告知最新只到前一天
    expect(screen.getByText(/数据截至 \d{4}-\d{2}-\d{2}/)).toBeInTheDocument()
    expect(screen.getByText(/最近一笔 2026-12-01/)).toBeInTheDocument()
    expect(screen.getByText(/最近一笔 2026-11-28/)).toBeInTheDocument()

    // 默认只展示「我打赏给他人」，不把四个方向的明细平铺出来
    expect(screen.getByRole('tab', { name: '我打赏给他人' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByText('去向构成')).toBeInTheDocument()
    // 构成用饼图展示：图例给出帖子 / 评论打赏的笔数与金币
    expect(screen.getByText('帖子打赏')).toBeInTheDocument()
    expect(screen.getByText('8 笔 · 600 金币')).toBeInTheDocument()
    expect(screen.getByText('打赏排名')).toBeInTheDocument()
    expect(screen.queryByText('谁打赏给我')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '@alice' })).not.toBeInTheDocument()

    // 切到「他人打赏给我」：只展示收到的打赏明细，头部统计不变
    fireEvent.click(screen.getByRole('tab', { name: '他人打赏给我' }))
    expect(screen.getByRole('tab', { name: '他人打赏给我' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByText('谁打赏给我')).toBeInTheDocument()
    expect(screen.getByText('收到的打赏落在哪')).toBeInTheDocument()
    expect(screen.queryByText('去向构成')).not.toBeInTheDocument()
    expect(screen.queryByText('打赏排名')).not.toBeInTheDocument()

    // 收到的打赏带打赏人：用户名可点开主页
    expect(screen.getByRole('link', { name: '@alice' })).toHaveAttribute(
      'href',
      'https://2libra.com/user/alice/about',
    )
    expect(screen.getByRole('link', { name: '@bob' })).toHaveAttribute(
      'href',
      'https://2libra.com/user/bob/about',
    )
    expect(screen.getByText('400 金币')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '被打赏最多的帖子' })).toHaveAttribute(
      'href',
      'https://2libra.com/post/dev/xyz',
    )

    // 切到「我送出的表情」：按次数排名，落点可点回原文
    fireEvent.click(screen.getByRole('tab', { name: '我送出的表情' }))
    expect(screen.getByText('送出最多的地方')).toBeInTheDocument()
    expect(screen.queryByText('谁打赏给我')).not.toBeInTheDocument()
    expect(screen.getByText('12 个')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '最常送表情的帖子' })).toHaveAttribute(
      'href',
      'https://2libra.com/post/dev/love',
    )
    expect(screen.getByText('12 金币 · 30%')).toBeInTheDocument()

    // 切到「我收到的表情」：对手方按次数排，用户名可点开主页
    fireEvent.click(screen.getByRole('tab', { name: '我收到的表情' }))
    expect(screen.getByText('谁给的表情最多')).toBeInTheDocument()
    expect(screen.getByText('收到最多的地方')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '@carol' })).toHaveAttribute(
      'href',
      'https://2libra.com/user/carol/about',
    )
    expect(screen.getByText('18 个')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '收到表情最多的帖子' })).toHaveAttribute(
      'href',
      'https://2libra.com/post/dev/best',
    )

    // 头部统计始终不变
    expect(screen.getByTestId('tips-total-out')).toHaveTextContent('820')
    expect(screen.getByTestId('tips-total-in')).toHaveTextContent('640')
    expect(screen.getByTestId('tips-total-sent')).toHaveTextContent('40')
    expect(screen.getByTestId('tips-total-received')).toHaveTextContent('60')
    expect(screen.getByText(/收到的打赏与收到的表情带对方/)).toBeInTheDocument()
  })

  it('未登录时展示登录入口，不请求互动接口', async () => {
    sessionUser = null
    renderPage()

    expect(
      await screen.findByText(/登录后可以统计打赏与表情互动的去向、来源和排名/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '登录查看' })).toBeInTheDocument()
    expect(activityRequests()).toHaveLength(0)
  })

  it('缺少读取权限时引导授权，并说明只读数据', async () => {
    const denied = () =>
      Response.json(
        {
          message: '2libra 授权缺少读取金币流水的权限，请重新授权',
          code: 'insufficient_scope',
        },
        { status: 403 },
      )
    handlers = { out: denied, in: denied, sent: denied, received: denied }
    renderPage()

    expect(
      await screen.findByText('2libra 授权缺少读取金币流水的权限，请重新授权'),
    ).toBeInTheDocument()
    expect(screen.getByText(/只读数据，不会发起任何支付或表态/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '授权查看' })).toBeInTheDocument()
  })

  it('四个方向都没有记录时，各自 tab 内给出空状态', async () => {
    const empty = (sample: { type: string }) => () =>
      Response.json({
        ...sample,
        totalCount: 0,
        scannedCount: 0,
        scannedCoins: 0,
        byKind: [],
        topRecipients: [],
        topTargets: [],
        firstAt: null,
        lastAt: null,
      })
    handlers = {
      out: empty(sampleOutgoing),
      in: empty(sampleIncoming),
      sent: empty(sampleSent),
      received: empty(sampleReceived),
    }
    renderPage()

    expect(await screen.findByText(/还没有打赏记录/)).toBeInTheDocument()
    expect(screen.queryByText(/还没有收到打赏/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '他人打赏给我' }))
    expect(screen.getByText(/还没有收到打赏/)).toBeInTheDocument()
    expect(screen.queryByText(/还没有打赏记录/)).not.toBeInTheDocument()

    // 表情侧是后一批请求，切换后等它落定
    fireEvent.click(screen.getByRole('tab', { name: '我送出的表情' }))
    expect(await screen.findByText(/还没有送出过表情/)).toBeInTheDocument()
    expect(screen.queryByText(/还没有收到打赏/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '我收到的表情' }))
    expect(await screen.findByText(/还没有收到表情/)).toBeInTheDocument()
    expect(screen.queryByText(/还没有送出过表情/)).not.toBeInTheDocument()
  })

  it('流水没扫完时说明覆盖范围', async () => {
    handlers.out = () =>
      Response.json({
        ...sampleOutgoing,
        // nextPage 不前进会被判定为「扫到上限提前结束」，属于未扫完
        nextPage: 1,
        totalCount: 5000,
        scannedCount: 2000,
        scannedCoins: 2000,
      })
    renderPage()

    expect(await screen.findByText(/本次统计最近 2,000 笔流水，覆盖约 40% 的记录/)).toBeInTheDocument()
  })

  it('上游失败时提供重试入口', async () => {
    const failed = () => Response.json({ message: '2libra 服务暂时不可用，请稍后重试' }, { status: 502 })
    handlers = { out: failed, in: failed, sent: failed, received: failed }
    renderPage()

    expect(await screen.findByText('2libra 服务暂时不可用，请稍后重试')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })

  it('只有表情侧失败时页面照常展示打赏数据，并在表情 tab 内提示重试', async () => {
    const failed = () => Response.json({ message: '2libra 接口调用过于频繁，请稍后重试' }, { status: 502 })
    handlers.sent = failed
    handlers.received = failed
    renderPage()

    expect(await screen.findByTestId('tips-total-out')).toHaveTextContent('820')
    expect(screen.queryByText('2libra 接口调用过于频繁，请稍后重试')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '我送出的表情' }))
    expect(await screen.findByText('2libra 接口调用过于频繁，请稍后重试')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })
})
