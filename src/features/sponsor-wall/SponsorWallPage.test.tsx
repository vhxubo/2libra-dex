import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/features/auth/AuthContext'
import SponsorWallPage from './SponsorWallPage'
import { svgToPngBlob } from './download'

// Mantine 的浮层在测试里不需要真渲染，只看调用参数即可
const { showNotice } = vi.hoisted(() => ({ showNotice: vi.fn() }))
vi.mock('@mantine/notifications', () => ({
  notifications: { show: showNotice, hide: vi.fn(), clean: vi.fn() },
}))

/** 浮层 message 可能是字符串，也可能是「说明 + 原始异常」两段 JSX，统一压成文本。 */
function flattenNode(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(flattenNode).join(' ')
  const children = (node as { props?: { children?: unknown } }).props?.children
  return flattenNode(children)
}

/** 最近一条浮层的正文。 */
function lastNoticeText(): string {
  const call = showNotice.mock.calls.at(-1)?.[0] as { message?: unknown } | undefined
  return flattenNode(call?.message).replace(/\s+/g, ' ').trim()
}
import type { SavedWall, SponsorWallFeatureConfig } from './types'

vi.mock('./download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./download')>()
  return {
    ...actual,
    // jsdom 没有 canvas，导出与上传都只验证调用链，不真的栅格化
    svgToPngBlob: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
  }
})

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
  width: 800,
  maxSponsors: 60,
  pageUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall',
}
let publishBody: unknown = null
let publishError: Response | null = null
/** 模拟连接被掐断：fetch 直接抛 TypeError，拿不到任何响应。 */
let publishNetworkError: Error | null = null
let generateError: Response | null = null
let savedWall: SavedWall | null = null
/** 手动推进的流式生成：测试逐段断言进度，推 done 后正常出预览。 */
let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
let controlledStream = false

/** 把一段 SSE 事件写进手动流。 */
function pushSse(event: string, data: unknown): void {
  const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  streamController?.enqueue(new TextEncoder().encode(chunk))
}

