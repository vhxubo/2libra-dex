import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import { resetReportCache } from './useReport'
import ReportPage from './ReportPage'
import type { UserReport } from './types'

// 图表与关系网络用轻量替身：jsdom 里 Recharts / React Flow 的尺寸测量既慢又会刷警告，
// 这里只验证页面结构与数据，图表本身由构建与人工验收覆盖。
vi.mock('recharts', () => {
  const Stub = () => null
  return {
    ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    ComposedChart: Stub,
    BarChart: Stub,
    PieChart: Stub,
    Pie: Stub,
    Cell: Stub,
    XAxis: Stub,
    YAxis: Stub,
    CartesianGrid: Stub,
    Tooltip: Stub,
    Bar: Stub,
    Line: Stub,
  }
})

// 词云用 canvas 量文字，jsdom 没有 2d context；这里只验证页面结构，布局交给浏览器。
vi.mock('@visx/wordcloud', () => ({
  Wordcloud: ({
    words,
    children,
  }: {
    words: Array<{ text: string; size: number }>
    children: (words: Array<{ text: string; x: number; y: number; rotate: number; size: number }>) => ReactNode
  }) => (
    <>
      {children(words.map((word) => ({ text: word.text, x: 10, y: 10, rotate: 0, size: word.size })))}
    </>
  ),
}))

vi.mock('@xyflow/react', () => {
  const Stub = () => null
  return {
    ReactFlow: ({ nodes }: { nodes: Array<unknown> }) => (
      <div data-testid="relationship-network">{nodes.length}</div>
    ),
    Background: Stub,
    Controls: Stub,
    Handle: Stub,
    Position: { Top: 'top', Bottom: 'bottom' },
  }
})

const testUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 5,
}

const report: UserReport = {
  username: 'jimmy',
  generatedAt: '2026-12-11T02:00:00.000Z',
  window: { start: '2026-12-04', end: '2026-12-10', days: 7 },
  profile: {
    username: 'jimmy',
    displayName: null,
    avatarUrl: null,
    level: 5,
    isPro: false,
    followerCount: 50,
    followingCount: 30,
    postCount: 10,
    commentCount: 100,
    homeView: 1000,
    equippedBadges: [{ name: '硅基认可', iconUrl: 'https://x/a.svg' }],
  },
  posts: [
    {
      shortId: 'p1',
      title: '帖子一',
      nodeName: '职场',
      nodeSlug: 'work',
      createdAt: '2026-12-09T10:00:00+08:00',
      words: 100,
      content: '正文内容',
      commentCount: 3,
      path: '/post/work/p1',
    },
  ],
  comments: [
    {
      id: 'c1',
      postShortId: 'p9',
      postTitle: '别人的帖子',
      nodeName: '职场',
      createdAt: '2026-12-10T09:00:00+08:00',
      words: 20,
      path: '/post/work/p9?commentId=c1',
    },
  ],
  notifications: [
    {
      id: 'n1',
      type: 'reply',
      at: '2026-12-09T12:00:00+08:00',
      from: { id: 'u2', username: 'alice', avatarUrl: null, isPro: false },
      title: '帖子一',
      excerpt: '写得不错',
      path: '/post/work/p1',
      amount: null,
      level: null,
      badgeName: null,
      reaction: null,
    },
    {
      id: 'n3',
      type: 'follow',
      at: '2026-12-06T08:00:00+08:00',
      from: { id: 'u5', username: 'carol', avatarUrl: null, isPro: false },
      title: null,
      excerpt: null,
      path: null,
      amount: null,
      level: null,
      badgeName: null,
      reaction: null,
    },
  ],
  transactions: [
    {
      id: 't1',
      at: '2026-12-09T10:00:00+08:00',
      amount: -60,
      reason: 'post',
      title: '帖子一',
      path: '/post/work/p1',
      comment: null,
      commentText: null,
      discount: { base: 120, saved: 60, extra: 0 },
      person: null,
    },
    {
      id: 't3',
      at: '2026-12-10T11:00:00+08:00',
      amount: 100,
      reason: 'receive_reward',
      title: '帖子一',
      path: '/post/work/p1',
      comment: null,
      commentText: null,
      discount: null,
      person: { id: 'u4', username: 'bob', avatarUrl: null, isPro: false },
    },
  ],
  badges: [
    {
      code: 'silicon',
      name: '硅基认可',
      iconUrl: 'https://x/a.svg',
      iconUrlLarge: null,
      achievedAt: '2026-12-05T01:00:00.000Z',
      level: 1,
      description: null,
    },
  ],
  followers: [
    { username: 'carol', avatarUrl: null, isPro: false, isFollowing: true, followedAt: null },
  ],
  errors: [],
  coverage: {
    notifications: { scanned: 2, truncated: false, error: null },
    coins: { scanned: 2, truncated: false, error: null },
    posts: { scanned: 1, truncated: false, error: null },
    comments: { scanned: 1, truncated: false, error: null },
    followers: { scanned: 1, truncated: false, error: null },
  },
}

