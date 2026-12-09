import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import type { OAuthUser } from '@/features/auth/types'
import { useEarnedBadges } from './useEarnedBadges'
import { resetUserProgressCache, useUserProgress } from './useUserProgress'

const testUser: OAuthUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
}

let sessionUser: OAuthUser | null = null
let level = 10
let progressStatus = 200
let progressDelay = 0

const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
  void init
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/user-badges')) {
    return Promise.resolve(Response.json({ username: 'jimmy', badges: [] }))
  }
  if (url.includes('/api/auth/user-progress')) {
    if (progressStatus !== 200) {
      return Promise.resolve(Response.json({ message: '上游不可用' }, { status: progressStatus }))
    }
    const body = () =>
      Response.json({
        username: 'jimmy',
        metrics: [{ key: 'level', label: '等级', value: level }],
      })
    if (progressDelay > 0) {
      return new Promise<Response>((resolve) => setTimeout(() => resolve(body()), progressDelay))
    }
    return Promise.resolve(body())
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

function Probe() {
  const { metrics, error, lastUpdated, refresh } = useUserProgress()
  useEarnedBadges()
  return (
    <div>
      <div data-testid="level">{metrics?.find((item) => item.key === 'level')?.value ?? 'none'}</div>
      <div data-testid="error">{String(error)}</div>
      <div data-testid="updated">{lastUpdated ?? 'none'}</div>
      <button type="button" onClick={() => void refresh()}>
        手动刷新
      </button>
    </div>
  )
}

function renderProbe() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </MemoryRouter>,
  )
}

function progressCalls() {
  return fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/auth/user-progress'))
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  level = 10
  progressStatus = 200
  progressDelay = 0
  resetUserProgressCache()
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
})

describe('个人进展刷新', () => {
  it('再次进入页面时后台校验并更新数据', async () => {
    const first = renderProbe()
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('10'))
    first.unmount()

    level = 20
    // 模拟 1 分钟后重新进入，越过后台校验节流窗口
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    renderProbe()

    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('20'))
    expect(progressCalls()).toHaveLength(2)
  })

  it('localStorage 缓存立即展示，网络返回后更新', async () => {
    localStorage.setItem(
      '2libra:user-progress:jimmy',
      JSON.stringify({
        data: [{ key: 'level', label: '等级', value: 7 }],
        // 超过后台校验节流窗口，挂载时会回源更新
        fetchedAt: Date.now() - 60_000,
      }),
    )
    progressDelay = 300
    renderProbe()

    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('7'))
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('10'))
  })

  it('后台刷新失败时保留已有数据且不报错', async () => {
    const first = renderProbe()
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('10'))
    first.unmount()

    level = 99
    progressStatus = 502
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    renderProbe()

    await waitFor(() => expect(progressCalls()).toHaveLength(2))
    expect(screen.getByTestId('level')).toHaveTextContent('10')
    expect(screen.getByTestId('error')).toHaveTextContent('false')
  })

  it('停留期间定时自动刷新', async () => {
    vi.useFakeTimers()
    renderProbe()
    await act(async () => {})
    expect(screen.getByTestId('level')).toHaveTextContent('10')
    expect(progressCalls()).toHaveLength(1)

    level = 30
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    })

    expect(screen.getByTestId('level')).toHaveTextContent('30')
    expect(progressCalls()).toHaveLength(2)
  })

  it('标签页切回可见时校验，隐藏时不请求', async () => {
    const first = renderProbe()
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('10'))
    first.unmount()

    const base = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(base + 60_000)
    renderProbe()
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('10'))
    expect(progressCalls()).toHaveLength(2)

    // 隐藏状态下即使过了校验窗口也不发请求
    vi.spyOn(Date, 'now').mockReturnValue(base + 180_000)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(progressCalls()).toHaveLength(2)

    level = 41
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('41'))
    expect(progressCalls()).toHaveLength(3)
  })

  it('手动刷新绕过缓存并标记更新时间', async () => {
    renderProbe()
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('10'))
    expect(screen.getByTestId('updated')).not.toHaveTextContent('none')

    level = 50
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '手动刷新' }))
    })

    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('50'))
    expect(progressCalls()).toHaveLength(2)
    expect(progressCalls()[1][1]?.cache).toBe('no-store')
  })
})
