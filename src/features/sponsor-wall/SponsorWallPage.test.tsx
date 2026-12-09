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
  uploadEnabled: true,
  repo: 'vhxubo/2libra-assets',
  branch: 'main',
  maxSponsors: 60,
  maxPages: 40,
}
let walls: unknown[] = []
let generateBody: unknown = null

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 240" width="800" height="240"><rect class="card"/></svg>'

const previewResult = {
  uploaded: false,
  domain: 'blog.example.com',
  folder: 'sponsors/vhxubo/blog.example.com',
  svgPath: 'sponsors/vhxubo/blog.example.com/wall.svg',
  svg,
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
  urls: null,
  commit: null,
}

const uploadResult = {
  ...previewResult,
  uploaded: true,
  urls: {
    svg: 'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main/sponsors/vhxubo/blog.example.com/wall.svg',
    raw: 'https://raw.githubusercontent.com/vhxubo/2libra-assets/main/sponsors/vhxubo/blog.example.com/wall.svg',
    page: 'https://github.com/vhxubo/2libra-assets/blob/main/sponsors/vhxubo/blog.example.com/wall.svg',
  },
  commit: 'sha-1',
}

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
    const body = JSON.parse(String(init?.body ?? '{}')) as { upload?: boolean }
    generateBody = body
    return Promise.resolve(Response.json(body.upload === true ? uploadResult : previewResult))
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
    uploadEnabled: true,
    repo: 'vhxubo/2libra-assets',
    branch: 'main',
    maxSponsors: 60,
    maxPages: 40,
  }
  // jsdom 没有 createObjectURL：预览用 blob URL，这里给个固定值即可
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:wall'),
  })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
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

  it('服务端未开放时给出提示', async () => {
    feature = {
      enabled: false,
      uploadEnabled: false,
      repo: null,
      branch: null,
      maxSponsors: 0,
      maxPages: 0,
    }
    renderPage()
    expect(await screen.findByText('赞助墙暂未开放')).toBeInTheDocument()
  })

  it('默认只生成预览：展示图片与下载按钮，不发上传请求', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(await screen.findByLabelText('归属域名'), 'blog.example.com')
    await user.click(screen.getByRole('button', { name: '生成预览' }))

    expect(await screen.findByAltText('赞助墙预览')).toHaveAttribute('src', 'blob:wall')
    expect(screen.getByRole('button', { name: /下载 PNG/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /下载 SVG/ })).toBeInTheDocument()
    expect(screen.getByText('仅本地预览')).toBeInTheDocument()
    // 没上传就不展示 CDN 链接，而是给出上传入口
    expect(screen.queryByText(/cdn\.jsdelivr\.net/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /上传到 GitHub/ })).toBeInTheDocument()

    expect(generateBody).toMatchObject({ domain: 'blog.example.com', width: 800, upload: false })
  })

  it('点「生成并上传」后展示 CDN 链接与 Markdown 片段', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(await screen.findByLabelText('归属域名'), 'blog.example.com')
    await user.click(screen.getByRole('button', { name: '生成并上传' }))

    await waitFor(() => expect(generateBody).toMatchObject({ upload: true }))
    expect(await screen.findByText(uploadResult.urls.svg)).toBeInTheDocument()
    expect(screen.getByText('已提交到 GitHub')).toBeInTheDocument()
    expect(screen.getByText(/嵌进 README/)).toBeInTheDocument()
  })

  it('上传未配置时隐藏上传入口，只保留预览与下载', async () => {
    feature = {
      enabled: true,
      uploadEnabled: false,
      repo: null,
      branch: null,
      maxSponsors: 60,
      maxPages: 40,
    }
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByLabelText('归属域名')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '生成并上传' })).not.toBeInTheDocument()
    expect(screen.queryByText('已上传的墙')).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('归属域名'), 'blog.example.com')
    await user.click(screen.getByRole('button', { name: '生成预览' }))
    expect(await screen.findByRole('button', { name: /下载 PNG/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /上传到 GitHub/ })).toBeDisabled()
  })

  it('已上传的墙按域名列出', async () => {
    walls = [
      {
        domain: 'blog.example.com',
        folder: 'sponsors/vhxubo/blog.example.com',
        svgPath: 'sponsors/vhxubo/blog.example.com/wall.svg',
        urls: uploadResult.urls,
        sponsors: 3,
        updatedAt: '2026-12-09 12:00',
      },
    ]
    renderPage()
    expect(await screen.findByText('3 位支持者 · 2026-12-09 12:00')).toBeInTheDocument()
  })
})
