import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import { RewardBreakdown } from './RewardBreakdown'
import { resetActivityStatsCache } from '@/features/economy/useActivityStats'

const testUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
}

const sampleChunk = {
  username: 'jimmy',
  page: 1,
  nextPage: null,
  totalPages: 1,
  totalCount: 12,
  scannedCount: 12,
  scannedCoins: 820,
  firstAt: '2025-03-01T00:00:00.000Z',
  lastAt: '2026-12-01T00:00:00.000Z',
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

let sessionUser: typeof testUser | null = null
let rewardHandler: () => Response = () => Response.json(sampleChunk)

const fetchMock = vi.fn((input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/activity-stats')) {
    return Promise.resolve(rewardHandler())
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  rewardHandler = () => Response.json(sampleChunk)
  resetActivityStatsCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPanel(tipOutCoins: number | null = 1000) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <RewardBreakdown tipOutCoins={tipOutCoins} />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('RewardBreakdown', () => {
  it('展示累计打赏、去向构成与消耗最多的地方', async () => {
    renderPanel(1000)

    expect(await screen.findByTestId('reward-total')).toHaveTextContent('1,000')
    expect(screen.getByText(/12 笔 · 平均每笔 83.3 金币/)).toBeInTheDocument()
    expect(screen.getByText(/2025-03 至 2026-12/)).toBeInTheDocument()

    expect(screen.getByText('去向构成')).toBeInTheDocument()
    expect(screen.getByText(/8 笔 · 600 金币/)).toBeInTheDocument()
    expect(screen.getByText(/4 笔 · 220 金币/)).toBeInTheDocument()

    expect(screen.getByText('消耗最多的地方')).toBeInTheDocument()
    const postLink = screen.getByRole('link', { name: '如何优雅地打赏' })
    expect(postLink).toHaveAttribute('href', 'https://2libra.com/post/dev/abc')
    expect(screen.getByRole('link', { name: '另一篇帖子' })).toHaveAttribute(
      'href',
      'https://2libra.com/post/dev/def?commentId=c1',
    )
    expect(screen.getByText('300')).toBeInTheDocument()

    // 打赏流水没有被打赏人，不再展示人物榜单
    expect(screen.queryByText('打赏最多的人')).not.toBeInTheDocument()
    expect(screen.queryByText('@alice')).not.toBeInTheDocument()

    expect(screen.getByText(/流水只记录打赏落点，不包含被打赏人/)).toBeInTheDocument()
    expect(screen.getByText(/T\+1 更新/)).toBeInTheDocument()
  })

  it('累计金币常量缺失时退回流水合计', async () => {
    renderPanel(null)

    expect(await screen.findByTestId('reward-total')).toHaveTextContent('820')
  })

  it('流水未扫完时说明覆盖范围', async () => {
    rewardHandler = () =>
      Response.json({
        ...sampleChunk,
        nextPage: null,
        totalCount: 5000,
        scannedCount: 2000,
        scannedCoins: 2000,
      })
    renderPanel(5000)

    expect(await screen.findByText(/本次统计最近 2,000 笔流水，覆盖约 40% 金额/)).toBeInTheDocument()
  })

  it('缺少 read:economy 时引导重新授权，并说明只读数据', async () => {
    rewardHandler = () =>
      Response.json(
        {
          message: '2libra 授权缺少读取金币流水的权限，请重新授权',
          code: 'insufficient_scope',
        },
        { status: 403 },
      )
    renderPanel()

    expect(
      await screen.findByText('2libra 授权缺少读取金币流水的权限，请重新授权'),
    ).toBeInTheDocument()
    expect(screen.getByText(/只读数据，不会发起任何支付/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '授权查看' })).toBeInTheDocument()
  })

  it('未登录时展示登录入口，不请求打赏接口', async () => {
    sessionUser = null
    renderPanel()

    expect(await screen.findByText(/登录后可以看清每一笔打赏/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '登录查看' })).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/auth/activity-stats')),
    ).toHaveLength(0)
  })

  it('没有打赏记录时给出空状态', async () => {
    rewardHandler = () =>
      Response.json({
        ...sampleChunk,
        totalCount: 0,
        scannedCount: 0,
        scannedCoins: 0,
        byKind: [],
        topRecipients: [],
        topTargets: [],
        firstAt: null,
        lastAt: null,
      })
    renderPanel(0)

    expect(await screen.findByText(/还没有打赏记录/)).toBeInTheDocument()
  })

  it('上游失败时提供重试入口', async () => {
    rewardHandler = () => Response.json({ message: '2libra 服务暂时不可用，请稍后重试' }, { status: 502 })
    renderPanel()

    expect(await screen.findByText('2libra 服务暂时不可用，请稍后重试')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })
})
