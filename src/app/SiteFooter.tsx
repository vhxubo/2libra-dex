import { Link } from 'react-router-dom'
import { BADGE_COUNT } from '@/features/badges/data'
import { LATEST_UPDATED_AT } from '@/features/changelog/data'

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-card">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p>
          当前收录 {BADGE_COUNT} 条徽章记录，仅供参考，不构成完整官方图鉴。
        </p>
        <p className="shrink-0 whitespace-nowrap">
          2Libra 图鉴 · 更新于 {LATEST_UPDATED_AT} ·{' '}
          <Link
            to="/changelog"
            className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            更新记录
          </Link>
        </p>
      </div>
    </footer>
  )
}
