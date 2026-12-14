/**
 * 周报的六个区块：产出、影响、沟通、关系、金币、徽章与等级。
 * 每个区块只负责排版，口径全部来自 `derive.ts`。
 */
import {
  ArrowDownLeft,
  ArrowUpRight,
  BadgeCheck,
  CalendarDays,
  Coins,
  Flame,
  HandCoins,
  Heart,
  MessageSquare,
  PenLine,
  Repeat2,
  Share2,
  Sparkles,
  Target,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react'
import { Avatar } from '@/components/Avatar'
import { formatCoins, profileUrl } from '@/features/economy/format'
import { Bar, RankNumber } from '@/features/interactions/components/RankingCard'
import { cn } from '@/lib/utils'
import type { ReportView } from '../derive'
import { isoDayLabel, signed } from '../derive'
import { CoinFlowChart, DailyActivityChart, HourHeatmapGrid, NodeDonut, ReasonBars } from './Charts'
import { EmptyHint, SectionCard, SectionHeading, StatTile } from './Cards'
import { BadgeImage } from '@/features/badges/components/BadgeImage'
import { RelationshipNetwork } from './RelationshipNetwork'

function LegendChip({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <span className="size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
      {label}
    </span>
  )
}

/* ------------------------------------------------------------------ *
 * 产出与节奏
 * ------------------------------------------------------------------ */

export function OutputSection({ view }: { view: ReportView }) {
  const { output } = view
  const busiestDay = [...output.series].sort(
    (a, b) => b.posts + b.comments - (a.posts + a.comments),
  )[0]
  const busiestCount = busiestDay === undefined ? 0 : busiestDay.posts + busiestDay.comments

  return (
    <section aria-labelledby="report-output-heading" className="space-y-4">
      <SectionHeading
        title="产出"
        hint="写了多少、写在哪里、什么时候写"
        icon={PenLine}
      />
      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <SectionCard
          title="每日产出"
          hint="柱：发帖 / 评论；线：收到的回复"
          icon={MessageSquare}
          action={
            <div className="flex items-center gap-3">
              <LegendChip color="var(--color-chart-1)" label="发帖" />
              <LegendChip color="var(--color-chart-2)" label="评论" />
              <LegendChip color="var(--color-chart-3)" label="收到回复" />
            </div>
          }
        >
          <DailyActivityChart series={output.series} />
        </SectionCard>

        <SectionCard title="发帖节点分布" hint="按帖子数排序" icon={Target}>
          {output.nodes.length === 0 ? (
            <EmptyHint>这段时间没有发帖，节点分布会在下次发帖后出现。</EmptyHint>
          ) : (
            <NodeDonut nodes={output.nodes} total={output.posts} />
          )}
        </SectionCard>
      </div>

      <SectionCard title="创作时段热力" hint="行是日期，列是东八区 0-23 点" icon={CalendarDays}>
        <HourHeatmapGrid heatmap={output.heatmap} />
      </SectionCard>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="总字数" value={formatCoins(output.words)} unit="字" icon={PenLine} />
        <StatTile
          label="活跃天数"
          value={output.activeDays}
          unit={`/ ${view.days} 天`}
          icon={CalendarDays}
        />
        <StatTile
          label="最长连续活跃"
          value={output.longestStreak}
          unit="天"
          hint={output.longestStreak >= 3 ? '节奏很稳' : '中间有断档'}
          icon={Flame}
        />
        <StatTile
          label="最忙的一天"
          value={busiestCount}
          unit="次创作"
          hint={busiestDay === undefined ? undefined : busiestDay.label}
          icon={TrendingUp}
        />
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ *
 * 沟通：互动对象与亲密度
 * ------------------------------------------------------------------ */

const RECEIVED_ITEMS = [
  { key: 'replies', label: '回复', icon: MessageSquare },
  { key: 'mentions', label: '@ 提及', icon: Sparkles },
  { key: 'reactions', label: '表态', icon: Heart },
  { key: 'favorites', label: '收藏 / 置顶', icon: BadgeCheck },
  { key: 'follows', label: '关注', icon: UserPlus },
  { key: 'rewards', label: '打赏', icon: HandCoins },
] as const

export function CommunicationSection({ view }: { view: ReportView }) {
  const { communication } = view
  const { received, people } = communication
  const top = people.slice(0, 10)

  return (
    <section aria-labelledby="report-communication-heading" className="space-y-4">
      <SectionHeading
        title="沟通"
        hint="谁在和你说话，亲密度怎么排"
        icon={Users}
        action={
          <span className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] tabular-nums text-muted-foreground">
            {communication.totalInteractions} 次互动 · {communication.totalPeople} 人
          </span>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[1.05fr_1fr]">
        <SectionCard
          title="Top 互动对象"
          hint="亲密度按互动类型加权，最高分归一化为 100"
          icon={Heart}
          bodyClassName="px-0 py-0 sm:px-0"
        >
          {top.length === 0 ? (
            <div className="px-4 py-4 sm:px-5">
              <EmptyHint>这段时间还没有人和你互动。发帖或评论后，这里会列出最常来往的人。</EmptyHint>
            </div>
          ) : (
            <ol className="divide-y divide-border/70">
              {top.map((person, index) => (
                <li key={person.key} className="flex items-start gap-2.5 px-4 py-3 sm:gap-3 sm:px-5">
                  <RankNumber index={index} />
                  <Avatar
                    src={person.avatarUrl}
                    seed={person.username ?? person.id}
                    className="size-9 border border-border"
                    pro={person.isPro}
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      {person.username === null ? (
                        <span className="text-sm text-muted-foreground">未署名用户</span>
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
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-foreground">
                        {person.intimacy}
                        <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">亲密度</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Bar ratio={person.intimacy / 100} className="h-1.5 flex-1" />
                      <span
                        className={cn(
                          'shrink-0 rounded-md px-1.5 py-0.5 text-[10px]',
                          person.tier === '灵魂搭子'
                            ? 'bg-primary text-primary-foreground'
                            : person.tier === '常来往'
                              ? 'bg-accent text-accent-foreground'
                              : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {person.tier}
                      </span>
                    </div>
                    {person.tags.length > 0 && (
                      <p className="flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                        {person.tags.map((tag) => (
                          <span key={tag} className="rounded bg-muted px-1.5 py-0.5">
                            {tag}
                          </span>
                        ))}
                        {person.bidirectional && (
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-primary">
                            有来有往
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </SectionCard>

        <div className="grid content-start gap-4">
          <SectionCard
            title="关系网络"
            hint="自己居中；越亲密头像越大、连线越短"
            icon={Share2}
            bodyClassName="p-2 sm:p-3"
          >
            <RelationshipNetwork people={people} self={communication.self} />
          </SectionCard>

          <SectionCard title="双向互动占比" hint="互关或金币有来有往" icon={Repeat2}>
            <div className="flex items-end justify-between gap-3">
              <span className="text-3xl font-semibold tabular-nums">
                {communication.bidirectionalRatio}
                <span className="ml-0.5 text-sm font-normal text-muted-foreground">%</span>
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {communication.bidirectional} / {communication.totalPeople} 人
              </span>
            </div>
            <Bar ratio={communication.bidirectionalRatio / 100} className="mt-3 h-2 w-full" />
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              有来有往 = 互相关注，或我打赏过对方。回复的目标作者接口不返回，因此「我评论了谁」暂不计入。
            </p>
          </SectionCard>

          <SectionCard title="收到的互动" hint="按通知类型统计" icon={ArrowDownLeft}>
            <div className="grid grid-cols-3 gap-2">
              {RECEIVED_ITEMS.map(({ key, label, icon: Icon }) => {
                const value = key === 'rewards' ? received.rewardCoins : received[key]
                return (
                  <div key={key} className="rounded-lg bg-muted/40 px-2 py-2 text-center">
                    <Icon className="mx-auto size-3.5 text-muted-foreground" aria-hidden />
                    <p className="mt-1 text-sm font-semibold tabular-nums">
                      {formatCoins(value)}
                      {key === 'rewards' && <span className="text-[10px] font-normal"> 金币</span>}
                    </p>
                    <p className="text-[10px] text-muted-foreground">{label}</p>
                  </div>
                )
              })}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              表态通知可能把同一批表态合并成一条，数量会少于实际次数。
            </p>
          </SectionCard>
        </div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ *
 * 关系
 * ------------------------------------------------------------------ */

export function RelationshipSection({ view }: { view: ReportView }) {
  const { relationship } = view

  return (
    <section aria-labelledby="report-relationship-heading" className="space-y-4">
      <SectionHeading title="关系" hint="粉丝、关注与回关" icon={UserPlus} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile
          label="新增粉丝"
          value={relationship.newFollowerCount}
          unit="人"
          hint="按对方的关注日期落窗口"
          icon={UserPlus}
        />
        <StatTile
          label="当前粉丝"
          value={relationship.followerTotal === null ? '—' : formatCoins(relationship.followerTotal)}
          unit="人"
          icon={Users}
        />
        <StatTile
          label="回关率"
          value={relationship.followBackRate === null ? '—' : `${relationship.followBackRate}%`}
          hint={
            relationship.followBackKnown === 0
              ? '粉丝名单未覆盖到新粉丝'
              : `已回关 ${relationship.followBackCount} / ${relationship.followBackKnown}`
          }
          icon={Repeat2}
        />
      </div>

      <SectionCard title="新粉丝" hint="按关注日期排序，可点开主页" icon={UserPlus}>
        {relationship.newFollowers.length === 0 ? (
          <EmptyHint>这段时间没有新粉丝。</EmptyHint>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {relationship.newFollowers.slice(0, 24).map((follower) => (
              <li key={follower.username}>
                <a
                  href={profileUrl(follower.username)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex items-center gap-2 rounded-full border border-border bg-card py-1 pe-3 ps-1 text-xs transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={`${isoDayLabel(follower.at)} 关注了你`}
                >
                  <Avatar
                    src={follower.avatarUrl}
                    seed={follower.username}
                    className="size-6"
                    pro={follower.isPro}
                  />
                  <span className="max-w-28 truncate">@{follower.username}</span>
                  {follower.followedBack === true && (
                    <span className="rounded bg-primary/10 px-1 text-[10px] text-primary">已回关</span>
                  )}
                  {follower.followedBack === false && (
                    <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">未回关</span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </section>
  )
}

/* ------------------------------------------------------------------ *
 * 金币
 * ------------------------------------------------------------------ */

export function CoinsSection({ view }: { view: ReportView }) {
  const { coins } = view
  const expenseReasons = coins.reasons.filter((reason) => reason.direction !== 'in')
  const incomeReasons = coins.reasons.filter((reason) => reason.direction === 'in')

  return (
    <section aria-labelledby="report-coins-heading" className="space-y-4">
      <SectionHeading title="金币" hint="收支、节省与打赏" icon={Coins} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="收入" value={coins.income === 0 ? '0' : `+${formatCoins(coins.income)}`} unit="金币" tone="positive" icon={ArrowDownLeft} />
        <StatTile label="支出" value={coins.expense === 0 ? '0' : `-${formatCoins(coins.expense)}`} unit="金币" tone="negative" icon={ArrowUpRight} />
        <StatTile
          label="净收益"
          value={signed(Math.round(coins.net))}
          unit="金币"
          tone={coins.net >= 0 ? 'positive' : 'negative'}
          icon={Coins}
        />
        <StatTile
          label="节省"
          value={formatCoins(coins.saved)}
          unit="金币"
          hint="徽章属性 / 潘多拉修正少扣的部分"
          icon={Sparkles}
        />
        <StatTile
          label="溢价支出"
          value={formatCoins(coins.extra)}
          unit="金币"
          hint="实际扣费高于标价的部分"
          icon={TrendingUp}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="每日收支" hint="收入向上（红）、支出向下（绿）" icon={Coins}>
          <CoinFlowChart series={view.output.series} />
        </SectionCard>
        <SectionCard title="收支构成" hint="按流水原因汇总，未知原因归「其他」" icon={Target}>
          {coins.reasons.length === 0 ? (
            <EmptyHint>这段时间没有金币流水。</EmptyHint>
          ) : (
            <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-[11px] font-medium text-muted-foreground">支出</p>
                {expenseReasons.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">没有支出。</p>
                ) : (
                  <ReasonBars reasons={expenseReasons} />
                )}
              </div>
              <div>
                <p className="mb-1 text-[11px] font-medium text-muted-foreground">收入</p>
                {incomeReasons.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">没有收入。</p>
                ) : (
                  <ReasonBars reasons={incomeReasons} />
                )}
              </div>
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <SectionCard
          title="打赏在哪"
          hint={`共 ${coins.tipsOut.count} 笔 · 均价 ${formatCoins(coins.tipsOut.average)} · 可点回原文`}
          icon={Target}
        >
          {coins.tipsOut.targets.length === 0 ? (
            <EmptyHint>流水没有提供打赏落点。</EmptyHint>
          ) : (
            <ul className="space-y-2.5">
              {coins.tipsOut.targets.map((target) => (
                <li key={target.key} className="flex items-start justify-between gap-2">
                  {target.path === null ? (
                    <span className="line-clamp-2 min-w-0 flex-1 text-xs">{target.title}</span>
                  ) : (
                    <a
                      href={`https://2libra.com${target.path}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="line-clamp-2 min-w-0 flex-1 rounded-sm text-xs hover:text-primary hover:underline"
                    >
                      {target.title}
                    </a>
                  )}
                  <span className="shrink-0 text-xs font-semibold tabular-nums">
                    {formatCoins(target.coins)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            打赏流水不返回收款人，因此只按内容落点汇总，不列出「打赏给谁」。
          </p>
        </SectionCard>

        <SectionCard
          title="收到打赏"
          hint={`共 ${coins.tipsIn.count} 笔 · 合计 ${formatCoins(coins.tipsIn.coins)} 金币`}
          icon={ArrowDownLeft}
        >
          {coins.tipsIn.people.length === 0 ? (
            <EmptyHint>这段时间没有收到打赏。</EmptyHint>
          ) : (
            <ul className="space-y-2.5">
              {coins.tipsIn.people.map((person) => (
                <li key={person.key} className="flex items-center gap-2.5">
                  <Avatar src={person.avatarUrl} seed={person.username ?? person.key} className="size-7" pro={person.isPro} />
                  {person.username === null ? (
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">未标注打赏人</span>
                  ) : (
                    <a
                      href={profileUrl(person.username)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="min-w-0 flex-1 truncate rounded-sm text-xs hover:text-primary hover:underline"
                    >
                      @{person.username}
                    </a>
                  )}
                  <span className="shrink-0 text-xs font-semibold tabular-nums text-positive">
                    +{formatCoins(person.coins)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            打赏人取自打赏通知，与互动统计、赞助墙同一口径；金币池分账、红包等非个人打赏不计入。
            {coins.tipsIn.unknown > 0 && `另有 ${coins.tipsIn.unknown} 笔通知未带打赏人。`}
          </p>
        </SectionCard>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ *
 * 徽章与等级
 * ------------------------------------------------------------------ */

export function BadgeSection({ view }: { view: ReportView }) {
  const { badges } = view

  return (
    <section aria-labelledby="report-badges-heading" className="space-y-4">
      <SectionHeading title="徽章与等级" hint="这周拿到了什么" icon={BadgeCheck} />
      <div className="grid gap-4 lg:grid-cols-[0.9fr_1.6fr]">
        <SectionCard title="等级" hint="当前等级与窗口内的升级记录" icon={TrendingUp}>
          <div className="flex items-end justify-between gap-2">
            <span className="text-3xl font-semibold tabular-nums">
              Lv.{badges.level ?? '—'}
            </span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              这 {view.days} 天升级 {badges.levelUps.length} 次
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {badges.levelUps.length === 0
              ? '这段时间没有升级通知。'
              : `最高升到 Lv.${Math.max(...badges.levelUps.map((up) => up.level ?? 0))}。`}
          </p>
          {badges.levelUps.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {badges.levelUps.slice(0, 5).map((up) => (
                <li key={`${up.at}-${up.level}`} className="flex items-center justify-between rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
                  <span>升级通知</span>
                  <span className="tabular-nums text-muted-foreground">
                    {up.level === null ? isoDayLabel(up.at) : `→ Lv.${up.level}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="新徽章"
          hint={`共 ${badges.total} 枚 · 这 ${view.days} 天新增 ${badges.earned.length} 枚`}
          icon={BadgeCheck}
        >
          {badges.earned.length === 0 ? (
            <EmptyHint>这段时间没有新徽章。已佩戴的徽章会显示在下方。</EmptyHint>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {badges.earned.map((badge) => (
                <li key={badge.code} className="flex items-center gap-2 rounded-xl border border-border bg-muted/20 p-2">
                  {badge.iconUrlLarge === null && badge.iconUrl === null ? (
                    <span className="size-8 shrink-0 rounded-md bg-muted" aria-hidden="true" />
                  ) : (
                    <BadgeImage
                      src={(badge.iconUrlLarge ?? badge.iconUrl) as string}
                      alt={badge.name}
                      className="size-8"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{badge.name}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {isoDayLabel(badge.achievedAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {badges.equipped.length > 0 && (
            <div className="mt-3 border-t border-border pt-3">
              <p className="mb-1.5 text-[11px] text-muted-foreground">当前佩戴</p>
              <ul className="flex flex-wrap gap-1.5">
                {badges.equipped.map((badge) => (
                  <li key={badge.name} className="flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-1 text-[11px]">
                    {badge.iconUrl !== null && (
                      <BadgeImage src={badge.iconUrl} alt={badge.name} className="size-4" />
                    )}
                    {badge.name}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </SectionCard>
      </div>
    </section>
  )
}
