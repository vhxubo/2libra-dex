import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import SponsorWallPage from './SponsorWallPage'
import type { SponsorWallFeatureConfig } from './types'

const testUser = {
  id: 'u1',
  username: 'vhxubo',
  user_number: '8567',
  avatar_url: null,
  level: 11,
}

let sessionUser: typeof testUser | null = testUser
let feature: SponsorWallFeatureConfig = {
  enabled: true,
  repo: 'vhxubo/2libra-assets',
  branch: 'main',
  maxSponsors: 60,
  maxPages: 40,
}
let walls: unknown[] = []

const generateResult = {
  domain: 'blog.example.com',
  folder: 'sponsors/vhxubo/blog.example.com',
  svgPath: 'sponsors/vhxubo/blog.example.com/wall.svg',
  urls: {
    svg: 'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main/sponsors/vhxubo/blog.example.com/wall.svg',
    raw: 'https://raw.githubusercontent.com/vhxubo/2libra-assets/main/sponsors/vhxubo/blog.example.com/wall.svg',
    page: 'https://github.com/vhxubo/2libra-assets/blob/main/sponsors/vhxubo/blog.example.com/wall.svg',
  },
  sponsors: 3,
  stats: {
    totalCoins: 1200,
    totalTransactions: 8,
    scannedPages: 1,
    totalPages: 1,
    truncated: false,
    skippedSelf: 0,
  },
  updatedAt: '2026-12-09 12:00',
  commit: 'sha-1',
}

let generateBody: unknown = null

const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    return Promise.resolve(
      Response.json({ user: sessionUser }, { status: sessionUser === null ? 401 : 200 }),
    )
  }
  if (url.includes('/api/sponsor-wall/config')) {
    return Promise.resolve(Response.json(feature))
  }
  if (url.includes('/api/sponsor-wall/walls')) {
    return Promise.resolve(Response.json({ username: 'vhxubo', walls }))
  }
  if (url.includes('/api/sponsor-wall/generate')) {
    generateBody = init?.body ?? null
    return Promise.resolve(Response.json(generateResult))
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  generateBody = null
  walls = []
  feature = {
    enabled: true,
    repo: 'vhxubo/2libra-assets',
    branch: 'main',
    maxSponsors: 60,
    maxPages: 40,
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPage() {
  return render(
    <AuthProvider>
      <SponsorWallPage />
    </AuthProvider>,
  )
}

describe('SponsorWallPage', () => {
  it('未登录时引导登录并说明需要 read:economy', async () => {
    sessionUser = null
    renderPage()
    expect(await screen.findByText('登录后生成你的赞助墙')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /使用 2libra 账号登录/ })).toBeInTheDocument()
    expect(screen.getByText(/read:economy/)).toBeInTheDocument()
  })

  it('服务端未配置仓库时给出提示', async () => {
    feature = { enabled: false, repo: null, branch: null, maxSponsors: 0, maxPages: 0 }
    renderPage()
    expect(await screen.findByText('赞助墙暂未开放')).toBeInTheDocument()
  })

  it('填写域名后生成，展示 CDN 链接与预览', async () => {
    const user = userEvent.setup()
    renderPage()

    const domain = await screen.findByLabelText('归属域名')
    await user.type(domain, 'blog.example.com')
    await user.click(screen.getByRole('button', { name: '生成并上传' }))

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/generate'))).toBe(true),
    )
    expect(await screen.findByText(generateResult.urls.svg)).toBeInTheDocument()
    expect(screen.getByAltText('赞助墙预览')).toHaveAttribute(
      'src',
      expect.stringContaining('raw.githubusercontent.com'),
    )
    expect(screen.getByText('已上传')).toBeInTheDocument()

    const body = JSON.parse(String(generateBody ?? '{}')) as Record<string, unknown>
    expect(body).toMatchObject({ domain: 'blog.example.com', width: 800 })
  })

  it('已生成的墙按域名列出', async () => {
    walls = [
      {
        domain: 'blog.example.com',
        folder: 'sponsors/vhxubo/blog.example.com',
        svgPath: 'sponsors/vhxubo/blog.example.com/wall.svg',
        urls: generateResult.urls,
        sponsors: 3,
        updatedAt: '2026-12-09 12:00',
      },
    ]
    renderPage()
    expect(await screen.findByText('3 位支持者 · 2026-12-09 12:00')).toBeInTheDocument()
  })
})
