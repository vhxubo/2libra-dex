import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import type { OAuthUser } from '@/features/auth/types'
import { resetActivityStatsCache, useActivityStats, type ActivityStats } from './useActivityStats'

const testUser: OAuthUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
}

function sampleStats(count: number): ActivityStats {
  return {
    totalCount: count,
    scannedCount: count,
    scannedAll: count,
    scannedCoins: count * 10,
    complete: true,
    truncated: false,
    interrupted: false,
    firstAt: '2025-01-01T00:00:00.000Z',
    lastAt: '2026-12-01T00:00:00.000Z',
    byKind: [{ kind: 'post', count, coins: count * 10 }],
    byEmoji: [],
    topRecipients: [],
    topTargets: [],
  }
}

let sessionUser: OAuthUser | null = null
let scannedCount = 7
let delay = 0
/** 需要自定义分页/失败场景的用例直接覆盖它。 */
let activityHandler: ((url: URL) => Response) | null = null

const fetchMock = vi.fn((input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/activity-stats')) {
    const body = () => {
      if (activityHandler !== null) return activityHandler(new URL(url, 'https://app'))
      const params = new URL(url, 'https://app').searchParams
      return Response.json({
        username: 'jimmy',
        type: params.get('type'),
        page: 1,
        nextPage: null,
        totalPages: 1,
        ...sampleStats(scannedCount),
      })
    }
    if (delay > 0) {
      return new Promise<Response>((resolve) => setTimeout(() => resolve(body()), delay))
    }
    return Promise.resolve(body())
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

function RewardProbe() {
  const stats = useActivityStats(true, 'reward', null)
  return (
    <div>
      <div data-testid="state">
        {stats.loading
          ? 'loading'
          : stats.error !== null
            ? 'error'
            : (stats.data?.scannedCount ?? 'none')}
      </div>
      <button type="button" onClick={stats.refresh}>
        刷新
      </button>
    </div>
  )
}

/** 三个面板各自一份缓存：打赏、送出 ❤️、收到 👍。 */
function ThreeProbes() {
  const reward = useActivityStats(true, 'reward', null)
  const warm = useActivityStats(true, 'reaction_out', 'heart')
  const good = useActivityStats(true, 'reaction_in', 'link')
  return (
    <div data-testid="counts">
      {[reward, warm, good].map((item) => item.data?.scannedCount ?? 'none').join(',')}
    </div>
  )
}

function renderProbe(node: ReactNode = <RewardProbe />) {
  return render(
    <MemoryRouter>
      <AuthProvider>{node}</AuthProvider>
    </MemoryRouter>,
  )
}

function activityCalls() {
  return fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/auth/activity-stats'))
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  scannedCount = 7
  delay = 0
  activityHandler = null
  resetActivityStatsCache()
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('互动明细缓存', () => {
  it('同一天内反复打开面板只回源一次', async () => {
    const first = renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    first.unmount()

    renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(1)
  })

  it('缓存落盘并带账号 key，换账号重新拉取', async () => {
    const first = renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    first.unmount()

    expect(localStorage.getItem('2libra:activity-stats:jimmy:reward:-')).not.toBeNull()

    sessionUser = { ...testUser, id: 'u2', username: 'bob' }
    renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(2)
    expect(localStorage.getItem('2libra:activity-stats:bob:reward:-')).not.toBeNull()
  })

  it('跨自然日失效后重新拉取', async () => {
    const first = renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    first.unmount()

    scannedCount = 9
    // 第二天同一时刻：自然日变化即视为过期，不看「是否满 24 小时」
    const nextDay = new Date()
    nextDay.setDate(nextDay.getDate() + 1)
    nextDay.setHours(0, 30, 0, 0)
    vi.spyOn(Date, 'now').mockReturnValue(nextDay.getTime())

    renderProbe()
    expect(await screen.findByText('9')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(2)
  })

  it('统计未完成就关掉面板，重新打开不重复请求', async () => {
    delay = 50
    const first = renderProbe()
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('loading'))
    first.unmount()

    // 首次请求仍在飞：重新打开接上同一个请求，而不是重扫一遍
    renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(1)
  })

  it('中途失败的部分结果不算当天已完成，下次打开重扫', async () => {
    activityHandler = (url) => {
      const page = Number(url.searchParams.get('page') ?? '1')
      if (page === 1) {
        return Response.json({
          username: 'jimmy',
          type: 'reward',
          page: 1,
          nextPage: 2,
          totalPages: 40,
          ...sampleStats(7),
          totalCount: 2000,
          complete: false,
        })
      }
      return Response.json({ message: '上游不可用' }, { status: 502 })
    }

    const first = renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    await waitFor(() => expect(activityCalls()).toHaveLength(2))
    first.unmount()

    renderProbe()
    await waitFor(() => expect(activityCalls()).toHaveLength(4))
  })

  it('手动刷新绕过当天缓存', async () => {
    renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()

    scannedCount = 11
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    })

    expect(await screen.findByText('11')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(2)
  })

  it('先展示旧缓存，再更新为当天数据', async () => {
    localStorage.setItem(
      '2libra:activity-stats:jimmy:reward:-',
      JSON.stringify({ data: sampleStats(3), fetchedAt: Date.now() - 26 * 60 * 60 * 1000 }),
    )
    delay = 50
    renderProbe()

    expect(await screen.findByText('3')).toBeInTheDocument()
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(1)
  })

  it('三个面板各自缓存，重复打开不再请求', async () => {
    const first = renderProbe(<ThreeProbes />)
    expect(await screen.findByText('7,7,7')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(3)
    first.unmount()

    renderProbe(<ThreeProbes />)
    expect(await screen.findByText('7,7,7')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(3)
  })

  it('未登录不请求，登录后按账号拉取', async () => {
    sessionUser = null
    const first = renderProbe()
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('none'))
    expect(activityCalls()).toHaveLength(0)
    first.unmount()

    sessionUser = testUser
    renderProbe()
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(activityCalls()).toHaveLength(1)
  })
})