/** 一次性推完的完整 SSE 响应，给不关心中间进度的用例。 */
function ssePreviewResponse(): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const stage of ['scan', 'avatars', 'render']) {
        controller.enqueue(encoder.encode(`event: progress\ndata: ${JSON.stringify({ stage })}\n\n`))
      }
      controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify(preview)}\n\n`))
      controller.close()
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 240" width="800" height="240"><rect class="card"/></svg>'

const preview = {
  username: 'vhxubo',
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
  avatars: { total: 3, loaded: 3, placeholder: 0, reasons: {} },
  updatedAt: '2026-12-09 12:00',
  footerUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall',
  ticket: 'ticket-1',
}

const published = {
  url: 'https://r2.2libra.com/public/abc.png',
  darkUrl: 'https://r2.2libra.com/public/abc-dark.png',
  thumb: null,
  updatedAt: '2026-12-09 12:00',
  stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/vhxubo.svg',
  stablePath: '/sponsor-wall/image/vhxubo.svg',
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
  if (url.includes('/api/sponsor-wall/mine')) {
    return Promise.resolve(Response.json({ wall: savedWall }))
  }
  if (url.includes('/api/sponsor-wall/config')) {
    return Promise.resolve(Response.json(feature))
  }
  if (url.includes('/api/sponsor-wall/gallery')) {
    return Promise.resolve(Response.json({ count: 0, walls: [] }))
  }
  if (url.includes('/api/sponsor-wall/generate/stream')) {
    if (generateError) return Promise.resolve(generateError)
    if (!controlledStream) return Promise.resolve(ssePreviewResponse())
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
      },
    })
    return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }))
  }
  if (url.includes('/api/sponsor-wall/generate')) {
    return Promise.resolve(generateError ?? Response.json(preview))
  }
  if (url.includes('/api/sponsor-wall/publish')) {
    publishBody = JSON.parse(String(init?.body ?? '{}'))
    if (publishNetworkError) return Promise.reject(publishNetworkError)
    if (publishError) return Promise.resolve(publishError)
    return Promise.resolve(Response.json(published))
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = testUser
  publishBody = null
  publishError = null
  publishNetworkError = null
  showNotice.mockClear()
  generateError = null
  savedWall = null
  controlledStream = false
  streamController = null
  feature = {
    enabled: true,
    uploadEnabled: true,
    width: 800,
    maxSponsors: 60,
    pageUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall',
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
    <MemoryRouter>
      <AuthProvider>
        <SponsorWallPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

/** 等图片 onLoad 之后再操作：下载与上传都要等预览加载完成。 */
async function generate() {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: '生成赞助墙' }))
  const image = await screen.findByAltText('赞助墙预览')
  fireEvent.load(image)
  return user
}

describe('SponsorWallPage', () => {
  it('未登录时引导登录并说明需要 read:me', async () => {
    sessionUser = null
    renderPage()
    expect(await screen.findByText('登录后生成你的赞助墙')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /使用 2libra 账号登录/ })).toBeInTheDocument()
    expect(screen.getByText(/read:me/)).toBeInTheDocument()
  })

  it('缺少读取通知的权限时在错误提示旁提供重新授权按钮', async () => {
    generateError = Response.json(
      { message: '2libra 授权缺少读取通知的权限，请重新授权', code: 'insufficient_scope' },
      { status: 403 },
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: '生成赞助墙' }))
    expect(await screen.findByRole('button', { name: '重新授权' })).toBeEnabled()
  })

  it('服务端未开放时给出提示', async () => {
    feature = {
      enabled: false,
      uploadEnabled: false,
      width: 800,
      maxSponsors: 60,
      pageUrl: '',
    }
    renderPage()
    expect(await screen.findByText('赞助墙暂未开放')).toBeInTheDocument()
  })

  it('只有一个生成按钮，固定尺寸不提供任何配置项', async () => {
    renderPage()
    expect(await screen.findByRole('button', { name: '生成赞助墙' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(screen.getByText(/固定 800px 宽 · 按累计打赏取前 60 位/)).toBeInTheDocument()
  })

  it('已有自己的墙时默认展示图片与固定链接，并提供重新生成', async () => {
    savedWall = { ...published, sponsors: 12 }
    renderPage()

    // 展示用地址带版本号，避免浏览器拿上一版的 60 秒缓存；复制出去仍是干净的稳定地址
    const image = await screen.findByAltText('已发布的赞助墙')
    expect(image.getAttribute('src')?.startsWith(`${published.stableUrl}?v=`)).toBe(true)
    expect(screen.getByRole('button', { name: '重新生成' })).toBeInTheDocument()
    expect(screen.getByText(published.stableUrl)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '图片地址' })).toBeInTheDocument()
    expect(screen.getByText(/12 位支持者 · 更新于 2026-12-09 12:00/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /下载 PNG/ })).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).includes('/api/sponsor-wall/mine')),
    ).toBe(true)
  })

  it('重新生成时先保留旧链接，上传后换成新图', async () => {
    savedWall = { ...published, sponsors: 12 }
    const user = userEvent.setup()
    renderPage()
    await screen.findByAltText('已发布的赞助墙')

    await user.click(screen.getByRole('button', { name: '重新生成' }))
    const preview = await screen.findByAltText('赞助墙预览')
    expect(screen.getByText(/下方链接仍指向上一版/)).toBeInTheDocument()
    fireEvent.load(preview)

    const uploadButton = screen.getByRole('button', { name: '上传更新链接' })
    expect(uploadButton).toBeEnabled()
    await user.click(uploadButton)

    expect(await screen.findByRole('button', { name: '已上传' })).toBeDisabled()
    expect(screen.queryByText(/下方链接仍指向上一版/)).not.toBeInTheDocument()
    expect(publishBody).toMatchObject({ ticket: 'ticket-1' })
  })

  it('重新生成失败时不会把已上传的预览误标成上一版', async () => {
    const user = await generate()
    await user.click(screen.getByRole('button', { name: '上传成固定链接' }))
    await screen.findByRole('button', { name: '已上传' })

    // 冷却 / 网络失败：这一版其实早就上传过了，提示必须原样保持「已上传」
    generateError = Response.json({ message: '操作太频繁了，请 4 秒后再试' }, { status: 429 })
    await user.click(screen.getByRole('button', { name: '重新生成' }))

    expect(await screen.findByText(/操作太频繁了/)).toBeInTheDocument()
    expect(screen.queryByText(/下方链接仍指向上一版/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '已上传' })).toBeDisabled()
  })

  it('上传失败后再传成功，仍会把链接换成最新一版', async () => {
    savedWall = { ...published, sponsors: 12 }
    const user = userEvent.setup()
    renderPage()
    await screen.findByAltText('已发布的赞助墙')

    await user.click(screen.getByRole('button', { name: '重新生成' }))
    fireEvent.load(await screen.findByAltText('赞助墙预览'))

    publishError = Response.json({ message: '操作太频繁了，请 8 秒后再试' }, { status: 429 })
    await user.click(screen.getByRole('button', { name: '上传更新链接' }))
    await waitFor(() => expect(lastNoticeText()).toContain('操作太频繁了'))
    // 失败时链接确实还指着上一版，提示保留
    expect(screen.getByText(/下方链接仍指向上一版/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '上传更新链接' })).toBeEnabled()

    publishError = null
    await user.click(screen.getByRole('button', { name: '上传更新链接' }))
    expect(await screen.findByRole('button', { name: '已上传' })).toBeDisabled()
    expect(screen.queryByText(/下方链接仍指向上一版/)).not.toBeInTheDocument()
  })

  it('上传时连接中断会显示具体原因，而不是笼统一句话', async () => {
    const user = await generate()
    publishNetworkError = new TypeError('Failed to fetch')
    await user.click(screen.getByRole('button', { name: '上传成固定链接' }))

    await waitFor(() => expect(lastNoticeText()).toContain('上传没有完成：连接中断或超时'))
    // 原因跟在下面一行，省得再去翻控制台
    expect(lastNoticeText()).toContain('TypeError: Failed to fetch')
    // 没传上去：这一版还没上传，按钮可以再点
    expect(screen.getByRole('button', { name: '上传成固定链接' })).toBeEnabled()
  })

  it('图片导出失败时提示导出失败，而不是含糊的上传失败', async () => {
    const user = await generate()
    vi.mocked(svgToPngBlob).mockRejectedValueOnce(new Error('导出 PNG 失败'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await user.click(screen.getByRole('button', { name: '上传成固定链接' }))

    await waitFor(() => expect(lastNoticeText()).toContain('图片导出失败'))
    expect(lastNoticeText()).toContain('导出 PNG 失败')
    errorSpy.mockRestore()
  })

  it('生成时逐段显示三阶段进度，完成后收起', async () => {
    controlledStream = true
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '生成赞助墙' }))

    // 三段步骤一出现，第一段「扫描打赏通知」处于进行中
    const steps = await screen.findAllByRole('listitem')
    const scan = steps.find((li) => li.textContent?.includes('扫描打赏通知'))
    expect(scan).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText('加载头像')).toBeInTheDocument()
    expect(screen.getByText('渲染图片')).toBeInTheDocument()

    // 服务端推到头像阶段后，进行中标记跟着走
    await act(async () => {
      pushSse('progress', { stage: 'avatars' })
    })
    expect(scan).not.toHaveAttribute('aria-current', 'step')
    const avatars = screen
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('加载头像'))
    expect(avatars).toHaveAttribute('aria-current', 'step')

    // done 事件带结果：预览出现，进度整体收起
    await act(async () => {
      pushSse('progress', { stage: 'render' })
      pushSse('done', preview)
      streamController?.close()
    })
    expect(await screen.findByAltText('赞助墙预览')).toBeInTheDocument()
    expect(screen.queryByText('扫描打赏通知')).not.toBeInTheDocument()
  })

  it('生成后可以下载，并展示左下角路径与更新时间', async () => {
    await generate()
    expect(screen.getByRole('button', { name: /下载 PNG/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /下载 SVG/ })).toBeEnabled()
    expect(
      screen.getByText(/3 位支持者 · 更新于 2026-12-09 12:00/),
    ).toBeInTheDocument()
    expect(screen.getByText(/https:\/\/2libra-dex\.vhxubo\.com\/sponsor-wall/)).toBeInTheDocument()
  })

  it('上传后在图片下方展示真实图片地址与可复制的最简单图片链接', async () => {
    const user = await generate()
    await user.click(screen.getByRole('button', { name: '上传成固定链接' }))

    expect(await screen.findByText(published.stableUrl)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '图片地址' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制链接' })).toBeInTheDocument()
    expect(
      screen.getByText(`![2libra 赞助者墙](${published.stableUrl})`),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制图片链接' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Markdown（主题自适应）' })).toBeInTheDocument()
    const snippets = screen.getAllByText(/<picture>/)
    expect(snippets).toHaveLength(2)
    for (const snippet of snippets) {
      expect(snippet).toHaveTextContent(
        `media="(prefers-color-scheme: dark)" srcset="${published.stableUrl}?theme=dark"`,
      )
      expect(snippet).toHaveTextContent(`<img src="${published.stableUrl}?theme=light"`)
    }
    expect(screen.getByRole('button', { name: '复制 Markdown' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制 HTML' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查看浅色原图' })).toHaveAttribute('href', published.url)
    expect(screen.getByRole('link', { name: '查看深色原图' })).toHaveAttribute('href', published.darkUrl)
    // 真实地址必须挨着图片：出现在支撑者统计行之前
    expect(
      screen
        .getByText(published.stableUrl)
        .compareDocumentPosition(screen.getByText(/3 位支持者/)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(publishBody).toMatchObject({ ticket: 'ticket-1' })
    expect(String((publishBody as { image?: string }).image)).toMatch(/^[A-Za-z0-9+/=]+$/)
    expect(String((publishBody as { darkImage?: string }).darkImage)).toMatch(/^[A-Za-z0-9+/=]+$/)
    expect(screen.getByRole('button', { name: '已上传' })).toBeDisabled()
  })

  it('预览没加载完之前不给下载和上传', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '生成赞助墙' }))
    await screen.findByAltText('赞助墙预览')

    expect(screen.getByRole('button', { name: /下载 PNG/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: '上传成固定链接' })).toBeDisabled()
    expect(screen.getByText('正在加载图片…')).toBeInTheDocument()

    fireEvent.load(screen.getByAltText('赞助墙预览'))
    expect(screen.getByRole('button', { name: /下载 PNG/ })).toBeEnabled()
  })

  it('旧记录只有图床直链时给出最简单图片链接，不显示主题自适应区块', async () => {
    savedWall = { ...published, sponsors: 12, stableUrl: null }
    renderPage()

    const image = await screen.findByAltText('已发布的赞助墙')
    expect(image.getAttribute('src')?.startsWith(`${published.url}?v=`)).toBe(true)
    expect(screen.getByText(`![2libra 赞助者墙](${published.url})`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制图片链接' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Markdown（主题自适应）' })).not.toBeInTheDocument()
    expect(screen.queryByText(/自带深浅色适配/)).not.toBeInTheDocument()
  })

  it('上传缺少 upload 权限时给出重新授权入口', async () => {
    await generate()
    publishError = Response.json(
      {
        message: '2libra 授权缺少上传图片的权限，请重新授权',
        code: 'insufficient_scope',
        required_scope: 'upload',
      },
      { status: 403 },
    )
    fireEvent.load(screen.getByAltText('赞助墙预览'))
    await userEvent.click(await screen.findByRole('button', { name: '上传成固定链接' }))
    expect(
      await screen.findByText('2libra 授权缺少上传图片的权限，请重新授权'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新授权' })).toBeEnabled()
  })

  it('上传不可用时不出上传入口', async () => {
    feature = {
      enabled: true,
      uploadEnabled: false,
      width: 800,
      maxSponsors: 60,
      pageUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall',
    }
    await generate()
    expect(screen.queryByRole('button', { name: '上传成固定链接' })).not.toBeInTheDocument()
  })
})
