import { useState } from 'react'
import { Avatar } from '@/components/Avatar'
import { ExternalLink, LogOut, RotateCw } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAuth } from '../AuthContext'

/** 导航栏用户菜单：头像、2libra 主页、重新授权和退出登录。 */
export function UserMenu() {
  const { user, login, loginAvailable, logout } = useAuth()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)

  if (user === null) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex shrink-0 items-center gap-2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        aria-label={`用户菜单（${user.username}）`}
      >
        <Avatar
          src={user.avatar_url}
          seed={user.username}
          alt={`${user.username} 的头像`}
          className="size-8"
          pro={user.is_pro}
        />
        <span className="hidden max-w-24 truncate text-sm font-medium sm:inline">{user.username}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          {user.user_number} · Lv.{user.level}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a
            href={`https://2libra.com/user/${encodeURIComponent(user.username)}/about`}
            target="_blank"
            rel="noreferrer noopener"
          >
            <ExternalLink aria-hidden />
            2libra 主页
          </a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!loginAvailable || pending}
          onSelect={(event) => {
            event.preventDefault()
            setPending(true)
            setError(false)
            void login().catch(() => {
              setPending(false)
              setError(true)
            })
          }}
        >
          <RotateCw aria-hidden />
          {pending ? '正在打开授权页…' : '重新授权'}
        </DropdownMenuItem>
        {error && <DropdownMenuLabel role="status">暂时无法发起授权，请重试</DropdownMenuLabel>}
        <DropdownMenuItem onSelect={() => void logout()}>
          <LogOut aria-hidden />
          退出登录
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
