import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** 相对进度条：榜单、概览与加载态共用。 */
export function Bar({ ratio, className = 'h-1.5 w-full' }: { ratio: number; className?: string }) {
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)))
  return (
    <div className={`${className} overflow-hidden rounded-full bg-muted`}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  )
}

/** 明细卡片的统一头部：图标 + 标题 + 口径说明 + 数量徽标。 */
export function RankingHeader({
  title,
  hint,
  count,
  countLabel,
  icon: Icon,
}: {
  title: string
  hint: string
  count: number
  countLabel?: string
  icon: LucideIcon
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/30 px-4 py-3.5 sm:px-5">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-accent-foreground ring-1 ring-border">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
        </div>
      </div>
      {count > 0 && (
        <span className="shrink-0 rounded-full bg-card px-2.5 py-1 text-[11px] tabular-nums text-muted-foreground ring-1 ring-border">
          {countLabel ?? `前 ${count} 名`}
        </span>
      )}
    </div>
  )
}

/** 名次徽标：前三名用主题色递进，其余弱化。 */
export function RankNumber({ index }: { index: number }) {
  return (
    <span
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold tabular-nums',
        index === 0
          ? 'bg-primary text-primary-foreground'
          : index < 3
            ? 'bg-accent text-accent-foreground'
            : 'bg-muted text-muted-foreground',
      )}
    >
      {index + 1}
    </span>
  )
}

/** 卡片空态：与头部同宽，图标 + 说明文案。 */
export function RankEmptyState({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground/70">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">{children}</p>
    </div>
  )
}
