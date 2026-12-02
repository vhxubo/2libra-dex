import { cn } from '@/lib/utils'
import type { BadgeProgress, ClauseProgress } from '../progressRules'

const numberFormat = new Intl.NumberFormat('zh-CN')

function formatProgressNumber(value: number): string {
  return numberFormat.format(value)
}

function clauseValue(clause: ClauseProgress): string {
  const operator = clause.comparator === 'gt' ? '>' : '≥'
  return `${formatProgressNumber(clause.value)} / ${operator}${formatProgressNumber(clause.target)}`
}

/** 「超过」条件展示为 >，其余展示为 ≥，与归一化规则中的比较符一致。 */
function describeClause(clause: ClauseProgress): string {
  return `${clause.note ?? clause.label} ${clauseValue(clause)}`
}

function ProgressBar({ ratio, label }: { ratio: number; label: string }) {
  const percent = Math.round(ratio * 100)
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
    </div>
  )
}

interface BadgeProgressViewProps {
  progress: BadgeProgress
  /** compact 用于卡片与列表；detail 用于详情弹窗，展开每一条量化条件。 */
  variant?: 'compact' | 'detail'
  className?: string
}

/**
 * 按徽章展示逐条归一化条件的匹配结果。
 * 无法由个人常量判断的徽章不渲染任何进展内容（不解释「为什么测不了」），
 * 徽章本身的获取条件在卡片与详情里已经写清楚。
 */
export function BadgeProgressView({
  progress,
  variant = 'compact',
  className,
}: BadgeProgressViewProps) {
  if (progress.status === 'unmeasurable') return null

  const percent = Math.round(progress.ratio * 100)

  if (variant === 'compact') {
    const summary =
      progress.clauses.length === 1
        ? describeClause(progress.clauses[0])
        : `${progress.clauses.filter((clause) => clause.matched).length}/${progress.clauses.length} 项条件达标`
    return (
      <div
        data-testid="badge-progress"
        className={cn('space-y-1', className)}
        title={progress.clauses.map(describeClause).join('；')}
      >
        <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
          <span className={cn('truncate', progress.matched && 'text-foreground')}>{summary}</span>
          <span className="shrink-0 font-semibold tabular-nums text-foreground">{percent}%</span>
        </div>
        <ProgressBar ratio={progress.ratio} label="徽章进展" />
      </div>
    )
  }

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span>{progress.matched ? '已达获取条件' : '尚未达到获取条件'}</span>
        <span className="font-semibold tabular-nums text-foreground">{percent}%</span>
      </div>
      <ul className="space-y-2.5">
        {progress.clauses.map((clause) => (
          <li key={clause.key} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate text-muted-foreground" title={describeClause(clause)}>
                {clause.note ?? clause.label}
                {clause.note !== undefined && clause.note !== clause.label && (
                  <span className="ml-1 opacity-70">({clause.label})</span>
                )}
              </span>
              <span className="shrink-0 tabular-nums text-foreground">{clauseValue(clause)}</span>
            </div>
            <ProgressBar ratio={clause.ratio} label={`${clause.note ?? clause.label} 进展`} />
          </li>
        ))}
      </ul>
      {progress.caveat !== undefined && (
        <p className="text-xs leading-relaxed text-muted-foreground">注：{progress.caveat}</p>
      )}
    </div>
  )
}
