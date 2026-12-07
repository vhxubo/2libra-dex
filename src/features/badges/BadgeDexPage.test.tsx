import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import type { OAuthUser } from '@/features/auth/types'
import BadgeDexPage from './BadgeDexPage'
import { resetEarnedBadgesCache } from './useEarnedBadges'
import { resetActivityStatsCache } from '@/features/economy/useActivityStats'
import { resetUserProgressCache } from './useUserProgress'

const testUser: OAuthUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
}

let sessionUser: OAuthUser | null = null
let userBadges: string[] = []
let userBadgesFail = false
let userProgressFail: { status: number; message: string } | null = null
let userProgressMetrics: unknown = [
  { key: 'level', label: '等级', value: 10 },
  { key: 'top_floor_count', label: '前排评论数', value: 101 },
  { key: 'tip_out_coins', label: '累计打赏金币数', value: 5000 },
]

/** 互动流水分段：打赏与表情共用同一端点，按 type 返回不同口径的样例。 */
function activityChunk(url: string): Record<string, unknown> {
  const type = new URL(url, 'https://app').searchParams.get('type')
  if (type === 'reaction-out' || type === 'reaction-in') {
    return {
      username: 'jimmy',
      type,
      page: 1,
      nextPage: null,
      totalPages: 1,
      totalCount: 8,
      scannedCount: 6,
      scannedCoins: 12,
      firstAt: '2026-02-01T00:00:00.000Z',
      lastAt: '2026-11-01T00:00:00.000Z',
      byKind: [{ kind: 'post', count: 6, coins: 12 }],
      byEmoji: [
        { kind: type === 'reaction-in' ? 'link' : 'heart', emoji: null, count: 6 },
      ],
      topRecipients:
        type === 'reaction-in'
          ? [{ id: 'u5', username: 'erin', avatarUrl: null, count: 6, coins: 12 }]
          : [],
      topTargets: [
        {
          path: '/post/dev/warm',
          title: '表态最多的帖子',
          excerpt: null,
          kind: 'post',
          count: 6,
          coins: 12,
        },
      ],
    }
  }
  return {
    username: 'jimmy',
    type: 'reward',
    page: 1,
    nextPage: null,
    totalPages: 1,
    totalCount: 3,
    scannedCount: 3,
    scannedCoins: 120,
    firstAt: '2026-01-01T00:00:00.000Z',
    lastAt: '2026-11-01T00:00:00.000Z',
    byKind: [
      { kind: 'post', count: 2, coins: 100 },
      { kind: 'comment', count: 1, coins: 20 },
    ],
    byEmoji: [],
    topRecipients: [],
    topTargets: [
      {
        path: '/post/dev/abc',
        title: '打赏最多的帖子',
        excerpt: null,
        kind: 'post',
        count: 2,
        coins: 100,
      },
    ],
  }
}

