import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { RefreshCw, ShieldQuestion } from 'lucide-react'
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
  ActivityKindSummary,
  ActivityPerson,
  ActivityTarget,
  ActivityTargetKind,
} from '@/features/economy/useActivityStats'
import { cn } from '@/lib/utils'
import { useDirectionStats, type DirectionId, type DirectionSide } from './useDirectionStats'
import { ledgerCutoff, metricValue, type DirectionSummary } from './directionSummary'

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

function Bar({ ratio, className = 'h-1.5 w-full' }: { ratio: number; className?: string }) {
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)))
  return (
    <div className={`${className} overflow-hidden rounded-full bg-muted`}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  )
}

function StatCard({ side }: { side: DirectionSide }) {
  const config = CONFIG[side.id]
  const summary: DirectionSummary | null = side.summary
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h2 className="text-xs font-medium text-muted-foreground">{config.cardTitle}</h2>
      {summary === null ? (
        side.error === null ? (
          <div className="mt-2 h-8 w-24 animate-pulse rounded bg-muted" />
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">统计失败，见下方明细。</p>
        )
      ) : (
        <>
          <p
            className="mt-1 text-2xl font-semibold tracking-tight tabular-nums text-foreground sm:text-3xl"
            data-testid={config.cardTestId}
          >
            {formatCoins(side.mode === 'coins' ? summary.coins : summary.count)}
            <span className="ml-1.5 text-sm font-normal text-muted-foreground">{config.unit}</span>
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {side.mode === 'coins'
              ? `${formatCoins(summary.count)} 笔 · 平均每笔 ${summary.average} 金币`
              : `流水合计 ${formatCoins(summary.coins)} 金币`}
            {summary.range !== null && <span> · {summary.range}</span>}
          </p>
          {summary.count === 0 ? (
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              {config.emptyCard}
            </p>
          ) : (
            summary.latestDate !== null && (
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                最近一笔 {summary.latestDate}
              </p>
            )
          )}
          {!summary.complete && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
              本次统计最近 {formatCoins(summary.scannedCount)} 笔流水，覆盖约 {summary.coverage}% 的记录。
            </p>
          )}
        </>
      )}
    </section>
  )
}