/** 逐条推送的 SSE 响应，用来验证加载中的实时进度。 */
function sseResponse(
  events: Array<{ event: string; data: unknown }>,
  delayMs = 30,
): Response {
  const encoder = new TextEncoder()
  const frames = events.map(
    ({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
  )
  let index = 0
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index >= frames.length) {
        controller.close()
        return
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      controller.enqueue(encoder.encode(frames[index]))
      index += 1
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
}

let sessionUser: typeof testUser | null = null
let reportResponse: () => Response = () => Response.json(report)

const fetchMock = vi.fn((input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/report')) return Promise.resolve(reportResponse())
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  reportResponse = () => Response.json(report)
  resetReportCache()
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ReportPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('ReportPage', { timeout: 20000 }, () => {
  it('展示一句话概览与七个区块', async () => {
    renderPage()

    expect(
      await screen.findByText('这 7 天发了 1 帖、1 条评论，被 2 人回应，净赚 40 金币。'),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '产出' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '帖子表现' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '沟通' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '关系' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '金币' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '徽章与等级' })).toBeInTheDocument()
    // 原始数据导出与 AI 指示词区块
    expect(screen.getByRole('heading', { name: '交给 AI 分析' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '俏皮画像' })).toBeInTheDocument()
    // 影响区块已移除
    expect(screen.queryByRole('heading', { name: '影响' })).not.toBeInTheDocument()
    // 互动对象按亲密度排名
    expect(screen.getByText('@alice')).toBeInTheDocument()
    // 帖子表现：字数 / 回复数
    expect(screen.getAllByText('100').length).toBeGreaterThan(0)
    expect(screen.getAllByText('3').length).toBeGreaterThan(0)
    expect(screen.getAllByRole('link', { name: '帖子一' }).length).toBeGreaterThan(0)
    // 关系网络已挂到沟通右侧
    expect(screen.getByTestId('relationship-network')).toBeInTheDocument()
    // 数据窗口固定到昨天
    expect(screen.getAllByText(/12 月 4 日 — 12 月 10 日/).length).toBeGreaterThan(0)
    // 正常报告不需要重新生成
    expect(screen.queryByRole('button', { name: '重新生成' })).not.toBeInTheDocument()
  })

  it('降级报告才有重新生成按钮，点击后带 force=1 绕过服务端缓存', async () => {
    reportResponse = () =>
      Response.json({
        ...report,
        degraded: true,
        errors: ['通知：2libra 服务暂时不可用，请稍后重试'],
      })
    renderPage()

    expect(await screen.findByText('数据源有缺失，可重新生成')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: '重新生成' })
    fireEvent.click(button)

    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/api/auth/report/stream'),
      )
      expect(calls.length).toBeGreaterThan(1)
      expect(calls.some(([input]) => String(input).includes('force=1'))).toBe(true)
    })
  })

  it('切到近 3 天会排除更早的粉丝事件，且不重复请求', async () => {
    renderPage()
    await screen.findByText(/这 7 天发了 1 帖/)

    fireEvent.click(screen.getByRole('tab', { name: '近 3 天' }))

    expect(await screen.findByText(/这 3 天发了 1 帖/)).toBeInTheDocument()
    expect(screen.getByText('这段时间没有新粉丝。')).toBeInTheDocument()
    const reportCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/api/auth/report'),
    )
    expect(reportCalls).toHaveLength(1)
  })

  it('缺少授权时给出重新授权入口', async () => {
    reportResponse = () =>
      Response.json(
        { message: '2libra 授权缺少读取通知的权限', code: 'insufficient_scope', required_scope: 'read:me' },
        { status: 403 },
      )
    renderPage()

    expect(await screen.findByText('2libra 授权缺少读取通知的权限')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '授权查看' })).toBeInTheDocument()
  })

  it('未登录时展示登录入口', async () => {
    sessionUser = null
    renderPage()

    expect(await screen.findByText('生成你的创作周报')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '登录查看' })).toBeInTheDocument()
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes('/api/auth/report')),
      ).toBe(false),
    )
  })

  it('流式生成时展示实时进度，完成后渲染完整报告', async () => {
    reportResponse = () =>
      sseResponse([
        { event: 'progress', data: { stage: 'profile', status: 'done', label: '账号资料' } },
        {
          event: 'progress',
          data: {
            stage: 'notifications',
            status: 'progress',
            label: '通知',
            page: 2,
            scanned: 86,
          },
        },
        { event: 'done', data: { report, cache: 'miss' } },
      ])
    renderPage()

    expect(await screen.findByText('通知 · 第 2 页 · 已扫 86 条')).toBeInTheDocument()
    expect(screen.getByText('1/7')).toBeInTheDocument()
    expect(await screen.findByText(/这 7 天发了 1 帖/)).toBeInTheDocument()
    expect(screen.queryByText('通知 · 第 2 页 · 已扫 86 条')).not.toBeInTheDocument()
  })

  it('流式 error 事件给出重新授权入口', async () => {
    reportResponse = () =>
      sseResponse([
        {
          event: 'error',
          data: {
            message: '2libra 授权缺少读取通知的权限',
            status: 403,
            code: 'insufficient_scope',
            required_scope: 'read:me',
          },
        },
      ])
    renderPage()

    expect(await screen.findByText('2libra 授权缺少读取通知的权限')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '授权查看' })).toBeInTheDocument()
  })
})
