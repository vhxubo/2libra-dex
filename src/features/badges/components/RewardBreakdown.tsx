import { useActivityStats, type ActivityStats } from '@/features/economy/useActivityStats'
import { BreakdownSection } from './BreakdownSection'
import { KindBreakdown, TopTargets } from './BreakdownParts'
import {
  KIND_BREAKDOWN_LABELS,
  formatAverage,
  formatCoins,
  formatPercent,
  formatRange,
} from '@/features/economy/format'

function Summary({ stats, tipOutCoins }: { stats: ActivityStats; tipOutCoins: number | null }) {
  const coins = tipOutCoins ?? stats.scannedCoins
  const count = stats.totalCount > 0 ? stats.totalCount : stats.scannedCount
  const coverage = formatPercent(stats.scannedCoins, coins)
  const range = formatRange(stats.firstAt, stats.lastAt)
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

function RewardStatsBody({ stats, tipOutCoins }: { stats: ActivityStats; tipOutCoins: number | null }) {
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
      <KindBreakdown
        title="去向构成"
        items={stats.byKind}
        total={stats.scannedCoins}
        labels={KIND_BREAKDOWN_LABELS}
      />
      <TopTargets title="消耗最多的地方" items={stats.topTargets} />
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        按金币流水（send_reward）统计，T+1 更新，今天及未同步的打赏不计入；同一帖子或评论的多次打赏会合并。
        流水只记录打赏落点，不包含被打赏人。
      </p>
    </div>
  )
}

export interface RewardBreakdownProps {
  /** 个人常量里的累计打赏金币；没有拉到常量时为 null，退回流水合计。 */
  tipOutCoins: number | null
}

/** 「慷慨解囊」详情里的打赏去向：钱花在哪、哪里最多。 */
export function RewardBreakdown({ tipOutCoins }: RewardBreakdownProps) {
  const stats = useActivityStats(true, 'reward', null)

  return (
    <BreakdownSection
      heading="打赏去向"
      headingId="reward-breakdown-heading"
      loginPrompt="登录后可以看清每一笔打赏花在了哪个帖子或评论。"
      scopeHint="需要额外授权读取金币流水与打赏通知；只读数据，不会发起任何支付。"
      noun="打赏"
      stats={stats}
    >
      {(data) => <RewardStatsBody stats={data} tipOutCoins={tipOutCoins} />}
    </BreakdownSection>
  )
}
