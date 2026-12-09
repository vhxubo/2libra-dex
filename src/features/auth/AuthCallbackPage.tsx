import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from './AuthContext'
import { consumeOAuthReturnTo, consumeOAuthState, consumeOAuthVerifier, parseCallbackParams } from './oauth'
import type { OAuthUser } from './types'

type CallbackUiState =
  | { kind: 'working' }
  | { kind: 'error'; message: string; retrySession?: boolean }

/** OAuth 授权回跳处理页：校验 state、交换会话后跳回图鉴。 */
export default function AuthCallbackPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { login, refresh } = useAuth()
  const [ui, setUi] = useState<CallbackUiState>({ kind: 'working' })
  // 授权码单次使用，整段流程必须只跑一次（含开发态 StrictMode 双执行）
  const startedRef = useRef(false)

  const finishLogin = useCallback(async () => {
    const result = await refresh()
    if (result === 'authenticated') {
      navigate(consumeOAuthReturnTo() ?? '/badges', { replace: true })
    } else if (result === 'unavailable') {
      setUi({ kind: 'error', message: '暂时无法确认登录状态，请重试', retrySession: true })
    } else {
      setUi({ kind: 'error', message: '浏览器未能恢复登录会话，请重新授权' })
    }
  }, [navigate, refresh])

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    void (async () => {
      const parsed = parseCallbackParams(searchParams)
      if (parsed.status === 'error') {
        setUi({
          kind: 'error',
          message: `授权失败：${parsed.errorDescription ?? parsed.error}`,
        })
        return
      }
      if (parsed.status === 'invalid') {
        setUi({ kind: 'error', message: '回调参数缺失或非法，请重新发起登录' })
        return
      }
      const expectedState = consumeOAuthState()
      const verifier = consumeOAuthVerifier()
      if (expectedState === null || expectedState !== parsed.state) {
        setUi({ kind: 'error', message: '登录状态校验失败，请重新登录' })
        return
      }
      if (verifier === null) {
        setUi({ kind: 'error', message: 'PKCE 校验信息缺失，请重新登录' })
        return
      }
      try {
        const response = await fetch('/api/auth/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: parsed.code, code_verifier: verifier }),
        })
        const data = (await response.json().catch(() => null)) as {
          user?: OAuthUser
          message?: string
        } | null
        if (!response.ok || !data?.user) {
          setUi({ kind: 'error', message: data?.message ?? '登录失败，请重试' })
          return
        }
        await finishLogin()
      } catch {
        setUi({ kind: 'error', message: '网络异常，登录失败，请重试' })
      }
    })()
  }, [searchParams, finishLogin])

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
      {ui.kind === 'working' ? (
        <>
          <Loader2 className="size-8 animate-spin text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">正在完成 2libra 登录…</p>
        </>
      ) : (
        <>
          <ShieldAlert className="size-8 text-destructive" aria-hidden />
          <h1 className="text-base font-semibold">登录未完成</h1>
          <p className="text-sm text-muted-foreground">{ui.message}</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate('/badges', { replace: true })}>
              返回图鉴
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setUi({ kind: 'working' })
                if (ui.retrySession) void finishLogin()
                else void login().catch(() => setUi({ kind: 'error', message: '暂时无法发起授权，请重试' }))
              }}
            >
              {ui.retrySession ? '重试会话' : '重新授权'}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
