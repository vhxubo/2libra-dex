/**
 * 周报的图表：每日产出、金币收支、节点构成、时段热力。
 *
 * 颜色一律取主题变量（`--color-chart-*` / `--color-positive` / `--color-negative`），
 * 深色模式自动跟随；金币收支按国内习惯「收入红、支出绿」。
 */
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatCoins } from '@/features/economy/format'
import type { CoinReason, DailyPoint, HourHeatmap, OutputSummary } from '../derive'

const AXIS_TICK = { fill: 'var(--color-muted-foreground)', fontSize: 11 } as const
const AXIS_LINE = { stroke: 'var(--color-border)' } as const

const TOOLTIP_STYLE = {
  background: 'var(--color-popover)',
  border: '1px solid var(--color-border)',
  borderRadius: 12,
  color: 'var(--color-popover-foreground)',
  fontSize: 12,
  boxShadow: '0 8px 24px rgb(0 0 0 / 0.12)',
} as const

const SLICE_COLORS = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-5)',
  'var(--color-chart-6)',
] as const

/** 每日产出：发帖 / 评论堆叠柱 + 收到回复折线，一眼看出「写了多少、被回多少」。 */
export function DailyActivityChart({ series }: { series: DailyPoint[] }) {
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} />
          <YAxis
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
            width={40}
          />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'var(--color-muted)' }} />
          <Bar
            dataKey="posts"
            name="发帖"
            stackId="a"
            fill="var(--color-chart-1)"
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
          <Bar
            dataKey="comments"
            name="评论"
            stackId="a"
            fill="var(--color-chart-2)"
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="repliesReceived"
            name="收到回复"
            stroke="var(--color-chart-3)"
            strokeWidth={2}
            dot={{ r: 2.5 }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** 金币收支：收入向上（红）、支出向下（绿），净额看柱子的整体高度差。 */
export function CoinFlowChart({ series }: { series: DailyPoint[] }) {
  const data = series.map((day) => ({
    label: day.label,
    income: day.coinsIn,
    expense: -day.coinsOut,
  }))
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} stackOffset="sign">
          <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} />
          <YAxis
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={56}
            tickFormatter={(value) => formatCoins(Number(value))}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            cursor={{ fill: 'var(--color-muted)' }}
            formatter={(value, name) =>
              [`${formatCoins(Math.abs(Number(value ?? 0)))} 金币`, String(name ?? '')] as [
                string,
                string,
              ]
            }
          />
          <Bar
            dataKey="income"
            name="收入"
            fill="var(--color-positive)"
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
          <Bar
            dataKey="expense"
            name="支出"
            fill="var(--color-negative)"
            radius={[0, 0, 3, 3]}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** 发帖节点分布：环形图 + 图例，节点少时也不会只剩一根柱子。 */
export function NodeDonut({ nodes, total }: { nodes: OutputSummary['nodes']; total: number }) {
  if (nodes.length === 0) return null
  const slices = nodes.slice(0, 6).map((node, index) => ({
    ...node,
    color: SLICE_COLORS[index % SLICE_COLORS.length],
  }))
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative w-fit" aria-hidden="true">
        <PieChart width={150} height={150}>
          <Pie
            data={slices}
            dataKey="count"
            nameKey="name"
            innerRadius={48}
            outerRadius={70}
            paddingAngle={2}
            stroke="var(--color-card)"
            strokeWidth={2}
            isAnimationActive={false}
          >
            {slices.map((slice) => (
              <Cell key={slice.name} fill={slice.color} />
            ))}
          </Pie>
        </PieChart>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-semibold tabular-nums">{total}</span>
          <span className="text-[10px] text-muted-foreground">篇</span>
        </div>
      </div>
      <ul className="w-full min-w-0 space-y-1.5">
        {slices.map((slice) => (
          <li key={slice.name} className="flex items-center gap-2.5 rounded-lg bg-muted/40 px-2.5 py-1.5">
            <span
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: slice.color }}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate text-xs font-medium">{slice.name}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {slice.count} 篇
            </span>
            <span className="w-10 shrink-0 text-right text-xs font-semibold tabular-nums">
              {Math.round((slice.count / Math.max(1, total)) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 发帖时段热力：行 = 日期，列 = 0-23 点，颜色深浅表示发帖 + 评论次数。 */
export function HourHeatmapGrid({ heatmap }: { heatmap: HourHeatmap }) {
  const hours = Array.from({ length: 24 }, (_, hour) => hour)
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[520px]">
          <div className="grid grid-cols-[3.25rem_repeat(24,minmax(0,1fr))] gap-1">
            <span aria-hidden="true" />
            {hours.map((hour) => (
              <span
                key={hour}
                className="text-center text-[10px] tabular-nums text-muted-foreground"
              >
                {hour % 3 === 0 ? hour : ''}
              </span>
            ))}
            {heatmap.rows.map((row) => (
              <div key={row.date} className="contents">
                <span className="flex items-center text-[11px] tabular-nums text-muted-foreground">
                  {row.label}
                </span>
                {row.hours.map((count, hour) => {
                  const ratio = heatmap.max <= 0 ? 0 : count / heatmap.max
                  return (
                    <span
                      key={`${row.date}-${hour}`}
                      title={`${row.label} ${hour}:00 · ${count} 次`}
                      className="aspect-square rounded-[3px] border border-border/40"
                      style={{
                        backgroundColor:
                          count === 0 ? 'var(--color-muted)' : 'var(--color-primary)',
                        opacity: count === 0 ? 1 : 0.2 + ratio * 0.8,
                      }}
                    />
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          少
          <span className="flex gap-0.5" aria-hidden="true">
            {[0.25, 0.5, 0.75, 1].map((step) => (
              <span
                key={step}
                className="size-3 rounded-[3px]"
                style={{ backgroundColor: 'var(--color-primary)', opacity: step }}
              />
            ))}
          </span>
          多
        </span>
        {heatmap.peakHour !== null && (
          <span>
            最活跃时段 <b className="font-semibold text-foreground">{heatmap.peakHour}:00</b>
          </span>
        )}
        <span>共 {heatmap.total} 次创作</span>
      </div>
    </div>
  )
}

/** 金币去向 / 来源：按 reason 排，带方向与金额，未知原因统一归「其他」。 */
export function ReasonBars({ reasons }: { reasons: CoinReason[] }) {
  const max = reasons[0]?.coins ?? 0
  return (
    <ul className="divide-y divide-border/70">
      {reasons.slice(0, 8).map((reason) => (
        <li key={reason.reason} className="flex items-center gap-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-xs font-medium">{reason.label}</span>
              <span className="shrink-0 text-xs font-semibold tabular-nums">
                {formatCoins(reason.coins)}
              </span>
            </span>
            <span className="mt-1.5 flex items-center gap-2">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${max <= 0 ? 0 : Math.max(4, Math.round((reason.coins / max) * 100))}%`,
                    backgroundColor:
                      reason.direction === 'in'
                        ? 'var(--color-positive)'
                        : reason.direction === 'out'
                          ? 'var(--color-negative)'
                          : 'var(--color-chart-4)',
                  }}
                />
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {reason.count} 笔
              </span>
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}
