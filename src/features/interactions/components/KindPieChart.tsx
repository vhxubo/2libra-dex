import { PieChart as PieChartIcon, type LucideIcon } from 'lucide-react'
import { Cell, Pie, PieChart } from 'recharts'
import { formatCoins, formatPercent } from '@/features/economy/format'
import type { ActivityKindSummary, ActivityTargetKind } from '@/features/economy/useActivityStats'
import { metricValue } from '../directionSummary'
import { RankingHeader } from './RankingCard'

/** 分片配色走主题变量（见 index.css 的 --color-chart-*），切换主题时 SVG 自动跟随。 */
const SLICE_COLORS = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
] as const

/** 环形图固定尺寸：不依赖容器测量，窄屏与测试环境表现一致。 */
const CHART_SIZE = 168
const INNER_RADIUS = 56
const OUTER_RADIUS = 80

export interface KindPieChartProps {
  title: string
  /** 卡片头部的口径说明；不传时按主指标生成。 */
  hint?: string
  /** 卡片图标，默认饼图；页面可传方向图标以呼应 tab。 */
  icon?: LucideIcon
  items: ActivityKindSummary[]
  /** 构成合计：打赏按金币，表情按次数。 */
  total: number
  metric: 'coins' | 'count'
  labels: Record<ActivityTargetKind, string>
  /** 主指标的计数单位（笔 / 个）。 */
  unit: string
}

/**
 * 去向构成：与落点 / 对手方排名共用卡片规格（统一头部、边框、空态），
 * 用环形饼图区分帖子 / 评论 / 文章等落点类型，图例逐项给出笔数、金币与占比。
 */
export function KindPieChart({
  title,
  hint,
  icon: Icon = PieChartIcon,
  items,
  total,
  metric,
  labels,
  unit,
}: KindPieChartProps) {
  if (items.length === 0) return null
  const slices = [...items]
    .sort((a, b) => metricValue(b, metric) - metricValue(a, metric) || b.count - a.count)
    .map((item, index) => ({
      kind: item.kind,
      label: labels[item.kind] ?? item.kind,
      value: metricValue(item, metric),
      count: item.count,
      coins: item.coins,
      color: SLICE_COLORS[index % SLICE_COLORS.length],
    }))
  const centerUnit = metric === 'coins' ? '金币' : unit
  const metricName = metric === 'coins' ? '金币' : '次数'

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <RankingHeader
        title={title}
        hint={hint ?? `按${metricName}占比`}
        count={slices.length}
        countLabel={`共 ${slices.length} 类`}
        icon={Icon}
      />
      <div className="px-4 py-5 sm:px-5">
        {/* 饼图与图例同宽居中：占比列不会被拉到列宽尽头，窄屏下也不会显得松散 */}
        <div className="mx-auto w-full max-w-[15rem] space-y-4">
          <div className="relative mx-auto w-fit" aria-hidden="true">
            <PieChart width={CHART_SIZE} height={CHART_SIZE}>
              <Pie
                data={slices}
                dataKey="value"
                nameKey="label"
                innerRadius={INNER_RADIUS}
                outerRadius={OUTER_RADIUS}
                paddingAngle={2}
                stroke="var(--color-card)"
                strokeWidth={2}
                isAnimationActive={false}
              >
                {slices.map((slice) => (
                  <Cell key={slice.kind} fill={slice.color} />
                ))}
              </Pie>
            </PieChart>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xl font-semibold tabular-nums text-foreground">
                {formatCoins(total)}
              </span>
              <span className="text-[10px] text-muted-foreground">{centerUnit}</span>
            </div>
          </div>
          <ul className="space-y-1.5">
            {slices.map((slice) => (
              <li
                key={slice.kind}
                className="flex items-center gap-2.5 rounded-lg bg-muted/40 px-2.5 py-2"
              >
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: slice.color }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {slice.label}
                  </span>
                  <span className="block text-[11px] tabular-nums text-muted-foreground">
                    {formatCoins(slice.count)} {unit} · {formatCoins(slice.coins)} 金币
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                  {formatPercent(slice.value, total)}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="border-t border-border px-4 py-3 text-[11px] leading-relaxed text-muted-foreground sm:px-5">
        按落点类型汇总，占比以{metricName}计算；同一内容的多次互动已合并。
      </p>
    </section>
  )
}
