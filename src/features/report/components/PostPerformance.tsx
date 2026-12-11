/**
 * 帖子表现：每篇帖子的浏览 / 回复 / 楼数，以及「分区 × 日期」交叉矩阵。
 *
 * 列表接口不返回浏览量，Worker 会匿名逐帖补一次详情（浏览 + 楼层）；
 * 拿不到的显示「—」，不会用 0 冒充。
 */
import { useState } from 'react'
import { Eye, Grid3x3, Layers, MessageSquare, PenLine, TrendingUp } from 'lucide-react'
import { formatCoins } from '@/features/economy/format'
import { cn } from '@/lib/utils'
import type { PostPerformanceCell, PostPerformanceSummary } from '../derive'
import { dateLabel, shanghaiDate } from '../derive'
import { EmptyHint, SectionCard, SectionHeading, StatTile } from './Cards'

type MetricKey = 'views' | 'replies' | 'floors' | 'posts'

const METRICS: Array<{ key: MetricKey; label: string }> = [
  { key: 'views', label: '浏览' },
  { key: 'replies', label: '回复' },
  { key: 'floors', label: '楼数' },
  { key: 'posts', label: '发帖' },
]

function cellValue(cell: PostPerformanceCell, metric: MetricKey): number {
  return cell[metric]
}

function postReplyRate(post: { views: number | null; commentCount: number }): string {
  if (post.views === null || post.views <= 0) return '—'
  return `${((post.commentCount / post.views) * 100).toFixed(1)}%`
}

function Matrix({
  performance,
  metric,
}: {
  performance: PostPerformanceSummary
  metric: MetricKey
}) {
  const { dates, rows } = performance.matrix
  const max = Math.max(
    1,
    ...rows.flatMap((row) => row.cells.map((cell) => cellValue(cell, metric))),
  )

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] border-separate border-spacing-1 text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-card px-1.5 py-1 text-left font-medium text-muted-foreground">
              分区
            </th>
            {dates.map((date) => (
              <th
                key={date.date}
                className="px-1 py-1 text-center text-[10px] font-normal tabular-nums text-muted-foreground"
              >
                {date.label}
              </th>
            ))}
            <th className="px-1.5 py-1 text-right text-[10px] font-medium text-muted-foreground">
              合计
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const total = row.cells.reduce((sum, cell) => sum + cellValue(cell, metric), 0)
            return (
              <tr key={row.name}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 max-w-24 truncate bg-card px-1.5 py-1 text-left font-medium"
                  title={row.name}
                >
                  {row.name}
                </th>
                {row.cells.map((cell, index) => {
                  const value = cellValue(cell, metric)
                  const ratio = value / max
                  return (
                    <td
                      key={dates[index]?.date ?? index}
                      className={cn(
                        'rounded-md px-1 py-1.5 text-center tabular-nums',
                        value === 0 ? 'text-muted-foreground/50' : 'font-medium text-foreground',
                      )}
                      style={
                        value === 0
                          ? undefined
                          : {
                              backgroundColor: `color-mix(in srgb, var(--color-primary) ${Math.round(
                                8 + ratio * 34,
                              )}%, var(--color-card))`,
                            }
                      }
                      title={`${row.name} · ${dates[index]?.label ?? ''}：发帖 ${cell.posts} · 浏览 ${cell.views} · 回复 ${cell.replies} · 楼 ${cell.floors}`}
                    >
                      {value === 0 ? '·' : formatCoins(value)}
                    </td>
                  )
                })}
                <td className="px-1.5 py-1 text-right font-semibold tabular-nums">
                  {formatCoins(total)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[10px] text-muted-foreground">
        颜色越深数值越高；行按浏览排序，超过 7 个分区时其余合并为「其他分区」。
      </p>
    </div>
  )
}

