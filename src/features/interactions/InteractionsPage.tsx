import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Heart,
  Info,
  ListOrdered,
  MessageSquare,
  PieChart as PieChartIcon,
  RefreshCw,
  ShieldCheck,
  ShieldQuestion,
  Smile,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { Avatar } from '@/components/Avatar'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthContext'
import {
  KIND_BREAKDOWN_LABELS,
  KIND_LABELS,
  formatCoins,
  formatPercent,
  profileUrl,
} from '@/features/economy/format'
import type {
  ActivityPerson,
  ActivityTarget,
  ActivityTargetKind,
} from '@/features/economy/useActivityStats'
import { cn } from '@/lib/utils'
import { useDirectionStats, type DirectionId, type DirectionSide } from './useDirectionStats'
import { ledgerCutoff, metricValue, type DirectionSummary } from './directionSummary'
import { KindPieChart } from './components/KindPieChart'
import { Bar, RankEmptyState, RankNumber, RankingHeader } from './components/RankingCard'

/** tab 顺序：打赏两个方向在前，表情两个方向在后。 */
const ORDER: readonly DirectionId[] = ['tip_out', 'tip_in', 'reaction_out', 'reaction_in']

interface DirectionConfig {
  /** tab 文案。 */
  tab: string
  /** 头部汇总卡标题。 */
  cardTitle: string
  cardTestId: string
  /** 主指标单位：打赏是金币，表情是个数。 */
  unit: string
  /** 汇总卡里没有记录时的提示。 */
  emptyCard: string
  /** 明细加载中的提示。 */
  loading: string
  /** 明细空态。 */
  empty: string
  /** 构成区块标题；null 表示这个方向只看对手方与落点。 */
  kindTitle: string | null
  kindLabels: Record<ActivityTargetKind, string>
  kindUnit: string
  targetTitle: string
  targetHint: string
  /** 对手方区块标题；只有「收到」类有。 */
  peopleTitle: string | null
  peopleHint: string
  peopleEmpty: string
}

const CONFIG: Record<DirectionId, DirectionConfig> = {
  tip_out: {
    tab: '我打赏给他人',
    cardTitle: '打赏给他人',
    cardTestId: 'tips-total-out',
    unit: '金币',
    emptyCard: '还没有打赏过别人。',
    loading: '正在统计打赏支出…',
    empty: '还没有打赏记录。打赏帖子或评论后，这里会统计打赏给他人的金币与排名。',
    kindTitle: '去向构成',
    kindLabels: KIND_BREAKDOWN_LABELS,
    kindUnit: '笔',
    targetTitle: '打赏排名',
    targetHint: '按金币从多到少',
    peopleTitle: null,
    peopleHint: '',
    peopleEmpty: '',
  },
  tip_in: {
    tab: '他人打赏给我',
    cardTitle: '收到的打赏',
    cardTestId: 'tips-total-in',
    unit: '金币',
    emptyCard: '还没有人打赏过你。',
    loading: '正在统计收到的打赏…',
    empty: '还没有收到打赏。别人打赏你的帖子或评论后，这里会列出打赏人与金额。',
    kindTitle: null,
    kindLabels: KIND_LABELS,
    kindUnit: '笔',
    targetTitle: '收到的打赏落在哪',
    targetHint: '按金币从多到少',
    peopleTitle: '谁打赏给我',
    peopleHint: '按金币从多到少',
    peopleEmpty: '金币流水没有提供打赏人信息，只能看到打赏落在哪里。',
  },
  reaction_out: {
    tab: '我送出的表情',
    cardTitle: '送出的表情',
    cardTestId: 'tips-total-sent',
    unit: '个',
    emptyCard: '还没有送过表情。',
    loading: '正在统计送出的表情…',
    empty: '还没有送出过表情。在帖子或评论上表态后，这里会统计送出的表情与落点。',
    kindTitle: '去向构成',
    kindLabels: KIND_LABELS,
    kindUnit: '个',
    targetTitle: '送出最多的地方',
    targetHint: '按次数从多到少',
    peopleTitle: null,
    peopleHint: '',
    peopleEmpty: '',
  },
  reaction_in: {
    tab: '我收到的表情',
    cardTitle: '收到的表情',
    cardTestId: 'tips-total-received',
    unit: '个',
    emptyCard: '还没有收到过表情。',
    loading: '正在统计收到的表情…',
    empty: '还没有收到表情。别人给你的帖子或评论表态后，这里会列出谁给的、落在哪。',
    kindTitle: null,
    kindLabels: KIND_LABELS,
    kindUnit: '个',
    targetTitle: '收到最多的地方',
    targetHint: '按次数从多到少',
    peopleTitle: '谁给的表情最多',
    peopleHint: '按次数从多到少',
    peopleEmpty: '金币流水没有提供给表情的人，只能看到表情落在哪里。',
  },
}

