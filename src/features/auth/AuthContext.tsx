import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useMatch } from 'react-router-dom'
import {
  buildAuthorizeUrl,
  buildScope,
  generatePkce,
  generateState,
  parseScopeOptions,
  readOAuthRequest,
  stashOAuthState,
  type ScopeOptions,
} from './oauth'
import type { AuthConfig, OAuthUser } from './types'

type AuthStatus = 'loading' | 'authenticated' | 'anonymous'
type SessionResult = 'authenticated' | 'anonymous' | 'unavailable'

interface SessionState {
  status: AuthStatus
  user: OAuthUser | null
  scope?: string
  reauthorizationRequired?: boolean
  sessionUnavailable?: boolean
}

interface AuthContextValue {
  status: AuthStatus
  user: OAuthUser | null
  reauthorizationRequired?: boolean
  sessionUnavailable?: boolean
  /** OAuth 是否已配置（决定登录入口是否可用）。 */
  loginAvailable: boolean
  /**
   * 跳转到 2libra 授权页；配置不可用时抛错。
   * `economy` 为 true 时额外申请 `read:economy`（读取金币流水），用于展示打赏去向；
   * `notifications` 为 true 时额外申请 `read:me`（读取通知），赞助墙用；
   * `upload` 为 true 时额外申请 `upload`（上传图片到 2libra 图床），赞助墙发布用。
   */
  login: (options?: ScopeOptions) => Promise<void>
  /** 退出登录并清除服务端会话。 */
  logout: () => Promise<void>
  /** 重新拉取会话，授权回调页用它同步登录态。 */
  refresh: () => Promise<SessionResult>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** 会话与登录态的顶层 Provider，挂在 BrowserRouter 内。 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { pathname, search, hash } = useLocation()
  const onCallback = useMatch('/auth/callback') !== null
  const [session, setSession] = useState<SessionState>({ user: null, status: 'loading' })
  const [loginAvailable, setLoginAvailable] = useState(true)
  const sessionChecked = useRef(false)

  const refresh = useCallback(async (): Promise<SessionResult> => {
    sessionChecked.current = true
    try {
      const response = await fetch('/api/auth/session', { cache: 'no-store' })
      const data = (await response.json().catch(() => null)) as {
        user?: OAuthUser | null
        code?: string
        scope?: string
      } | null
      if (response.ok && data?.user) {
        setSession({ user: data.user, status: 'authenticated', scope: data.scope })
        return 'authenticated'
      }
      if (data?.code === 'auth_not_configured') {
        setLoginAvailable(false)
        setSession({ user: null, status: 'anonymous' })
        return 'anonymous'
      }
      if (response.status === 401) {
        setSession({
          user: null,
          status: 'anonymous',
          reauthorizationRequired: data?.code === 'reauthorization_required',
          scope: data?.scope,
        })
        return 'anonymous'
      }
    } catch {
      // 网络异常时允许重试会话。
    }
    setSession((current) => ({
      ...current,
      status: current.user ? 'authenticated' : 'anonymous',
      sessionUnavailable: true,
    }))
    return 'unavailable'
  }, [])

  useEffect(() => {
    // 授权回跳由回调页在换到新 Cookie 后检查，避免旧请求覆盖新会话。
    if (onCallback || sessionChecked.current) return
    void refresh()
  }, [onCallback, refresh])

  useEffect(() => {
    void fetch('/api/auth/config', { cache: 'no-store' })
      .then((response) => {
        if (response.ok || response.status === 503) setLoginAvailable(response.ok)
      })
      .catch(() => undefined)
  }, [])

  const login = useCallback(
    async (options?: ScopeOptions) => {
      const response = await fetch('/api/auth/config', { cache: 'no-store' })
      if (!response.ok) throw new Error('登录暂未开放，请稍后再试')
      const config = (await response.json()) as AuthConfig
      const state = generateState()
      const { verifier, challenge } = await generatePkce()
      const previous = onCallback ? readOAuthRequest() : undefined
      const returnTo = onCallback ? previous?.returnTo : `${pathname}${search}${hash}`
      const scopes = { ...parseScopeOptions(session.scope), ...previous?.options, ...options }
      stashOAuthState(state, verifier, returnTo, buildScope(scopes))
      window.location.href = buildAuthorizeUrl(config, state, challenge, scopes)
    },
    [onCallback, pathname, search, hash, session.scope],
  )

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // 会话 cookie 以服务端清除为准，失败时本地状态照样复位
    }
    setSession({ user: null, status: 'anonymous' })
  }, [])

  const value = useMemo(
    () => ({
      status: session.status,
      user: session.user,
      reauthorizationRequired: session.reauthorizationRequired,
      sessionUnavailable: session.sessionUnavailable,
      loginAvailable,
      login,
      logout,
      refresh,
    }),
    [session, loginAvailable, login, logout, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- hook 与 Provider 同文件导出是 Context 惯例
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (context === null) {
    throw new Error('useAuth 必须在 <AuthProvider> 内使用')
  }
  return context
}
