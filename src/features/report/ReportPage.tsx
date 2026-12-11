/**
 * 创作周报（/report）：近 3 天 / 近 7 天（不含今天）的产出、影响、沟通、关系、金币与徽章。
 *
 * 一次请求拿回 7 天原始事件，切换窗口只在前端重算，不重复回源。
 * 今天的数据一律不纳入：金币流水是 T+1，通知当天仍在累积，混进来会让同一份报告
 * 两次打开数字不一样。
 */
import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CalendarDays,
  ChevronRight,
  Eye,
  Info,
  MessageSquare,
  PenLine,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthContext'
import { formatCoins } from '@/features/economy/format'
import { cn } from '@/lib/utils'
import { deriveReport, fullDateLabel, type ReportWindowDays } from './derive'
import { REPORT_STAGES, useReport, type ReportProgressState } from './useReport'
import { StatTile } from './components/Cards'
import { PostPerformanceSection } from './components/PostPerformance'
import { WordCloudSection } from './components/WordCloud'
import {
  BadgeSection,
  CoinsSection,
  CommunicationSection,
  OutputSection,
  RelationshipSection,
} from './components/sections'

const WINDOW_OPTIONS: Array<{ days: ReportWindowDays; label: string; hint: string }> = [
  { days: 3, label: '近 3 天', hint: '更聚焦' },
  { days: 7, label: '近 7 天', hint: '完整一周' },
]