const DIRECTION_ICONS: Record<DirectionId, LucideIcon> = {
  tip_out: ArrowUpRight,
  tip_in: ArrowDownLeft,
  reaction_out: Smile,
  reaction_in: Heart,
}

function StatCard({
  side,
  selected,
  onSelect,
}: {
  side: DirectionSide
  selected: boolean
  onSelect: () => void
}) {
  const config = CONFIG[side.id]
  const Icon = DIRECTION_ICONS[side.id]
  const summary: DirectionSummary | null = side.summary
  return (
    <button
      type="button"
      aria-label={`查看${config.cardTitle}明细`}
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card p-4 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:p-5',
        selected
          ? 'border-primary/50 bg-accent/40 shadow-sm ring-1 ring-primary/10'
          : 'border-border hover:border-primary/30 hover:bg-accent/20 hover:shadow-sm',
      )}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground sm:text-sm">{config.cardTitle}</span>
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-xl', selected ? 'bg-primary text-primary-foreground' : 'bg-accent text-accent-foreground')}>
          <Icon className="size-4" aria-hidden />
        </span>
      </span>
      {summary === null ? (
        side.error === null ? (
          <span className="mt-4 block h-9 w-24 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        ) : (
          <span className="mt-4 text-xs leading-relaxed text-muted-foreground">统计失败，见下方明细。</span>
        )
      ) : (
        <>
          <span
            className="mt-3 flex flex-wrap items-baseline gap-x-1.5 text-2xl font-semibold tracking-tight tabular-nums text-foreground sm:text-3xl"
            data-testid={config.cardTestId}
          >
            {formatCoins(side.mode === 'coins' ? summary.coins : summary.count)}
            <span className="text-xs font-normal text-muted-foreground">{config.unit}</span>
          </span>
          <span className="mt-2 text-xs leading-relaxed text-muted-foreground">
            {side.mode === 'coins'
              ? `${formatCoins(summary.count)} 笔 · 平均每笔 ${summary.average} 金币`
              : `流水合计 ${formatCoins(summary.coins)} 金币`}
          </span>
          {summary.range !== null && (
            <span className="mt-2 flex items-start gap-1 text-[11px] leading-relaxed text-muted-foreground">
              <CalendarDays className="mt-0.5 size-3 shrink-0" aria-hidden />
              {summary.range}
            </span>
          )}
          {summary.count === 0 ? (
            <span className="mt-1 text-xs leading-relaxed text-muted-foreground">{config.emptyCard}</span>
          ) : (
            summary.latestDate !== null && (
              <span className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                最近一笔 {summary.latestDate}
              </span>
            )
          )}
          {!summary.complete && (
            <span className="mt-2 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
              本次统计最近 {formatCoins(summary.scannedCount)} 笔流水，覆盖约 {summary.coverage}% 的记录。
            </span>
          )}
        </>
      )}
      <span className={cn('mt-auto flex w-full items-center justify-between gap-2 pt-4 text-[11px]', selected ? 'text-primary' : 'text-muted-foreground group-hover:text-primary')}>
        {selected ? '正在查看' : '查看明细'}
        <ChevronRight className="size-3.5" aria-hidden />
      </span>
    </button>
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