function KindSection({
  title,
  items,
  total,
  metric,
  labels,
  unit,
}: {
  title: string
  items: ActivityKindSummary[]
  total: number
  metric: 'coins' | 'count'
  labels: Record<ActivityTargetKind, string>
  unit: string
}) {
  if (items.length === 0) return null
  const ordered = [...items].sort(
    (a, b) => metricValue(b, metric) - metricValue(a, metric) || b.count - a.count,
  )
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="space-y-2.5">
        {ordered.map((item) => (
          <li key={item.kind} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{labels[item.kind]}</span>
              <span className="tabular-nums text-foreground">
                {formatCoins(item.count)} {unit} · {formatCoins(item.coins)} 金币
                <span className="ml-1 text-muted-foreground">
                  ({formatPercent(metricValue(item, metric), total)}%)
                </span>
              </span>
            </div>
            <Bar ratio={metricValue(item, metric) / Math.max(1, total)} />
          </li>
        ))}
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
  if (items.length === 0) return null
  const max = metricValue(items[0], metric)
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-[11px] text-muted-foreground">{hint}</span>
      </div>
      <ol className="space-y-2.5">
        {items.map((target, index) => (
          <li key={`${target.path ?? target.title ?? 'unknown'}-${index}`} className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">
                {index + 1}
              </span>
              <span className="shrink-0 rounded bg-secondary px-1 py-px text-[10px] leading-4 text-secondary-foreground">
                {KIND_LABELS[target.kind]}
              </span>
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
                {metric === 'coins'
                  ? `${formatCoins(target.coins)} 金币`
                  : `${formatCoins(target.count)} 个`}
              </span>
            </div>
            <div className="flex items-center gap-2 pl-6">
              <Bar
                ratio={metricValue(target, metric) / Math.max(1, max)}
                className="h-1.5 min-w-0 flex-1"
              />
              <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
                {metric === 'coins'
                  ? `${formatCoins(target.count)} 笔 · ${formatPercent(target.coins, total)}%`
                  : `${formatCoins(target.coins)} 金币 · ${formatPercent(target.count, total)}%`}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function PersonAvatar({ person }: { person: ActivityPerson }) {
  const [failed, setFailed] = useState(false)
  if (person.avatarUrl === null || failed) {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[10px] font-medium text-secondary-foreground">
        {(person.username ?? '?').slice(0, 1).toUpperCase()}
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
  if (items.length === 0) {
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">{emptyHint}</p>
      </div>
    )
  }
  const max = metricValue(items[0], metric)
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-[11px] text-muted-foreground">{hint}</span>
      </div>
      <ol className="space-y-2">
        {items.map((person, index) => (
          <li key={`${person.id ?? person.username ?? 'unknown'}-${index}`} className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">
                {index + 1}
              </span>
              <PersonAvatar person={person} />
              {person.username === null ? (
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{emptyLabel}</span>
              ) : (
                <a
                  href={profileUrl(person.username)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="min-w-0 flex-1 truncate hover:text-primary hover:underline"
                  title={`在 2libra 查看 @${person.username}`}
                >
                  @{person.username}
                </a>
              )}
              <span className="shrink-0 font-medium tabular-nums text-foreground">
                {metric === 'coins'
                  ? `${formatCoins(person.coins)} 金币`
                  : `${formatCoins(person.count)} 个`}
              </span>
            </div>
            <div className="flex items-center gap-2 pl-6">
              <Bar
                ratio={metricValue(person, metric) / Math.max(1, max)}
                className="h-1.5 min-w-0 flex-1"
              />
              <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
                {metric === 'coins'
                  ? `${formatCoins(person.count)} 笔`
                  : `${formatCoins(person.coins)} 金币`}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Skeleton({ text, ratio }: { text: string; ratio: number | null }) {
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="h-24 animate-pulse rounded-xl bg-muted" />
      <p className="text-xs text-muted-foreground">{text}</p>
      {ratio !== null && <Bar ratio={ratio} />}
    </div>
  )
}

function NoticeCard({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-muted/30 p-4">
      <div className="space-y-1 text-sm leading-relaxed text-muted-foreground">{children}</div>
      <div className="mt-3 flex gap-2">{actions}</div>
    </div>
  )
}

function SideNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-border bg-muted/30 p-4 text-sm leading-relaxed text-muted-foreground">
      {children}
    </p>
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
    return <Skeleton text={config.loading} ratio={null} />
  }
  if (side.summary.count === 0) return <SideNote>{config.empty}</SideNote>

  const total =
    side.mode === 'coins' ? (side.data?.scannedCoins ?? 0) : (side.data?.scannedCount ?? 0)
  const hasKind = config.kindTitle !== null
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-6',
        hasKind
          ? 'md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]'
          : 'lg:grid-cols-2',
      )}
    >
      {hasKind ? (
        <KindSection
          title={config.kindTitle ?? ''}
          items={side.data?.byKind ?? []}
          total={total}
          metric={side.mode}
          labels={config.kindLabels}
          unit={config.kindUnit}
        />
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
    <div>
      <div
        role="tablist"
        aria-label="互动方向"
        className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/40 p-1 sm:grid-cols-4"
      >
        {ORDER.map((id, index) => (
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
              'rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              tab === id
                ? 'bg-card font-medium text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {CONFIG[id].tab}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`tips-panel-${tab}`}
        aria-labelledby={`tips-tab-${tab}`}
        className="mt-4"
      >
        <DirectionPanel side={sides[tab]} />
      </div>
    </div>
  )
}

export default function TipsPage() {
  const { status, login, loginAvailable } = useAuth()
  const { sides, loading, error, progress, refresh } = useDirectionStats(true)
  const [tab, setTab] = useState<DirectionId>('tip_out')
  const cutoff = ledgerCutoff()

  const startLogin = () => {
    void login({ economy: true }).catch(() => {})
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
          <Button variant="outline" size="sm" disabled={!loginAvailable} onClick={startLogin}>
            {loginAvailable ? '登录查看' : '登录暂未开放'}
          </Button>
        }
      >
        <p>登录后可以统计打赏与表情互动的去向、来源和排名。</p>
        <p className="text-[11px]">需要额外授权读取金币流水；只读流水，不会发起任何支付或表态。</p>
      </NoticeCard>
    )
  } else if (error !== null) {
    body = (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
        <p className="text-sm leading-relaxed text-destructive">{error.message}</p>
        {needsEconomy && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldQuestion className="mt-px size-3 shrink-0" aria-hidden />
            需要额外授权读取金币流水；只读流水，不会发起任何支付或表态。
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
      <div className="space-y-8">
        <div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {ORDER.map((id) => (
              <StatCard key={id} side={sides[id]} />
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            数据截至 {cutoff}（金币流水 T+1，今天及尚未同步的互动不计入）
          </p>
        </div>

        <DirectionTabs tab={tab} onChange={setTab} sides={sides} />

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          金币流水为 T+1 口径，今天及尚未同步的互动不计入，最新数据到前一天（{cutoff}）。
          打赏支出与送出的表情只记录落点（帖子或评论），不包含对方；收到的打赏与收到的表情带对方，
          可直接点开对方主页。同一帖子或评论的多次互动会合并，数据按账号缓存，当天只统计一次，
          需要更新时点「刷新」。
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:py-8">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">互动统计</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            统计打赏与表情互动的去向、来源和排名，数据来自金币流水，最新只到前一天。
          </p>
        </div>
        {status === 'authenticated' && !waiting && error === null && (
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1"
            onClick={refresh}
            disabled={loading}
          >
            <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden />
            刷新
          </Button>
        )}
      </header>
      {body}
    </div>
  )
}
