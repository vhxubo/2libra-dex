import { useState } from 'react'
import { RefreshCw, ShieldQuestion } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthContext'
import {
  useRewardStats,
  type RewardKindSummary,
  type RewardRecipient,
  type RewardStats,
  type RewardTarget,
  type RewardTargetKind,
} from '../useRewardStats'

const numberFormat = new Intl.NumberFormat('zh-CN')

const KIND_LABELS: Record<RewardTargetKind, string> = {
  post: '帖子',
  comment: '评论',
  rss_article: '文章',
  other: '其他',
}

/** 构成行用完整说法，和徽章条件里的「打赏帖子 / 评论」对应。 */
const KIND_BREAKDOWN_LABELS: Record<RewardTargetKind, string> = {
  post: '帖子打赏',
  comment: '评论打赏',
  rss_article: '文章打赏',
  other: '其他打赏',
}

/** 详情里展示的榜单项数；接口返回 10 条，留出跨段合并余量。 */
const VISIBLE_RANK = 5

function formatCoins(value: number): string {
  return numberFormat.format(Math.round(value))
}

function formatPercent(part: number, whole: number): number {
  if (whole <= 0) return 0
  return Math.min(100, Math.round((part / whole) * 100))
}

function formatAverage(coins: number, count: number): string {
  if (count <= 0) return '0'
  const average = coins / count
  if (average >= 100) return formatCoins(average)
  return average.toFixed(1).replace(/\.0$/, '')
}

function formatMonth(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function Bar({ ratio, className }: { ratio: number; className?: string }) {
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)))
  return (
    <div className={className ?? 'h-1.5 w-full overflow-hidden rounded-full bg-muted'}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  )
}

function KindChip({ kind }: { kind: RewardTargetKind }) {
  return (
    <span className="shrink-0 rounded bg-secondary px-1 py-px text-[10px] leading-4 text-secondary-foreground">
      {KIND_LABELS[kind]}
    </span>
  )
}

function RecipientAvatar({ recipient }: { recipient: RewardRecipient }) {
  const [failed, setFailed] = useState(false)
  const initial = (recipient.username ?? '?').slice(0, 1).toUpperCase()
  if (recipient.avatarUrl === null || failed) {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[10px] font-medium text-secondary-foreground">
        {initial}
      </span>
    )
  }
  return (
    <img
      src={recipient.avatarUrl}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="size-5 shrink-0 rounded-full bg-muted object-cover"
    />
  )
}

function Summary({ stats, tipOutCoins }: { stats: RewardStats; tipOutCoins: number | null }) {
  const coins = tipOutCoins ?? stats.scannedCoins
  const count = stats.totalCount > 0 ? stats.totalCount : stats.scannedCount
  const coverage = formatPercent(stats.scannedCoins, coins)
  const range =
    stats.firstAt === null || stats.lastAt === null
      ? null
      : formatMonth(stats.firstAt) === formatMonth(stats.lastAt)
        ? formatMonth(stats.firstAt)
        : `${formatMonth(stats.firstAt)} 至 ${formatMonth(stats.lastAt)}`
  const incomplete = !stats.complete || coverage < 99

  return (
    <div className="rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">累计打赏</span>
        <span className="text-lg font-semibold tabular-nums text-foreground" data-testid="reward-total">
          {formatCoins(coins)}
          <span className="ml-1 text-xs font-normal text-muted-foreground">金币</span>
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {formatCoins(count)} 笔 · 平均每笔 {formatAverage(coins, count)} 金币
        {range !== null && <span> · {range}</span>}
      </p>
      {incomplete && (
        <p className="mt-1 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
          本次统计最近 {formatCoins(stats.scannedCount)} 笔流水，覆盖约 {coverage}% 金额。
        </p>
      )}
    </div>
  )
}