function TargetRanking({
  title,
  hint,
  items,
  total,
  metric,
}: {
  title: string
  hint: string
  items: ActivityTarget[]
  total: number
  metric: 'coins' | 'count'
}) {
  const max = items.length > 0 ? metricValue(items[0], metric) : 0
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <RankingHeader title={title} hint={hint} count={items.length} icon={ListOrdered} />
      {items.length === 0 ? (
        <RankEmptyState icon={ListOrdered}>
          流水未提供帖子或评论信息，暂无落点排名。
        </RankEmptyState>
      ) : (
        <ol className="divide-y divide-border/70 px-4 sm:px-5">
          {items.map((target, index) => (
            <li key={`${target.path ?? target.title ?? 'unknown'}-${index}`} className="group flex gap-3 py-4">
              <RankNumber index={index} />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-start justify-between gap-x-3">
                  {target.path === null ? (
                    <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium leading-relaxed break-words [overflow-wrap:anywhere]" title={targetHint(target)}>
                      {targetLabel(target)}
                    </span>
                  ) : (
                    <a
                      href={`https://2libra.com${target.path}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="line-clamp-2 min-w-0 flex-1 rounded-sm text-sm font-medium leading-relaxed break-words [overflow-wrap:anywhere] hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title={targetHint(target)}
                    >
                      {targetLabel(target)}
                    </a>
                  )}
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                    {metric === 'coins'
                      ? `${formatCoins(target.coins)} 金币`
                      : `${formatCoins(target.count)} 个`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-secondary-foreground">
                    {KIND_LABELS[target.kind]}
                  </span>
                  {target.title !== null && target.excerpt !== null && target.excerpt !== target.title && (
                    <p className="line-clamp-1 min-w-0 flex-1 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={target.excerpt}>
                      {target.excerpt}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Bar ratio={metricValue(target, metric) / Math.max(1, max)} className="h-1 min-w-12 flex-1" />
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {metric === 'coins'
                      ? `${formatCoins(target.count)} 笔 · ${formatPercent(target.coins, total)}%`
                      : `${formatCoins(target.coins)} 金币 · ${formatPercent(target.count, total)}%`}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {items.length > 0 && (
        <p className="border-t border-border px-4 py-3 text-[11px] leading-relaxed text-muted-foreground sm:px-5">
          共 {items.length} 个落点 · 标题可点开原文
        </p>
      )}
    </section>
  )
}

function PersonAvatar({ person }: { person: ActivityPerson }) {
  return (
    <Avatar
      src={person.avatarUrl}
      seed={person.username ?? person.id}
      className="size-9 border border-border"
      pro={person.isPro}
    />
  )
}

function PeopleRanking({
  title,
  hint,
  items,
  metric,
  emptyHint,
  emptyLabel,
}: {
  title: string
  hint: string
  items: ActivityPerson[]
  metric: 'coins' | 'count'
  emptyHint: string
  emptyLabel: string
}) {
  const max = items.length > 0 ? metricValue(items[0], metric) : 0
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <RankingHeader title={title} hint={hint} count={items.length} icon={Users} />
      {items.length === 0 ? (
        <RankEmptyState icon={Users}>{emptyHint}</RankEmptyState>
      ) : (
        <ol className="divide-y divide-border/70 px-4 sm:px-5">
          {items.map((person, index) => (
            <li key={`${person.id ?? person.username ?? 'unknown'}-${index}`} className="flex items-start gap-2.5 py-4 sm:gap-3">
              <RankNumber index={index} />
              <PersonAvatar person={person} />
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  {person.username === null ? (
                    <span className="min-w-0 truncate text-sm text-muted-foreground">{emptyLabel}</span>
                  ) : (
                    <a
                      href={profileUrl(person.username)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="min-w-0 truncate rounded-sm text-sm font-medium hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title={`在 2libra 查看 @${person.username}`}
                    >
                      @{person.username}
                    </a>
                  )}
                  <span className="text-sm font-semibold tabular-nums text-foreground">
                    {metric === 'coins'
                      ? `${formatCoins(person.coins)} 金币`
                      : `${formatCoins(person.count)} 个`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Bar ratio={metricValue(person, metric) / Math.max(1, max)} className="h-1 min-w-12 flex-1" />
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {metric === 'coins'
                      ? `${formatCoins(person.count)} 笔`
                      : `${formatCoins(person.coins)} 金币`}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {items.length > 0 && (
        <p className="border-t border-border px-4 py-3 text-[11px] leading-relaxed text-muted-foreground sm:px-5">
          共 {items.length} 位 · 点击用户名打开主页
        </p>
      )}
    </section>
  )
}

function Skeleton({ text, ratio, compact = false }: { text: string; ratio: number | null; compact?: boolean }) {
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div aria-hidden="true" className={cn('grid gap-4', compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 lg:grid-cols-4')}>
        {Array.from({ length: compact ? 2 : 4 }, (_, index) => (
          <div key={index} className="space-y-4 rounded-2xl border border-border bg-card p-5">
            <div className="h-4 w-20 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            <div className="h-8 w-24 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            <div className="h-3 w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <p className="text-sm text-muted-foreground">{text}</p>
        {ratio !== null && <Bar ratio={ratio} className="mt-3 h-1.5 w-full" />}
      </div>
    </div>
  )
}

function NoticeCard({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-border bg-card px-6 py-12 text-center sm:py-16">
      <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
        <Activity className="size-7" aria-hidden />
      </span>
      <h2 className="mb-3 text-lg font-semibold">查看你的互动足迹</h2>
      <div className="max-w-md space-y-2 text-sm leading-relaxed text-muted-foreground">{children}</div>
      <div className="mt-6 flex flex-wrap justify-center gap-2">{actions}</div>
    </div>
  )
}

function SideNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <MessageSquare className="size-5" aria-hidden />
      </span>
      <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{children}</p>
    </div>
  )
}

/** 单个方向的明细：构成 / 对手方 + 落点排名，主指标随方向切换。 */
function DirectionPanel({ side }: { side: DirectionSide }) {
  const config = CONFIG[side.id]
  if (side.summary === null) {
    if (side.error !== null) {
      return (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
          <p className="text-sm leading-relaxed text-destructive">{side.error.message}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={side.refresh}>
            重试
          </Button>
        </div>
      )
    }
    return <Skeleton text={config.loading} ratio={null} compact />
  }
  if (side.summary.count === 0) return <SideNote>{config.empty}</SideNote>

  const total =
    side.mode === 'coins' ? (side.data?.scannedCoins ?? 0) : (side.data?.scannedCount ?? 0)
  const hasKind = config.kindTitle !== null
  const kindItems = side.data?.byKind ?? []
  return (
    <div
      className={cn(
        'grid grid-cols-1 items-start gap-4 sm:gap-5',
        hasKind
          ? 'md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]'
          : 'lg:grid-cols-2',
      )}
    >
      {hasKind ? (
        kindItems.length > 0 ? (
          <KindPieChart
            title={config.kindTitle ?? ''}
            hint={`按${side.mode === 'coins' ? '金币' : '次数'}占比`}
            icon={DIRECTION_ICONS[side.id]}
            items={kindItems}
            total={total}
            metric={side.mode}
            labels={config.kindLabels}
            unit={config.kindUnit}
          />
        ) : (
          <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
            <RankingHeader title={config.kindTitle ?? ''} hint="按落点类型汇总" count={0} icon={PieChartIcon} />
            <RankEmptyState icon={ListOrdered}>
              流水未提供落点类型，暂无构成数据。
            </RankEmptyState>
          </section>
        )
      ) : (
        <PeopleRanking
          title={config.peopleTitle ?? ''}
          hint={config.peopleHint}
          items={side.people}
          metric={side.mode}
          emptyHint={config.peopleEmpty}
          emptyLabel={side.id === 'tip_in' ? '未标注打赏人' : '未标注对象'}
        />
      )}
      <TargetRanking
        title={config.targetTitle}
        hint={config.targetHint}
        items={side.ranking}
        total={total}
        metric={side.mode}
      />
    </div>
  )
}

/** 当前方向的上下文摘要：切 tab 后立刻知道在看哪份流水。 */
function DirectionSummaryStrip({ side }: { side: DirectionSide }) {
  const summary = side.summary
  if (summary === null || summary.count === 0 || side.error !== null) return null
  const config = CONFIG[side.id]
  const Icon = DIRECTION_ICONS[side.id]
  const primary = formatCoins(side.mode === 'coins' ? summary.coins : summary.count)
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-accent/30 px-3 py-2.5 text-xs sm:px-4">
      <span className="flex items-center gap-1.5 font-semibold text-primary">
        <Icon className="size-3.5" aria-hidden />
        {config.cardTitle}
      </span>
      <span className="h-3 w-px bg-border" aria-hidden="true" />
      <span className="tabular-nums text-muted-foreground">
        合计 <b className="font-semibold text-foreground">{primary}</b> {config.unit}
      </span>
      <span className="tabular-nums text-muted-foreground">{formatCoins(summary.count)} 笔</span>
      {summary.range !== null && (
        <span className="tabular-nums text-muted-foreground">{summary.range}</span>
      )}
      {!summary.complete && (
        <span className="tabular-nums text-amber-600 dark:text-amber-400">
          覆盖约 {summary.coverage}%
        </span>
      )}
    </div>
  )
}

/** 明细按方向分 tab：头部汇总始终展示四个方向，下面只渲染当前 tab 的内容。 */
function DirectionTabs({
  tab,
  onChange,
  sides,
}: {
  tab: DirectionId
  onChange: (tab: DirectionId) => void
  sides: Record<DirectionId, DirectionSide>
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = ORDER.length - 1
    let next: number | null = null
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    if (next === null) return
    event.preventDefault()
    onChange(ORDER[next])
    refs.current[next]?.focus()
  }

  return (
    <section className="space-y-4" aria-labelledby="interaction-details-heading">
      <div>
        <h2 id="interaction-details-heading" className="scroll-mt-24 text-base font-semibold sm:scroll-mt-20">互动明细</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">选择互动方向，查看构成、来源与落点排名。</p>
      </div>
      <div
        role="tablist"
        aria-label="互动方向"
        className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-muted/60 p-1.5 sm:grid-cols-4"
      >
        {ORDER.map((id, index) => {
          const Icon = DIRECTION_ICONS[id]
          return (
            <button
              key={id}
              ref={(element) => {
                refs.current[index] = element
              }}
              type="button"
              role="tab"
              id={`tips-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`tips-panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => onChange(id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={cn(
                'flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:gap-2 sm:text-sm',
                tab === id
                  ? 'bg-card font-semibold text-primary shadow-sm ring-1 ring-primary/15'
                  : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
              )}
            >
              <Icon className="size-3.5 shrink-0 sm:size-4" aria-hidden />
              <span>{CONFIG[id].tab}</span>
            </button>
          )
        })}
      </div>
      <div
        role="tabpanel"
        id={`tips-panel-${tab}`}
        aria-labelledby={`tips-tab-${tab}`}
        tabIndex={0}
        className="min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <DirectionSummaryStrip side={sides[tab]} />
        <DirectionPanel side={sides[tab]} />
      </div>
    </section>
  )
}

export default function InteractionsPage() {
  const { status, login, loginAvailable } = useAuth()
  const { sides, loading, error, progress, refresh } = useDirectionStats(true)
  const [tab, setTab] = useState<DirectionId>('tip_out')
  const cutoff = ledgerCutoff()

  const startLogin = () => {
    void login({ economy: true, notifications: true }).catch(() => {})
  }

  /** 概览卡是快捷入口：切方向后把明细区滚到视口（sticky 头部由 scroll-mt 让位）。 */
  const showDetails = (id: DirectionId) => {
    setTab(id)
    const heading = document.getElementById('interaction-details-heading')
    heading?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  const needsEconomy = error?.status === 403 && error.code === 'insufficient_scope'
  const needsLogin = status !== 'authenticated' || error?.status === 401
  const waiting = sides.tip_out.summary === null && sides.tip_in.summary === null

  let body: ReactNode
  if (status === 'loading') {
    body = <Skeleton text="正在确认登录状态…" ratio={null} />
  } else if (status !== 'authenticated') {
    body = (
      <NoticeCard
        actions={
          <Button disabled={!loginAvailable} onClick={startLogin}>
            {loginAvailable ? '登录查看' : '登录暂未开放'}
          </Button>
        }
      >
        <p>登录后可以统计打赏与表情互动的去向、来源和排名。</p>
        <p className="text-[11px]">需要额外授权读取金币流水与打赏通知；只读数据，不会发起任何支付或表态。</p>
      </NoticeCard>
    )
  } else if (error !== null) {
    body = (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
        <p className="text-sm leading-relaxed text-destructive">{error.message}</p>
        {needsEconomy && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldQuestion className="mt-px size-3 shrink-0" aria-hidden />
            需要额外授权读取金币流水与打赏通知；只读数据，不会发起任何支付或表态。
          </p>
        )}
        <div className="mt-3 flex gap-2">
          {needsEconomy || needsLogin ? (
            <Button size="sm" disabled={!loginAvailable} onClick={startLogin}>
              {needsEconomy ? '授权查看' : '重新登录'}
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={refresh}>
              重试
            </Button>
          )}
        </div>
      </div>
    )
  } else if (waiting) {
    body = (
      <Skeleton
        text={
          progress !== null && progress.total > 0
            ? `正在统计 ${formatCoins(progress.scanned)} / ${formatCoins(progress.total)} 笔流水…`
            : '正在统计互动流水…'
        }
        ratio={progress !== null && progress.total > 0 ? progress.scanned / progress.total : null}
      />
    )
  } else {
    body = (
      <div className="space-y-7 sm:space-y-8">
        <section aria-labelledby="interaction-overview-heading">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="interaction-overview-heading" className="text-base font-semibold">互动概览</h2>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarDays className="size-3.5" aria-hidden />
              数据截至 {cutoff}
              <span className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium">T+1</span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {ORDER.map((id) => (
              <StatCard key={id} side={sides[id]} selected={tab === id} onSelect={() => showDetails(id)} />
            ))}
          </div>
        </section>

        <DirectionTabs tab={tab} onChange={setTab} sides={sides} />

        <details className="group rounded-xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <Info className="size-4 shrink-0" aria-hidden />
            数据口径与统计说明
            <ChevronRight className="ml-auto size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="grid gap-4 border-t border-border p-4 text-xs leading-relaxed text-muted-foreground sm:grid-cols-3 sm:p-5">
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden />
                同步时间
              </h3>
              <p>金币流水为 T+1 口径，今天及尚未同步的互动不计入，最新数据到前一天（{cutoff}）。</p>
            </div>
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <Users className="size-3.5 text-muted-foreground" aria-hidden />
                来源与落点
              </h3>
              <p>打赏支出与送出的表情只记录落点（帖子或评论），不包含对方；收到的打赏与收到的表情带对方，可直接点开对方主页。</p>
            </div>
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <RefreshCw className="size-3.5 text-muted-foreground" aria-hidden />
                合并与缓存
              </h3>
              <p>同一帖子或评论的多次互动会合并，数据按账号缓存，当天只统计一次，需要更新时点「刷新」。</p>
            </div>
          </div>
        </details>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
        <div className="flex items-start gap-3 sm:gap-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-primary/15 bg-accent text-accent-foreground sm:size-12">
            <Activity className="size-5 sm:size-6" aria-hidden />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">互动统计</h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="size-3" aria-hidden />
                只读统计
              </span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              看见每一次互动：打赏与表情的去向、来源和排名。
            </p>
          </div>
        </div>
        {status === 'authenticated' && !waiting && error === null && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto h-9 gap-2 rounded-lg"
            onClick={refresh}
            disabled={loading}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')} aria-hidden />
            刷新
          </Button>
        )}
      </header>
      {body}
    </div>
  )
}