function WindowTabs({
  value,
  onChange,
}: {
  value: ReportWindowDays
  onChange: (value: ReportWindowDays) => void
}) {
  return (
    <div
      role="tablist"
      aria-label="统计窗口"
      className="inline-flex items-center gap-1 rounded-xl border border-border bg-muted/60 p-1"
    >
      {WINDOW_OPTIONS.map((option) => (
        <button
          key={option.days}
          type="button"
          role="tab"
          aria-selected={value === option.days}
          onClick={() => onChange(option.days)}
          className={cn(
            'rounded-lg px-3 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            value === option.days
              ? 'bg-card font-semibold text-primary shadow-sm ring-1 ring-primary/15'
              : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function OverviewCard({
  overview,
  rangeLabel,
  posts,
  comments,
  words,
  activeDays,
  days,
}: {
  overview: string
  rangeLabel: string
  posts: number
  comments: number
  words: number
  activeDays: number
  days: ReportWindowDays
}) {
  return (
    <section
      aria-label="本周概览"
      className="overflow-hidden rounded-2xl border border-primary/20 bg-gradient-to-br from-accent/70 via-card to-card p-4 sm:p-6"
    >
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <CalendarDays className="size-3.5" aria-hidden />
        {rangeLabel}
        <span className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium">
          不含今天 · T+1
        </span>
      </p>
      <p className="mt-2.5 text-lg font-semibold leading-relaxed tracking-tight sm:text-xl">
        {overview}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="发帖" value={posts} unit="篇" icon={PenLine} />
        <StatTile label="评论" value={comments} unit="条" icon={MessageSquare} />
        <StatTile label="总字数" value={formatCoins(words)} unit="字" icon={Sparkles} />
        <StatTile label="活跃天数" value={activeDays} unit={`/ ${days} 天`} icon={CalendarDays} />
      </div>
    </section>
  )
}

function LoadingSkeleton({ progress }: { progress: ReportProgressState }) {
  const completed = REPORT_STAGES.filter(
    (stage) => progress.stages[stage]?.status === 'done',
  ).length
  const latest = progress.latest
  const position = progress.queuePosition ?? 0
  const waiting = position > 0
  const detail =
    latest === null
      ? ''
      : latest.status === 'error'
        ? ` · ${latest.message ?? '获取失败'}`
        : latest.total !== undefined && latest.completed !== undefined
          ? ` · 已补全 ${latest.completed}/${latest.total} 篇`
          : latest.page !== undefined
            ? ` · 第 ${latest.page} 页 · 已扫 ${latest.scanned ?? 0} 条`
            : ''
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="h-4 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="mt-3 h-6 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="h-20 animate-pulse rounded-xl bg-muted/70 motion-reduce:animate-none" />
          ))}
        </div>
      </div>
      <div className="mx-auto max-w-xs">
        <div className="mb-2 flex items-center justify-between text-[11px] text-muted-foreground">
          <span>{waiting ? '周报排队中' : '正在生成周报'}</span>
          <span>
            {completed}/{REPORT_STAGES.length}
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${(completed / REPORT_STAGES.length) * 100}%` }}
          />
        </div>
      </div>
      <p className="text-center text-xs text-muted-foreground">
        {waiting
          ? (position === 1 ? '即将开始生成…' : `前面还有 ${position - 1} 份周报`)
          : (latest === null ? '正在连接周报服务…' : `${latest.label}${detail}`)}
      </p>
    </div>
  )
}

export default function ReportPage() {
  const { status, login, loginAvailable } = useAuth()
  const { data, loading, error, refresh, regenerate, fetchedAt, progress } = useReport(true)
  const [days, setDays] = useState<ReportWindowDays>(7)
  const view = useMemo(() => (data === null ? null : deriveReport(data, days)), [data, days])
  // 数据抓取失败时允许重算，分页和请求预算截断仍可复用。
  const degraded = data?.degraded === true

  const startLogin = () => {
    void login({ economy: true, notifications: true }).catch(() => {})
  }

  const needsScope = error?.status === 403 && error.code === 'insufficient_scope'
  const needsLogin = status !== 'authenticated' || error?.status === 401

  let body: React.ReactNode
  if (status === 'loading') {
    body = <LoadingSkeleton progress={progress} />
  } else if (status !== 'authenticated') {
    body = (
      <div className="flex flex-col items-center rounded-2xl border border-border bg-card px-6 py-12 text-center sm:py-16">
        <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
          <CalendarDays className="size-7" aria-hidden />
        </span>
        <h2 className="mb-3 text-lg font-semibold">生成你的创作周报</h2>
        <div className="max-w-md space-y-2 text-sm leading-relaxed text-muted-foreground">
          <p>登录后统计最近 7 天的发帖、评论、收到的互动、金币收支与徽章进展。</p>
          <p className="text-[11px]">
            需要额外授权读取通知与金币流水；只读数据，不会发起任何支付或表态。
          </p>
        </div>
        <Button className="mt-6" disabled={!loginAvailable} onClick={startLogin}>
          {loginAvailable ? '登录查看' : '登录暂未开放'}
        </Button>
      </div>
    )
  } else if (error !== null) {
    body = (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
        <p className="text-sm leading-relaxed text-destructive">{error.message}</p>
        {needsScope && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-px size-3 shrink-0" aria-hidden />
            周报需要读取通知与金币流水的权限；只读数据，不会发起任何支付或表态。
          </p>
        )}
        <div className="mt-3 flex gap-2">
          {needsScope || needsLogin ? (
            <Button size="sm" disabled={!loginAvailable} onClick={startLogin}>
              {needsScope ? '授权查看' : '重新登录'}
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={refresh}>
              重试
            </Button>
          )}
        </div>
      </div>
    )
  } else if (loading && view === null) {
    body = <LoadingSkeleton progress={progress} />
  } else if (view === null) {
    body = <LoadingSkeleton progress={progress} />
  } else {
    const quiet =
      view.output.posts + view.output.comments + data!.notifications.length + data!.transactions.length === 0
    body = (
      <div className="space-y-8 sm:space-y-10">
        <OverviewCard
          overview={view.overview}
          rangeLabel={`${fullDateLabel(view.range.start)} — ${fullDateLabel(view.range.end)}`}
          posts={view.output.posts}
          comments={view.output.comments}
          words={view.output.words}
          activeDays={view.output.activeDays}
          days={days}
        />

        {quiet && (
          <p className="flex items-start gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            <Info className="mt-px size-3.5 shrink-0" aria-hidden />
            这段时间没有发帖、评论、互动或金币流水。换个窗口或等下次同步后再来看。
          </p>
        )}

        <OutputSection view={view} />
        <WordCloudSection view={view} report={data!} />
        <PostPerformanceSection performance={view.performance} />
        <CommunicationSection view={view} />
        <RelationshipSection view={view} />
        <CoinsSection view={view} />
        <BadgeSection view={view} />

        <details className="group rounded-xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <Info className="size-4 shrink-0" aria-hidden />
            数据口径与统计说明
            <ChevronRight
              className="ml-auto size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
          </summary>
          <div className="grid gap-4 border-t border-border p-4 text-xs leading-relaxed text-muted-foreground sm:grid-cols-3 sm:p-5">
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <CalendarDays className="size-3.5" aria-hidden />
                时间窗
              </h3>
              <p>
                固定取「昨天往前 7 天」，今天的数据不计入：金币流水 T+1 落库，通知当天仍在累积。
                通知接口没有日期筛选，按时间倒序翻页到窗口起点为止（最多 10 页）。
              </p>
            </div>
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <Eye className="size-3.5" aria-hidden />
                帖子浏览与楼数
              </h3>
              <p>
                列表接口不返回浏览量，Worker 用匿名请求逐帖补详情，一次拿到浏览与楼层，避免带令牌读详情给帖子 +1 浏览；
                拿不到的显示「—」，不用 0 冒充。楼数取详情的 latest_comment_floor，只算顶层楼层，楼中楼计入回复数。
              </p>
            </div>
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <RefreshCw className="size-3.5" aria-hidden />
                每天只生成一次
              </h3>
              <p>
                窗口固定到昨天，当天数据不会再变，因此同一账号每天只生成一份并复用；
                跨零点自动换新。只有数据源抓取失败的异常报告可以点「重新生成」重算并覆盖当天这份，
                翻页截断不会因重算变多。
              </p>
            </div>
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck className="size-3.5" aria-hidden />
                只读与覆盖
              </h3>
              <p>
                全部为只读统计，不会发帖、打赏或表态。翻页上限、粉丝名单覆盖与单源失败都会在上方提示，
                不会用部分数据冒充完整结果。
              </p>
            </div>
          </div>
        </details>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-border pb-6">
        <div className="flex items-start gap-3 sm:gap-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-primary/15 bg-accent text-accent-foreground sm:size-12">
            <CalendarDays className="size-5 sm:size-6" aria-hidden />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">创作周报</h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="size-3" aria-hidden />
                只读统计
              </span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              近 7 天的产出、帖子表现、互动关系与金币收支，一次看全。
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <WindowTabs value={days} onChange={setDays} />
          {status === 'authenticated' && degraded && view !== null && error === null && (
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-2 rounded-lg"
              onClick={regenerate}
              disabled={loading}
            >
              <RefreshCw
                className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
                aria-hidden
              />
              重新生成
            </Button>
          )}
        </div>
      </header>

      {error === null && view !== null && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span>
            数据窗口 {fullDateLabel(view.range.start)} — {fullDateLabel(view.range.end)}
          </span>
          {fetchedAt !== null && (
            <span>获取于 {new Date(fetchedAt).toLocaleString('zh-CN', { hour12: false })}</span>
          )}
          <span className="rounded-md border border-border bg-card px-1.5 py-0.5">只统计到昨天</span>
          <span className="rounded-md border border-border bg-card px-1.5 py-0.5">每天只生成一次</span>
          {degraded && (
            <span className="rounded-md border border-amber-500/30 bg-amber-500/5 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
              数据源有缺失，可重新生成
            </span>
          )}
        </div>
      )}

      {view !== null && view.warnings.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
            <AlertTriangle className="size-3.5" aria-hidden />
            数据覆盖提示
          </p>
          <ul className="mt-1.5 list-disc space-y-1 ps-5 text-[11px] leading-relaxed text-muted-foreground">
            {view.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {body}
    </div>
  )
}
