import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AuthCallbackPage from './AuthCallbackPage'
import { AuthProvider } from './AuthContext'
import { SiteHeader } from '@/app/SiteHeader'

const testUser = {
  id: 'u1',
  username: 'jimmy',
  user_number: 'u_123',
  avatar_url: null,
  level: 4,
}

let sessionUser: typeof testUser | null = null
let sessionUnavailable = false
let exchangeHandler: () => Response = () => Response.json({ user: testUser })

const fetchMock = vi.fn((...args: [RequestInfo | URL, RequestInit?]): Promise<Response> => {
  const input = args[0]
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/api/auth/config')) {
    return Promise.resolve(Response.json({ client_id: 'cid', redirect_uri: 'https://app/cb' }))
  }
  if (url.includes('/api/auth/session')) {
    if (sessionUnavailable) return Promise.resolve(Response.json({}, { status: 502 }))
    return Promise.resolve(Response.json({ user: sessionUser }, { status: sessionUser ? 200 : 401 }))
  }
  if (url.includes('/api/auth/exchange')) {
    return Promise.resolve(exchangeHandler())
  }
  return Promise.reject(new Error(`unexpected fetch: ${url}`))
})

function BadgesProbe() {
  const location = useLocation()
  return <div data-testid="badges-page" data-search={location.search} />
}

function renderPage(query: string) {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={[`/auth/callback${query}`]}>
        <AuthProvider>
          <Routes>
            <Route path="/auth/callback" element={<AuthCallbackPage />} />
            <Route path="/badges" element={<BadgesProbe />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </StrictMode>,
  )
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  sessionUser = null
  sessionUnavailable = false
  exchangeHandler = () => {
    sessionUser = testUser
    return Response.json({ user: testUser })
  }
  sessionStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AuthCallbackPage', () => {
  it('state 校验通过后交换会话并跳回图鉴', async () => {
    sessionStorage.setItem('oauth_state', 'state-1')
    sessionStorage.setItem('oauth_code_verifier', 'verifier-1')
    renderPage('?code=abc&state=state-1')

    expect(await screen.findByTestId('badges-page')).toBeInTheDocument()
    const exchangeCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/api/auth/exchange'),
    )
    expect(exchangeCalls).toHaveLength(1)
    expect(fetchMock.mock.calls.map(([input]) => String(input)).filter((url) =>
      url.endsWith('/exchange') || url.endsWith('/session'),
    )).toEqual(['/api/auth/exchange', '/api/auth/session'])
    expect(JSON.parse(String(exchangeCalls[0][1]?.body))).toEqual({
      code: 'abc',
      code_verifier: 'verifier-1',
    })
    expect(sessionStorage.getItem('oauth_state')).toBeNull()
    expect(sessionStorage.getItem('oauth_code_verifier')).toBeNull()
  })

  it('授权前记录的回跳路径在完成后恢复', async () => {
    sessionStorage.setItem('oauth_state', 'state-1')
    sessionStorage.setItem('oauth_code_verifier', 'verifier-1')
    sessionStorage.setItem('oauth_return_to', '/badges?badge=open_handed')
    renderPage('?code=abc&state=state-1')

    const page = await screen.findByTestId('badges-page')
    expect(page.getAttribute('data-search')).toBe('?badge=open_handed')
    expect(sessionStorage.getItem('oauth_return_to')).toBeNull()
  })

  it('PKCE verifier 缺失时提示重新登录，不发起交换', async () => {
    sessionStorage.setItem('oauth_state', 'state-1')
    renderPage('?code=abc&state=state-1')

    expect(await screen.findByText('PKCE 校验信息缺失，请重新登录')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).includes('/api/auth/exchange')),
    ).toBe(false)
  })

  it('state 不匹配时提示重新登录，不发起交换', async () => {
    sessionStorage.setItem('oauth_state', 'other')
    renderPage('?code=abc&state=state-1')

    expect(await screen.findByText('登录状态校验失败，请重新登录')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).includes('/api/auth/exchange')),
    ).toBe(false)
  })

  it('授权服务返回 error 时展示拒绝原因', async () => {
    renderPage('?error=access_denied&error_description=用户拒绝授权')

    expect(await screen.findByText('授权失败：用户拒绝授权')).toBeInTheDocument()
  })

  it('缺少 code / state 时提示参数非法', async () => {
    renderPage('')

    expect(await screen.findByText('回调参数缺失或非法，请重新发起登录')).toBeInTheDocument()
  })

  it('交换失败时展示服务端错误信息', async () => {
    sessionStorage.setItem('oauth_state', 'state-1')
    sessionStorage.setItem('oauth_code_verifier', 'verifier-1')
    exchangeHandler = () => Response.json({ message: '授权码已过期' }, { status: 400 })
    renderPage('?code=abc&state=state-1')

    expect(await screen.findByText('授权码已过期')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新授权' })).toBeInTheDocument()
    expect(screen.queryByTestId('badges-page')).not.toBeInTheDocument()
  })

  it('交换成功后的会话检查可重试，授权码只使用一次', async () => {
    sessionStorage.setItem('oauth_state', 'state-1')
    sessionStorage.setItem('oauth_code_verifier', 'verifier-1')
    sessionStorage.setItem('oauth_return_to', '/badges?badge=open_handed')
    sessionUnavailable = true
    renderPage('?code=abc&state=state-1')

    const retry = await screen.findByRole('button', { name: '重试会话' })
    sessionUnavailable = false
    await userEvent.click(retry)
    expect(await screen.findByTestId('badges-page')).toHaveAttribute('data-search', '?badge=open_handed')
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/exchange'))).toHaveLength(1)
  })
})

describe('导航栏授权入口', () => {
  function renderHeader() {
    return render(<MemoryRouter><AuthProvider><SiteHeader /></AuthProvider></MemoryRouter>)
  }

  it('会话恢复暂时失败时可以重试，恢复后用户菜单提供重新授权', async () => {
    sessionUnavailable = true
    sessionUser = testUser
    renderHeader()

    const retry = await screen.findByRole('button', { name: '重试登录状态' })
    sessionUnavailable = false
    await userEvent.click(retry)
    await userEvent.click(await screen.findByRole('button', { name: '用户菜单（jimmy）' }))
    expect(screen.getByRole('menuitem', { name: '重新授权' })).toBeEnabled()
  })
})
