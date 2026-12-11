import { useState } from 'react'
import { NavLink, useMatch } from 'react-router-dom'
import { LogIn, RotateCw, Scale } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAuth } from '@/features/auth/AuthContext'
import { UserMenu } from '@/features/auth/components/UserMenu'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from './ThemeToggle'

/** 导航栏登录入口：已登录显示用户菜单，未登录显示登录按钮。 */
function HeaderAuth() {
  const { status, loginAvailable, login, refresh, reauthorizationRequired, sessionUnavailable } = useAuth()
  const [pending, setPending] = useState(false)
  const onCallback = useMatch('/auth/callback') !== null

  if (onCallback) return null
  if (status === 'authenticated') return <UserMenu />
  if (status === 'loading') return null
  if (sessionUnavailable && loginAvailable) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0"
        disabled={pending}
        title="暂时无法检查登录状态"
        onClick={() => {
          setPending(true)
          void refresh().finally(() => setPending(false))
        }}
      >
        <RotateCw aria-hidden />
        重试登录状态
      </Button>
    )
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      className="shrink-0"
      disabled={!loginAvailable || pending}
      title={loginAvailable ? '使用 2libra 账号授权' : '登录暂未开放'}
      onClick={() => {
        setPending(true)
        void login().catch(() => setPending(false))
      }}
    >
      <LogIn aria-hidden />
      {reauthorizationRequired ? '重新授权' : '登录'}
    </Button>
  )
}

const NAV_ITEMS = [
  { to: '/badges', label: '徽章图鉴' },
  { to: '/pandoras', label: '潘多拉事件' },
  { to: '/interactions', label: '互动统计' },
  { to: '/report', label: '创作周报' },
  { to: '/sponsor-wall', label: '赞助墙' },
  { to: '/gif-maker', label: 'GIF 工具' },
  { to: '/changelog', label: '更新记录' },
] as const

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/95 backdrop-blur">
      {/*
        小屏改为两行：品牌 + 操作区第一行，导航独占第二行并铺满宽度。
        这样导航不会把页面撑出横向滚动条（320px 下也能完整显示）。
      */}
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center px-4 sm:h-14 sm:flex-nowrap sm:gap-4">
        <NavLink
          to="/badges"
          className="flex h-14 shrink-0 items-center gap-2 whitespace-nowrap text-sm font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:h-auto"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Scale className="size-4" aria-hidden />
          </span>
          2Libra 图鉴
        </NavLink>

        <div className="order-2 ms-auto flex items-center gap-1 sm:order-3 sm:ms-0">
          <a
            href="https://github.com/vhxubo/2libra-dex"
            target="_blank"
            rel="noreferrer noopener"
            aria-label="GitHub 仓库"
            title="GitHub 仓库"
            className="flex shrink-0 items-center rounded-md px-2 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="size-4" aria-hidden>
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
          </a>
          <ThemeToggle />
          <HeaderAuth />
        </div>

        <nav
          aria-label="站点导航"
          className="-mx-4 order-3 flex w-full items-center gap-1 overflow-x-auto border-t border-border/60 px-3 py-1 text-sm sm:order-2 sm:mx-0 sm:w-auto sm:flex-1 sm:justify-end sm:overflow-visible sm:border-0 sm:p-0"
        >
          {NAV_ITEMS.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'whitespace-nowrap rounded-md px-3 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  isActive
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </div>
    </header>
  )
}
