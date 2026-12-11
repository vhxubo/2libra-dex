import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** 区块卡片：统一圆角、边框与头部（图标 + 标题 + 口径说明）。 */
export function SectionCard({
  title,
  hint,
  icon: Icon,
  action,
  children,
  className,
  bodyClassName,
}: {
  title: string
  hint?: string
  icon?: LucideIcon
  action?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section
      className={cn(
        'flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {Icon !== undefined && (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-accent-foreground ring-1 ring-border">
              <Icon className="size-4" aria-hidden />
            </span>
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            {hint !== undefined && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
          </div>
        </div>
        {action}
      </div>
      <div className={cn('flex-1 px-4 py-4 sm:px-5', bodyClassName)}>{children}</div>
    </section>
  )
}

/** 指标小卡：标签 + 主数值 + 单位 + 备注；同一行的卡片拉到等高。 */
export function StatTile({
  label,
  value,
  unit,
  hint,
  icon: Icon,
  tone = 'default',
}: {
  label: string
  value: ReactNode
  unit?: string
  hint?: string
  icon?: LucideIcon
  tone?: 'default' | 'positive' | 'negative' | 'muted'
}) {
  return (
    <div className="flex h-full min-w-0 flex-col rounded-xl border border-border bg-card p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-muted-foreground">{label}</span>
        {Icon !== undefined && <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
      </div>
      <span
        className={cn(
          'mt-2 flex flex-wrap items-baseline gap-1 text-2xl font-semibold tabular-nums tracking-tight',
          tone === 'positive' && 'text-positive',
          tone === 'negative' && 'text-negative',
          tone === 'muted' && 'text-muted-foreground',
        )}
      >
        {value}
        {unit !== undefined && <span className="text-xs font-normal text-muted-foreground">{unit}</span>}
      </span>
      {hint !== undefined && (
        <span className="mt-auto pt-1.5 text-[11px] leading-relaxed text-muted-foreground">{hint}</span>
      )}
    </div>
  )
}

/** 区块之间的小标题。 */
export function SectionHeading({
  title,
  hint,
  icon: Icon,
  action,
  id,
}: {
  title: string
  hint?: string
  icon: LucideIcon
  action?: ReactNode
  /** 给区块标题一个 id，供 `aria-labelledby` 引用。 */
  id?: string
}) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div className="flex items-center gap-2.5">
        <span className="flex size-9 items-center justify-center rounded-xl border border-primary/15 bg-accent text-accent-foreground">
          <Icon className="size-4" aria-hidden />
        </span>
        <div>
          <h2 id={id} className="text-base font-semibold tracking-tight">
            {title}
          </h2>
          {hint !== undefined && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {action}
    </div>
  )
}

/** 空态：一行说明，不占整卡高度。 */
export function EmptyHint({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-border bg-muted/20 px-3.5 py-4 text-center text-xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  )
}