export function PostPerformanceSection({ performance }: { performance: PostPerformanceSummary }) {
  const [metric, setMetric] = useState<MetricKey>('views')
  const { posts } = performance

  return (
    <section aria-labelledby="report-performance-heading" className="space-y-4">
      <SectionHeading
        id="report-performance-heading"
        title="帖子表现"
        hint="每篇的浏览、回复与楼数，按时间和分区交叉看"
        icon={TrendingUp}
        action={
          performance.withViews < posts.length && posts.length > 0 ? (
            <span className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground">
              {performance.withViews} / {posts.length} 篇有浏览数据
            </span>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="总浏览"
          value={performance.withViews === 0 ? '—' : formatCoins(performance.totalViews)}
          unit="次"
          hint={performance.withViews === 0 ? '浏览数据暂不可用' : `篇均 ${formatCoins(performance.averageViews)}`}
          icon={Eye}
        />
        <StatTile
          label="总回复"
          value={formatCoins(performance.totalReplies)}
          unit="条"
          hint="含楼中楼"
          icon={MessageSquare}
        />
        <StatTile
          label="总楼数"
          value={performance.withFloors === 0 ? '—' : formatCoins(performance.totalFloors)}
          unit="楼"
          hint="顶层楼层，不含楼中楼"
          icon={Layers}
        />
        <StatTile
          label="平均回复率"
          value={performance.replyRate === null ? '—' : `${performance.replyRate}%`}
          hint="回复数 / 浏览数"
          icon={TrendingUp}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <SectionCard
          title="帖子明细"
          hint="按发布时间倒序，可点开原文"
          icon={PenLine}
          bodyClassName="px-0 py-0 sm:px-0"
        >
          {posts.length === 0 ? (
            <div className="px-4 py-4 sm:px-5">
              <EmptyHint>这段时间没有发帖。</EmptyHint>
            </div>
          ) : (
            <div className="max-h-[380px] overflow-auto">
              <table className="w-full min-w-[560px] text-xs">
                <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--color-border)]">
                  <tr className="text-[10px] text-muted-foreground">
                    <th className="px-4 py-2 text-left font-medium sm:px-5">帖子</th>
                    <th className="px-2 py-2 text-right font-medium">浏览</th>
                    <th className="px-2 py-2 text-right font-medium">回复</th>
                    <th className="px-2 py-2 text-right font-medium">楼</th>
                    <th className="px-4 py-2 text-right font-medium sm:px-5">回复率</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {posts.map((post) => (
                    <tr key={post.shortId} className="align-top">
                      <td className="max-w-0 px-4 py-2.5 sm:px-5">
                        <a
                          href={`https://2libra.com${post.path}`}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="line-clamp-2 rounded-sm font-medium hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          title={post.title}
                        >
                          {post.title}
                        </a>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                          <span className="rounded bg-muted px-1 py-0.5">
                            {post.nodeName ?? '未分类'}
                          </span>
                          <span>{dateLabel(shanghaiDate(Date.parse(post.createdAt)))}</span>
                          <span>{formatCoins(post.words)} 字</span>
                        </p>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {post.views === null ? '—' : formatCoins(post.views)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatCoins(post.commentCount)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {post.floors === null ? '—' : formatCoins(post.floors)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground sm:px-5">
                        {postReplyRate(post)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="分区 × 日期"
          hint="交叉看哪个分区在哪天起量"
          icon={Grid3x3}
          action={
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5">
              {METRICS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={metric === option.key}
                  onClick={() => setMetric(option.key)}
                  className={cn(
                    'rounded-md px-1.5 py-0.5 text-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    metric === option.key
                      ? 'bg-card font-semibold text-primary shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          }
        >
          {performance.matrix.rows.length === 0 ? (
            <EmptyHint>这段时间没有发帖，交叉矩阵会在下次发帖后出现。</EmptyHint>
          ) : (
            <Matrix performance={performance} metric={metric} />
          )}
        </SectionCard>
      </div>

      {performance.topPost !== null && (
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <TrendingUp className="mt-px size-3 shrink-0" aria-hidden />
          浏览最高的是「{performance.topPost.title}」，{formatCoins(performance.topPost.views ?? 0)} 次浏览、
          {formatCoins(performance.topPost.commentCount)} 条回复、
          {performance.topPost.floors === null ? '—' : formatCoins(performance.topPost.floors)} 楼。
        </p>
      )}
    </section>
  )
}
