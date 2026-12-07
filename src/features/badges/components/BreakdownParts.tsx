import { useState } from 'react'
import type {
  ActivityEmojiSummary,
  ActivityKindSummary,
  ActivityPerson,
  ActivityTarget,
  ActivityTargetKind,
} from '../useActivityStats'
import {
  EMOJI_LABELS,
  KIND_LABELS,
  VISIBLE_RANK,
  formatCoins,
  formatPercent,
  primaryMetric,
  profileUrl,
  secondaryMetric,
  type RankMode,
} from './breakdownFormat'

export function Bar({ ratio, className }: { ratio: number; className?: string }) {
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)))
  return (
    <div className={className ?? 'h-1.5 w-full overflow-hidden rounded-full bg-muted'}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  )
}

export function KindChip({ kind }: { kind: ActivityTargetKind }) {
  return (
    <span className="shrink-0 rounded bg-secondary px-1 py-px text-[10px] leading-4 text-secondary-foreground">
      {KIND_LABELS[kind]}
    </span>
  )
}

export function PersonAvatar({ person }: { person: ActivityPerson }) {
  const [failed, setFailed] = useState(false)
  const initial = (person.username ?? '?').slice(0, 1).toUpperCase()
  if (person.avatarUrl === null || failed) {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[10px] font-medium text-secondary-foreground">
        {initial}
      </span>
    )
  }
  return (
    <img
      src={person.avatarUrl}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="size-5 shrink-0 rounded-full bg-muted object-cover"
    />
  )
}

export function KindBreakdown({
  title,
  items,
  total,
  labels = KIND_LABELS,
  unit = '笔',
}: {
  title: string
  items: ActivityKindSummary[]
  total: number
  labels?: Record<ActivityTargetKind, string>
  /** 计数单位：打赏用「笔」，表态用「个」。 */
  unit?: string
}) {
  if (items.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.kind} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{labels[item.kind]}</span>
              <span className="tabular-nums text-foreground">
                {formatCoins(item.count)} {unit} · {formatCoins(item.coins)} 金币
                <span className="ml-1 text-muted-foreground">
                  ({formatPercent(item.coins, total)}%)
                </span>
              </span>
            </div>
            <Bar ratio={item.coins / Math.max(1, total)} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 表情构成：按次数占比，heart / link 用固定说法，其余表情保留原值。 */
export function EmojiBreakdown({
  title,
  items,
  total,
}: {
  title: string
  items: ActivityEmojiSummary[]
  total: number
}) {
  if (items.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="space-y-2">
        {items.map((item) => {
          const label =
            item.kind === 'other' ? (item.emoji ?? '未标注表情') : EMOJI_LABELS[item.kind]
          return (
            <li key={`${item.kind}-${item.emoji ?? ''}`} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{label}</span>
                <span className="tabular-nums text-foreground">
                  {formatCoins(item.count)} 个
                  <span className="ml-1 text-muted-foreground">
                    ({formatPercent(item.count, total)}%)
                  </span>
                </span>
              </div>
              <Bar ratio={item.count / Math.max(1, total)} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function targetLabel(target: ActivityTarget): string {
  if (target.title !== null) return target.title
  if (target.excerpt !== null) return target.excerpt
  return '未标注位置'
}

function targetHint(target: ActivityTarget): string {
  const parts = [target.title, target.excerpt].filter(
    (part): part is string => part !== null && part.trim() !== '',
  )
  return parts.length > 0 ? parts.join('\n') : '流水未提供帖子或评论信息'
}

/** 互动落点榜单：标题可点回 2libra 对应帖子 / 评论。 */
export function TopTargets({
  title,
  items,
  mode = 'coins',
}: {
  title: string
  items: ActivityTarget[]
  mode?: RankMode
}) {
  if (items.length === 0) return null
  const max = mode === 'coins' ? (items[0]?.coins ?? 0) : (items[0]?.count ?? 0)
  const valueOf = (item: ActivityTarget) => (mode === 'coins' ? item.coins : item.count)
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="space-y-2">
        {items.slice(0, VISIBLE_RANK).map((target, index) => (
          <li key={`${target.path ?? target.title ?? 'unknown'}-${index}`} className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="w-3 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
              <KindChip kind={target.kind} />
              {target.path === null ? (
                <span className="min-w-0 flex-1 truncate" title={targetHint(target)}>
                  {targetLabel(target)}
                </span>
              ) : (
                <a
                  href={`https://2libra.com${target.path}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="min-w-0 flex-1 truncate hover:text-primary hover:underline"
                  title={targetHint(target)}
                >
                  {targetLabel(target)}
                </a>
              )}
              <span className="shrink-0 font-medium tabular-nums text-foreground">
                {primaryMetric(target, mode)}
              </span>
            </div>
            <div className="flex items-center gap-2 pl-[18px]">
              <Bar
                ratio={valueOf(target) / Math.max(1, max)}
                className="h-1 flex-1 overflow-hidden rounded-full bg-muted"
              />
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {secondaryMetric(target, mode)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 互动对象榜单：用户名可点开 2libra 主页。 */
export function TopPeople({
  title,
  items,
  mode = 'coins',
}: {
  title: string
  items: ActivityPerson[]
  mode?: RankMode
}) {
  if (items.length === 0) return null
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="space-y-1.5">
        {items.slice(0, VISIBLE_RANK).map((person, index) => (
          <li
            key={`${person.id ?? person.username ?? 'unknown'}-${index}`}
            className="flex items-center gap-2 text-xs"
          >
            <span className="w-3 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
            <PersonAvatar person={person} />
            <span className="min-w-0 flex-1 truncate">
              {person.username === null ? (
                <span className="text-muted-foreground">未标注对象</span>
              ) : (
                <a
                  href={profileUrl(person.username)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="hover:text-primary hover:underline"
                  title={`在 2libra 查看 @${person.username}`}
                >
                  @{person.username}
                </a>
              )}
            </span>
            <span className="shrink-0 font-medium tabular-nums text-foreground">
              {primaryMetric(person, mode)}
            </span>
            <span className="shrink-0 whitespace-nowrap text-right text-[11px] tabular-nums text-muted-foreground">
              {secondaryMetric(person, mode)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