const fetchMock = vi.fn((input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/user-badges')) {
    if (userBadgesFail) {
      return Promise.resolve(Response.json({ message: '上游不可用' }, { status: 502 }))
    }
    return Promise.resolve(Response.json({ username: 'jimmy', badges: userBadges }))
  }
  if (url.includes('/api/auth/user-progress')) {
    if (userProgressFail !== null) {
      return Promise.resolve(
        Response.json({ message: userProgressFail.message }, { status: userProgressFail.status }),
      )
    }
    return Promise.resolve(Response.json({ username: 'jimmy', metrics: userProgressMetrics }))
  }
  if (url.includes('/api/auth/activity-stats')) {
    return Promise.resolve(Response.json(activityChunk(url)))
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = null
  userBadges = []
  userBadgesFail = false
  userProgressFail = null
  userProgressMetrics = [
    { key: 'level', label: '等级', value: 10 },
    { key: 'top_floor_count', label: '前排评论数', value: 101 },
    { key: 'tip_out_coins', label: '累计打赏金币数', value: 5000 },
  ]
  resetEarnedBadgesCache()
  resetUserProgressCache()
  resetActivityStatsCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPage(initialEntry = '/badges') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <BadgeDexPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

function getCardNames(): string[] {
  return screen.getAllByTestId('badge-card').map((card) => {
    const heading = within(card).getByRole('heading')
    return heading.textContent ?? ''
  })
}

describe('BadgeDexPage', () => {
  it('默认卡片视图展示全部 34 条数据的计数、更新时间与第一页 20 张卡片', () => {
    renderPage()
    expect(screen.getByTestId('result-count').textContent).toContain('34')
    expect(screen.getByText(/数据更新于 \d{4}-\d{2}-\d{2}/)).toBeInTheDocument()
    expect(screen.getAllByTestId('badge-card')).toHaveLength(20)
    expect(screen.getByTestId('page-status').textContent).toBe('第 1 / 2 页')
  })

  it('切换表格视图，两种视图首页结果一致', () => {
    renderPage()
    const cardNames = getCardNames()

    fireEvent.click(screen.getByRole('button', { name: '表格' }))
    const rows = screen.getAllByTestId('badge-row')
    expect(rows).toHaveLength(20)
    expect(screen.queryAllByTestId('badge-card')).toHaveLength(0)
    expect(screen.queryByTestId('badge-grid')).not.toBeInTheDocument()
    expect(rows[0].textContent).toContain(cardNames[0])
    expect(screen.queryByRole('columnheader', { name: '获得率' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: '属性类型' })).not.toBeInTheDocument()
    expect(rows[0].textContent).not.toContain('%')
    // 图标大小开关只属于卡片视图，表格视图下隐藏
    expect(screen.queryByRole('group', { name: '卡片图标大小' })).not.toBeInTheDocument()
  })

  it('开关切换卡片大/小图标并写入 URL', async () => {
    const user = userEvent.setup()
    renderPage()

    const firstImg = () =>
      screen.getAllByTestId('badge-card')[0].querySelector('img') as HTMLImageElement
    expect(firstImg().getAttribute('src')).toContain('/badge/svg/')

    await user.click(screen.getByRole('button', { name: '大图标' }))

    expect(firstImg().getAttribute('src')).toMatch(/\/badge\/[^/]+\.svg$/)
    expect(firstImg().className).toContain('size-20')

    await user.click(screen.getByRole('button', { name: '小图标' }))

    expect(firstImg().getAttribute('src')).toContain('/badge/svg/')
  })

  it('URL 带 icon=large 时直接渲染大图标', () => {
    renderPage('/badges?icon=large')
    const img = screen.getAllByTestId('badge-card')[0].querySelector('img') as HTMLImageElement
    expect(img.getAttribute('src')).toMatch(/\/badge\/[^/]+\.svg$/)
    expect(img.className).toContain('size-20')
  })

  it('详情弹窗图标跟随页面大小图标开关', async () => {
    const user = userEvent.setup()
    renderPage('/badges?icon=large')

    await user.click(screen.getByRole('button', { name: '查看 2Libra 一周年！ 详情' }))
    const dialogImg = screen.getByRole('dialog').querySelector('img') as HTMLImageElement
    expect(dialogImg.getAttribute('src')).toMatch(/\/badge\/[^/]+\.svg$/)
    expect(dialogImg.className).toContain('size-24')

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭弹窗' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // 切回小图标后重新打开详情，弹窗同步展示小图标
    await user.click(screen.getByRole('button', { name: '小图标' }))
    await user.click(screen.getByRole('button', { name: '查看 2Libra 一周年！ 详情' }))
    const smallImg = screen.getByRole('dialog').querySelector('img') as HTMLImageElement
    expect(smallImg.getAttribute('src')).toContain('/badge/svg/')
    expect(smallImg.className).toContain('size-16')
  })

  it('制作 GIF 入口把所选徽章和图标模式带到独立页面', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: '制作动图' }))
    const cards = screen.getAllByTestId('badge-card')
    await user.click(cards[0])
    await user.click(cards[1])
    await user.click(screen.getByRole('button', { name: '生成 GIF' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '徽章图鉴' })).toBeInTheDocument()
  })

  it('点击卡片打开详情弹窗，展示条件与属性，可关闭', async () => {
    const user = userEvent.setup()
    renderPage()

    // 未登录时没有进展数据，默认排序退化为名称升序，首页第一张是「2Libra 一周年！」
    await user.click(screen.getByRole('button', { name: '查看 2Libra 一周年！ 详情' }))
    const dialog = screen.getByRole('dialog')
    expect(
      within(dialog).getByText('2026 年 8 月 26 日（含）发布过一篇帖子或一条评论的用户。'),
    ).toBeInTheDocument()
    expect(within(dialog).queryByText('29.72%')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('获得率')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('属性类型')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('佩戴属性')).not.toBeInTheDocument()
    expect(within(dialog).getByText('属性说明')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '复制详情链接' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: '关闭弹窗' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('URL 带 badge 参数时刷新直接打开详情弹窗', () => {
    renderPage('/badges?badge=followers')
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('篝火')).toBeInTheDocument()
  })

  it('未知徽章链接给出提示', () => {
    renderPage('/badges?badge=ghost_badge')
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('未找到该徽章')).toBeInTheDocument()
    expect(within(dialog).getByText(/ghost_badge/)).toBeInTheDocument()
  })

  it('搜索无结果时提供清空筛选入口', async () => {
    const user = userEvent.setup()
    renderPage()
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索徽章' }), {
      target: { value: '绝不存在的徽章xyz' },
    })

    expect(screen.getByText('没有匹配的徽章')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: '清空筛选' })[0])
    expect(screen.getByTestId('result-count').textContent).toContain('34')
    expect(screen.getAllByTestId('badge-card')).toHaveLength(20)
  })

  it('等级多选筛选并显示已选条件', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: /等级 · 全部/ }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: /T0/ }))
    expect(screen.getByTestId('result-count').textContent).toContain('15')
    await user.click(screen.getByRole('menuitemcheckbox', { name: /T3/ }))
    expect(screen.getByTestId('result-count').textContent).toContain('18')

    expect(screen.getByText('等级 T0')).toBeInTheDocument()
    expect(screen.getByText('等级 T3')).toBeInTheDocument()
    await user.keyboard('{Escape}')
  })

  it('分页翻页与 URL 页码超界回正', async () => {
    const user = userEvent.setup()
    const first = renderPage()
    await user.click(screen.getByRole('button', { name: '下一页' }))
    expect(screen.getByTestId('page-status').textContent).toBe('第 2 / 2 页')
    // 每页 20 条，第 2 页从名称升序的第 21 枚「前排打手」开始
    expect(getCardNames()[0]).toBe('前排打手')
    first.unmount()

    renderPage('/badges?page=999')
    await waitFor(() =>
      expect(screen.getByTestId('page-status').textContent).toBe('第 2 / 2 页'),
    )
  })

  it('切换每页条数后可一页展示全部 34 条', async () => {
    const user = userEvent.setup()
    renderPage('/badges?view=table')

    await user.click(screen.getByRole('button', { name: /条 \/ 页/ }))
    await user.click(screen.getByRole('menuitemradio', { name: '60 条 / 页' }))
    expect(screen.getAllByTestId('badge-row')).toHaveLength(34)
    expect(screen.getByTestId('page-status').textContent).toBe('第 1 / 1 页')
  })

  it('徽章图片加载失败时显示占位', () => {
    const { container } = renderPage()
    const img = container.querySelector('[data-testid="badge-card"] img')
    expect(img).not.toBeNull()
    fireEvent.error(img!)
    expect(screen.getAllByTitle('图片加载失败').length).toBeGreaterThan(0)
  })

  it('未登录时不展示获得状态筛选与标记', async () => {
    renderPage()
    await waitFor(() => expect(screen.queryByTestId('owned-count')).not.toBeInTheDocument())
    expect(screen.queryByRole('group', { name: '获得状态' })).not.toBeInTheDocument()
    expect(screen.queryAllByTestId('earned-chip')).toHaveLength(0)
  })

  it('登录后展示已获得标记与数量，可按获得状态筛选', async () => {
    const user = userEvent.setup()
    sessionUser = testUser
    // 2libra 一周年！（2libra_1）与篝火（followers）为已获得
    userBadges = ['2libra_1', 'followers']
    // 固定按名称升序，避免默认的进展排序影响首张卡片
    renderPage('/badges?sort=name-asc')

    const ownedCount = await screen.findByTestId('owned-count')
    expect(ownedCount.textContent).toContain('2')
    // 名称升序首页第一张「2Libra 一周年！」带已获得标记
    const firstCard = screen.getAllByTestId('badge-card')[0]
    expect(within(firstCard).getByTestId('earned-chip')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /已获得/ }))
    expect(screen.getByTestId('result-count').textContent).toContain('2')
    expect(screen.getAllByTestId('badge-card')).toHaveLength(2)
    // 筛选后列表里每张卡片都带已获得标记
    expect(screen.getAllByTestId('earned-chip')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: /未获得/ }))
    expect(screen.getByTestId('result-count').textContent).toContain('32')

    await user.click(screen.getByRole('button', { name: /^全部/ }))
    expect(screen.getByTestId('result-count').textContent).toContain('34')
  })

  it('表格视图登录后增加获得状态列', async () => {
    sessionUser = testUser
    userBadges = ['2libra_1']
    // 固定名称升序，首行才是已获得的「2Libra 一周年！」
    renderPage('/badges?view=table&sort=name-asc')

    await screen.findByTestId('owned-count')
    expect(screen.getByRole('columnheader', { name: '获得状态' })).toBeInTheDocument()
    const rows = screen.getAllByTestId('badge-row')
    expect(within(rows[0]).getByTestId('earned-chip')).toBeInTheDocument()
    expect(within(rows[1]).queryByTestId('earned-chip')).not.toBeInTheDocument()
  })

  it('手动刷新绕过缓存并更新获得状态', async () => {
    const user = userEvent.setup()
    sessionUser = testUser
    userBadges = ['2libra_1']
    renderPage()

    expect((await screen.findByTestId('owned-count')).textContent).toContain('1')
    userBadges = ['2libra_1', 'followers']
    await user.click(screen.getByRole('button', { name: '刷新获得状态' }))

    await waitFor(() => expect(screen.getByTestId('owned-count').textContent).toContain('2'))
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/auth/user-badges')),
    ).toHaveLength(2)
  })

  it('手动刷新同步更新个人进展与更新时间', async () => {
    sessionUser = testUser
    renderPage('/badges?badge=level_10')

    const dialog = () => within(screen.getByRole('dialog'))
    await waitFor(() => expect(dialog().getByText(/10 \/ ≥10/)).toBeInTheDocument())
    expect(screen.getByTestId('user-data-updated')).toBeInTheDocument()

    userProgressMetrics = [{ key: 'level', label: '等级', value: 1 }]
    fireEvent.click(screen.getByRole('button', { name: '刷新获得状态' }))

    await waitFor(() => expect(dialog().getByText(/1 \/ ≥10/)).toBeInTheDocument())
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/auth/user-progress')),
    ).toHaveLength(2)
  })

  it('刷新失败保留旧状态，并可在页面内重试', async () => {
    const user = userEvent.setup()
    sessionUser = testUser
    userBadges = ['2libra_1']
    renderPage()

    expect((await screen.findByTestId('owned-count')).textContent).toContain('1')
    userBadgesFail = true
    await user.click(screen.getByRole('button', { name: '刷新获得状态' }))

    expect(await screen.findByText('刷新失败，保留上次结果')).toBeInTheDocument()
    expect(screen.getByTestId('owned-count').textContent).toContain('1')
    expect(screen.getByRole('button', { name: '重试获取' })).toBeInTheDocument()

    userBadgesFail = false
    userBadges = ['2libra_1', 'followers']
    await user.click(screen.getByRole('button', { name: '重试获取' }))

    await waitFor(() => expect(screen.getByTestId('owned-count').textContent).toContain('2'))
    expect(screen.queryByTestId('earned-error')).not.toBeInTheDocument()
  })

  it('登录后默认按我的进展从高到低排序，无法量化的徽章排在最后', async () => {
    sessionUser = testUser
    renderPage()

    // 常量：等级 10（已达）、前排评论 101（已达）、累计打赏 5000（需超过 5000 才算达成）
    // 前两枚进度同为 100%，按名称升序排列；慷慨解囊为 5000/5001 紧随其后
    await waitFor(() => expect(getCardNames()[0]).toBe('等级丰碑'))
    expect(getCardNames().slice(0, 3)).toEqual(['等级丰碑', '前排打手', '慷慨解囊'])
  })

  it('兼容旧版接口下发的数字字符串常量', async () => {
    sessionUser = testUser
    userProgressMetrics = [
      { key: 'level', label: '等级', value: '10' },
      { key: 'top_floor_count', label: '前排评论数', value: '101' },
    ]
    renderPage()

    // 两项都解析为已达成的 100%，排在最前；未解析时首张会是名称最小的「2Libra 一周年！」
    await waitFor(() => expect(getCardNames().slice(0, 2)).toEqual(['等级丰碑', '前排打手']))
  })

  it('不再展示「我的进展」汇总卡片', async () => {
    sessionUser = testUser
    renderPage()

    await screen.findByTestId('owned-count')
    expect(screen.queryByTestId('progress-panel')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '我的进展' })).not.toBeInTheDocument()
  })

  it('个人常量接口返回 401 时页面仍可浏览，并提供重新登录入口', async () => {
    sessionUser = testUser
    userProgressFail = { status: 401, message: '2libra 登录态已过期，请重新登录' }
    renderPage()

    await screen.findByTestId('owned-count')
    expect(screen.getAllByTestId('badge-card')).toHaveLength(20)
    expect(screen.getByTestId('relogin')).toBeInTheDocument()
    expect(screen.getByTestId('progress-unauthorized')).toHaveTextContent('2libra 登录态已过期')
  })

  it('详情弹窗展示徽章对应的归一化条件与当前进度', async () => {
    sessionUser = testUser
    renderPage('/badges?badge=go_scout_ahead')

    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByText('我的进展')).toBeInTheDocument(),
    )
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('我的进展')).toBeInTheDocument()
    expect(dialog.getByText('已达获取条件')).toBeInTheDocument()
    expect(dialog.getByText('101 / >100')).toBeInTheDocument()
  })

  it('无法量化的徽章不展示进展，也不解释原因', async () => {
    sessionUser = testUser
    renderPage('/badges?badge=capybara')

    const dialog = within(await screen.findByRole('dialog'))
    await waitFor(() => expect(dialog.getByText('获取条件')).toBeInTheDocument())
    expect(dialog.queryByText('我的进展')).not.toBeInTheDocument()
    expect(dialog.queryByText(/无法量化/)).not.toBeInTheDocument()
    expect(dialog.queryByText(/个人常量无法判断/)).not.toBeInTheDocument()
  })

  it('初次获取失败时显示重试入口', async () => {
    const user = userEvent.setup()
    sessionUser = testUser
    userBadgesFail = true
    renderPage()

    expect(await screen.findByTestId('earned-error')).toHaveTextContent('获得状态获取失败')
    userBadgesFail = false
    userBadges = ['2libra_1']
    await user.click(screen.getByRole('button', { name: '重试获取' }))

    expect((await screen.findByTestId('owned-count')).textContent).toContain('1')
    expect(screen.queryByTestId('earned-error')).not.toBeInTheDocument()
  })

  it('慷慨解囊详情展示打赏去向与消耗最多的地方', async () => {
    sessionUser = testUser
    renderPage('/badges?badge=open_handed')

    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('打赏去向')).toBeInTheDocument()
    expect(await dialog.findByText('打赏最多的帖子')).toBeInTheDocument()
    expect(dialog.queryByText('打赏最多的人')).not.toBeInTheDocument()
    expect(dialog.getByText(/2 笔 · 100 金币/)).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/auth/activity-stats')),
    ).toHaveLength(1)
  })

  it('温暖的人详情展示送出 ❤️ 的去向，并按 reaction-out 请求流水', async () => {
    sessionUser = testUser
    renderPage('/badges?badge=warm_hearted')

    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('❤️ 送到了哪')).toBeInTheDocument()
    expect(dialog.queryByText('送给最多的人')).not.toBeInTheDocument()
    expect(dialog.queryByText('@erin')).not.toBeInTheDocument()

    const calls = fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((url) => url.includes('/api/auth/activity-stats'))
    expect(calls).toHaveLength(1)
    const params = new URL(calls[0], 'https://app').searchParams
    expect(params.get('type')).toBe('reaction-out')
    expect(params.get('emoji')).toBe('heart')
  })

  it('观点不错详情展示收到 👍 的来源，并按 reaction-in 请求流水', async () => {
    sessionUser = testUser
    renderPage('/badges?badge=good_point')

    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('👍 是谁给的')).toBeInTheDocument()
    expect(await dialog.findByText('谁给的最多')).toBeInTheDocument()

    const calls = fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((url) => url.includes('/api/auth/activity-stats'))
    expect(calls).toHaveLength(1)
    const params = new URL(calls[0], 'https://app').searchParams
    expect(params.get('type')).toBe('reaction-in')
    expect(params.get('emoji')).toBe('link')
  })

  it('其他徽章详情不请求打赏流水', async () => {
    sessionUser = testUser
    renderPage('/badges?badge=followers')

    const dialog = within(await screen.findByRole('dialog'))
    await waitFor(() => expect(dialog.getByText('获取条件')).toBeInTheDocument())
    expect(dialog.queryByText('打赏去向')).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/auth/activity-stats')),
    ).toHaveLength(0)
  })
})
