import { Avatar } from '@/components/Avatar'
import { ExternalLink, LogOut } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAuth } from '../AuthContext'

/** 导航栏用户菜单：头像 + 用户名（小屏仅头像），含 2libra 主页外链与退出登录。 */
export function UserMenu() {
  const { user, logout } = useAuth()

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
        <DropdownMenuItem onSelect={() => void logout()}>
          <LogOut aria-hidden />
          退出登录
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