function KindBreakdown({ items, total }: { items: RewardKindSummary[]; total: number }) {
  if (items.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">去向构成</p>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.kind} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{KIND_BREAKDOWN_LABELS[item.kind]}</span>
              <span className="tabular-nums text-foreground">
                {formatCoins(item.count)} 笔 · {formatCoins(item.coins)} 金币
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

function targetLabel(target: RewardTarget): string {
  if (target.title !== null) return target.title
  if (target.excerpt !== null) return target.excerpt
  return '未标注位置'
}

function targetHint(target: RewardTarget): string {
  const parts = [target.title, target.excerpt].filter(
    (part): part is string => part !== null && part.trim() !== '',
  )
  return parts.length > 0 ? parts.join('\n') : '流水未提供帖子或评论信息'
}

function TopTargets({ items }: { items: RewardTarget[] }) {
  if (items.length === 0) return null
  const max = items[0]?.coins ?? 0
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">消耗最多的地方</p>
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
                {formatCoins(target.coins)}
              </span>
            </div>
            <div className="flex items-center gap-2 pl-[18px]">
              <Bar ratio={target.coins / Math.max(1, max)} className="h-1 flex-1 overflow-hidden rounded-full bg-muted" />
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {formatCoins(target.count)} 笔
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function TopRecipients({ items }: { items: RewardRecipient[] }) {
  if (items.length === 0) return null
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">打赏最多的人</p>
      <ul className="space-y-1.5">
        {items.slice(0, VISIBLE_RANK).map((recipient, index) => (
          <li
            key={`${recipient.id ?? recipient.username ?? 'unknown'}-${index}`}
            className="flex items-center gap-2 text-xs"
          >
            <span className="w-3 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
            <RecipientAvatar recipient={recipient} />
            <span className="min-w-0 flex-1 truncate">
              {recipient.username === null ? (
                <span className="text-muted-foreground">未标注对象</span>
              ) : (
                `@${recipient.username}`
              )}
            </span>
            <span className="shrink-0 font-medium tabular-nums text-foreground">
              {formatCoins(recipient.coins)}
            </span>
            <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
              {formatCoins(recipient.count)} 笔
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function RewardStatsBody({ stats, tipOutCoins }: { stats: RewardStats; tipOutCoins: number | null }) {
  if (stats.scannedCount === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border bg-muted/30 p-3 text-sm leading-relaxed text-muted-foreground">
        还没有打赏记录。打赏帖子或评论后，这里会显示每一笔的去向。
      </p>
    )
  }
  return (
    <div className="space-y-3">
      <Summary stats={stats} tipOutCoins={tipOutCoins} />
      <KindBreakdown items={stats.byKind} total={stats.scannedCoins} />
      <TopTargets items={stats.topTargets} />
      <TopRecipients items={stats.topRecipients} />
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        按金币流水（send_reward）统计，T+1 更新，今天及未同步的打赏不计入；同一帖子或评论的多次打赏会合并。
      </p>
    </div>
  )
}

export interface RewardBreakdownProps {
  /** 个人常量里的累计打赏金币；没有拉到常量时为 null，退回流水合计。 */
  tipOutCoins: number | null
}

/** 「慷慨解囊」详情里的打赏去向：钱花在哪、哪里最多、打赏谁最多。 */
export function RewardBreakdown({ tipOutCoins }: RewardBreakdownProps) {
  const { status, login, loginAvailable } = useAuth()
  const enabled = status === 'authenticated'
  const { data, loading, error, progress, refresh } = useRewardStats(enabled)

  const startLogin = () => {
    void login({ economy: true }).catch(() => {})
  }

  const needsEconomy = error?.status === 403 && error.code === 'insufficient_scope'
  const needsLogin = status !== 'authenticated' || error?.status === 401

  return (
    <section aria-labelledby="reward-breakdown-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="reward-breakdown-heading" className="text-sm font-semibold">
          打赏去向
        </h3>
        {enabled && data !== null && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground"
            onClick={refresh}
            disabled={loading}
          >
            <RefreshCw className={loading ? 'size-3 animate-spin' : 'size-3'} aria-hidden />
            刷新
          </Button>
        )}
      </div>

      {status === 'loading' ? (
        <div className="space-y-2" aria-live="polite">
          <div className="h-16 animate-pulse rounded-lg bg-muted" />
          <p className="text-xs text-muted-foreground">正在确认登录状态…</p>
        </div>
      ) : !enabled ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/30 p-3">
          <p className="text-sm leading-relaxed text-muted-foreground">
            登录后可以看清每一笔打赏花在了哪个帖子或评论、打赏谁最多。
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-2 h-8"
            disabled={!loginAvailable}
            onClick={startLogin}
          >
            {loginAvailable ? '登录查看' : '登录暂未开放'}
          </Button>
        </div>
      ) : error !== null ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
          <p className="text-sm leading-relaxed text-destructive">{error.message}</p>
          {needsEconomy && (
            <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
              <ShieldQuestion className="mt-px size-3 shrink-0" aria-hidden />
              需要额外授权读取金币流水；只读流水，不会发起任何支付。
            </p>
          )}
          <div className="mt-2 flex gap-2">
            {needsEconomy || needsLogin ? (
              <Button size="sm" className="h-8" disabled={!loginAvailable} onClick={startLogin}>
                {needsEconomy ? '授权查看' : '重新登录'}
              </Button>
            ) : (
              <Button variant="outline" size="sm" className="h-8" onClick={refresh}>
                重试
              </Button>
            )}
          </div>
        </div>
      ) : loading ? (
        <div className="space-y-2" aria-live="polite">
          <div className="h-16 animate-pulse rounded-lg bg-muted" />
          <p className="text-xs text-muted-foreground">
            {progress !== null && progress.total > 0
              ? `正在统计 ${formatCoins(progress.scanned)} / ${formatCoins(progress.total)} 笔打赏…`
              : '正在统计打赏流水…'}
          </p>
          {progress !== null && progress.total > 0 && (
            <Bar ratio={progress.scanned / progress.total} />
          )}
        </div>
      ) : data !== null ? (
        <RewardStatsBody stats={data} tipOutCoins={tipOutCoins} />
      ) : null}
    </section>
  )
}
