import type { ReactNode } from 'react'
import { RefreshCw, ShieldQuestion } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthContext'
import type { ActivityStats, ActivityStatsState } from '@/features/economy/useActivityStats'
import { Bar } from './BreakdownParts'
import { formatCoins } from '@/features/economy/format'

export interface BreakdownSectionProps {
  heading: string
  /** 标题 id；用固定 slug，避免中文/表情标题拼进 id 影响无障碍查询。 */
  headingId: string
  /** 未登录时的引导文案。 */
  loginPrompt: string
  /** 缺少 read:economy 时的补充说明。 */
  scopeHint: string
  /** 加载中文案里的名词，如「打赏」「表情」。 */
  noun: string
  stats: ActivityStatsState
  children: (data: ActivityStats) => ReactNode
}

/**
 * 详情面板外壳：登录态、授权缺失、加载进度与错误重试都由这里统一处理，
 * 具体的数据展示交给 children。
 */
export function BreakdownSection({
  heading,
  headingId,
  loginPrompt,
  scopeHint,
  noun,
  stats,
  children,
}: BreakdownSectionProps) {
  const { status, login, loginAvailable } = useAuth()
  const enabled = status === 'authenticated'
  const { data, loading, error, progress, refresh } = stats

  const startLogin = () => {
    // 收到的打赏读通知（read:me），打赏支出与表情读流水（read:economy），一次授权两个一起要
    void login({ economy: true, notifications: true }).catch(() => {})
  }

  const needsEconomy = error?.status === 403 && error.code === 'insufficient_scope'
  const needsLogin = status !== 'authenticated' || error?.status === 401

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-semibold">
          {heading}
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
          <p className="text-sm leading-relaxed text-muted-foreground">{loginPrompt}</p>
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
              {scopeHint}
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
              ? `正在统计 ${formatCoins(progress.scanned)} / ${formatCoins(progress.total)} 笔${noun}…`
              : `正在统计${noun}流水…`}
          </p>
          {progress !== null && progress.total > 0 && (
            <Bar ratio={progress.scanned / progress.total} />
          )}
        </div>
      ) : data !== null ? (
        children(data)
      ) : null}
    </section>
  )
}
