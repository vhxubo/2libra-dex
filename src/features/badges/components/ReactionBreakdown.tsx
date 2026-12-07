import { useActivityStats, type ActivityStats } from '@/features/economy/useActivityStats'
import { REACTION_CONFIG, type ReactionBadgeId, type ReactionConfig } from '../reactionConfig'
import { BreakdownSection } from './BreakdownSection'
import { KindBreakdown, TopPeople, TopTargets } from './BreakdownParts'
import { formatAverage, formatCoins, formatPercent, formatRange } from '@/features/economy/format'

function ReactionSummary({
  stats,
  total,
  label,
}: {
  stats: ActivityStats
  total: number | null
  label: string
}) {
  const count = stats.scannedCount
  const accumulated = total ?? count
  const coverage = formatPercent(count, accumulated)
  const range = formatRange(stats.firstAt, stats.lastAt)
  const incomplete = !stats.complete || coverage < 99

  return (
    <div className="rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span
          className="text-lg font-semibold tabular-nums text-foreground"
          data-testid="reaction-total"
        >
          {formatCoins(accumulated)}
          <span className="ml-1 text-xs font-normal text-muted-foreground">个</span>
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {formatCoins(count)} 个 · 平均每个 {formatAverage(stats.scannedCoins, count)} 金币
        {range !== null && <span> · {range}</span>}
      </p>
      {incomplete && (
        <p className="mt-1 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
          本次统计最近 {formatCoins(count)} 个，覆盖约 {coverage}% 数量。
        </p>
      )}
    </div>
  )
}

function ReactionStatsBody({
  stats,
  config,
  total,
}: {
  stats: ActivityStats
  config: ReactionConfig
  total: number | null
}) {
  // 面板只统计徽章对应的那一种表情（❤️ / 👍），其他表情不计入，因此不做「表情构成」；
  // 这里的总数只用于「扫到了流水但识别不出目标表情」的提示。
  const scannedReactions = stats.byEmoji.reduce((sum, item) => sum + item.count, 0)

  if (stats.scannedCount === 0) {
    return (
      <div className="space-y-2">
        <p className="rounded-lg border border-dashed border-border bg-muted/30 p-3 text-sm leading-relaxed text-muted-foreground">
          {config.emptyHint}
        </p>
        {scannedReactions > 0 && (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            本次扫描到 {formatCoins(scannedReactions)} 笔表态流水，但没有识别出目标表情，可能是站点更换了表情写法。
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <ReactionSummary stats={stats} total={total} label={config.totalLabel} />
      <KindBreakdown
        title={config.kindTitle}
        items={stats.byKind}
        total={stats.scannedCoins}
        unit="个"
      />
      <TopTargets title={config.targetTitle} items={stats.topTargets} mode="count" />
      {config.peopleTitle !== undefined && (
        <TopPeople title={config.peopleTitle} items={stats.topRecipients} mode="count" />
      )}
      <p className="text-[11px] leading-relaxed text-muted-foreground">{config.footnote}</p>
    </div>
  )
}

export interface ReactionBreakdownProps {
  badgeId: ReactionBadgeId
  /** 个人常量里的累计数量；缺失时为 null，退回流水合计。 */
  total: number | null
}

/** 「温暖的人」「观点不错」详情里的表态明细：❤️ 送到了哪 / 👍 是谁给的。 */
export function ReactionBreakdown({ badgeId, total }: ReactionBreakdownProps) {
  const config = REACTION_CONFIG[badgeId]
  const stats = useActivityStats(true, config.type, config.emoji)

  return (
    <BreakdownSection
      heading={config.heading}
      headingId="reaction-breakdown-heading"
      loginPrompt={config.loginPrompt}
      scopeHint={config.scopeHint}
      noun="表态"
      stats={stats}
    >
      {(data) => <ReactionStatsBody stats={data} config={config} total={total} />}
    </BreakdownSection>
  )
}
