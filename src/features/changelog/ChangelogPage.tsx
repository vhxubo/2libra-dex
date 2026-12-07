import { Link } from 'react-router-dom'
import { CalendarDays, History } from 'lucide-react'
import {
  CHANGELOG_DAYS,
  CHANGELOG_DAY_COUNT,
  CHANGELOG_KIND_LABELS,
  LATEST_UPDATED_AT,
} from './data'

export default function ChangelogPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-8">
      <header className="mb-5">
        <div className="flex items-center gap-2">
          <History className="size-5 text-primary" aria-hidden />
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">更新记录</h1>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          最近更新 <span className="font-semibold text-foreground">{LATEST_UPDATED_AT}</span>
          <span className="mx-1.5" aria-hidden>·</span>
          共 {CHANGELOG_DAY_COUNT} 天更新，包含功能、修复与数据变更，按日期从新到旧排列。
        </p>
      </header>

      <ol className="space-y-4">
        {CHANGELOG_DAYS.map((day) => (
          <li key={day.date} className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-3">
              <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <time dateTime={day.date} className="text-sm font-semibold tabular-nums">
                {day.date}
              </time>
              <span className="ms-auto text-xs text-muted-foreground">
                {day.updates.length} 项更新
              </span>
            </div>
            <div className="divide-y divide-border">
              {day.updates.map((update) => (
                <div key={update.title} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="shrink-0 rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {CHANGELOG_KIND_LABELS[update.kind]}
                    </span>
                    <h2 className="text-sm font-semibold">{update.title}</h2>
                  </div>
                  <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
                    {update.changes.map((change) => (
                      <li key={change} className="flex gap-2">
                        <span
                          aria-hidden
                          className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/60"
                        />
                        <span>{change}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </li>
        ))}
      </ol>

      <p className="mt-4 text-xs text-muted-foreground">
        返回
        <Link
          to="/badges"
          className="mx-1 font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          徽章图鉴
        </Link>
        查看全部徽章。
      </p>
    </div>
  )
}
