import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/features/auth/AuthContext'
import { createUserCache } from '@/lib/userDataCache'

/** 缓存数据最多展示 24 小时，超时后不展示旧值。 */
const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000
/** 进入页面/切回标签页时的后台校验节流：30 秒内不重复回源。 */
const REVALIDATE_MIN_INTERVAL_MS = 30 * 1000
/** 页面停留期间的定时刷新间隔。 */
const AUTO_REFRESH_MS = 5 * 60 * 1000

const cache = createUserCache<string[]>({
  storagePrefix: '2libra:user-badges',
  maxAgeMs: MAX_CACHE_AGE_MS,
  validate: (value) =>
    Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : null,
})

/** 测试专用：清空模块级缓存与在途请求。 */
export function resetEarnedBadgesCache(): void {
  cache.clear()
}

async function loadUserBadges(username: string, mode: 'force' | 'background') {
  return cache.load(username, mode, REVALIDATE_MIN_INTERVAL_MS, async (force) => {
    const response = await fetch('/api/auth/user-badges', force ? { cache: 'no-store' } : undefined)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json().catch(() => null)) as
      | { username?: unknown; badges?: unknown }
      | null
    if (
      data === null ||
      data.username !== username ||
      !Array.isArray(data.badges) ||
      data.badges.some((id) => typeof id !== 'string')
    ) {
      throw new Error('徽章数据格式异常或用户不匹配')
    }
    return data.badges
  })
}

interface LoadOutcome {
  status: 'loaded' | 'failed'
  ids?: string[]
  fetchedAt?: number
}

export interface EarnedBadgesState {
  /** 已获得徽章 id 集合；未登录、加载中或加载失败时为 null。 */
  earnedIds: ReadonlySet<string> | null
  /** 当前是否存在可用会话用户。 */
  enabled: boolean
  /** 初次获取或手动刷新时是否仍在拉取。 */
  loading: boolean
  /** 初次获取或最近一次手动刷新是否失败。 */
  error: boolean
  /** 最近一次成功获取的时间戳；未拉取到时为 null。 */
  lastUpdated: number | null
  /** 绕过缓存，重新获取徽章状态。 */
  refresh: () => Promise<void>
}

/**
 * 登录后拉取当前用户在 2libra 已获得的徽章。
 * 结果存入内存 + localStorage，进入页面先展示缓存再后台校验；
 * 页面停留期间定时刷新、标签页切回可见时校验，手动刷新始终绕过缓存。
 */
export function useEarnedBadges(): EarnedBadgesState {
  const { status, user } = useAuth()
  const username = user?.username ?? null
  const [outcome, setOutcome] = useState<{ username: string; outcome: LoadOutcome } | null>(null)
  const [refreshingUsername, setRefreshingUsername] = useState<string | null>(null)
  const [refreshErrorUsername, setRefreshErrorUsername] = useState<string | null>(null)

  useEffect(() => {
    if (status !== 'authenticated' || username === null) return
    let cancelled = false
    const cached = cache.read(username)
    if (cached !== null) {
      queueMicrotask(() => {
        if (!cancelled) {
          setOutcome({
            username,
            outcome: { status: 'loaded', ids: cached.data, fetchedAt: cached.fetchedAt },
          })
        }
      })
    }
    void loadUserBadges(username, 'background')
      .then((record) => {
        if (cancelled) return
        setOutcome({
          username,
          outcome: { status: 'loaded', ids: record.data, fetchedAt: record.fetchedAt },
        })
        setRefreshErrorUsername(null)
      })
      .catch(() => {
        if (cancelled || cached !== null) return
        // 拉取失败按“无数据”降级，等下次挂载重试
        setOutcome({ username, outcome: { status: 'failed' } })
      })
    return () => {
      cancelled = true
    }
  }, [status, username])

  useEffect(() => {
    if (status !== 'authenticated' || username === null) return
    let cancelled = false
    const revalidate = () => {
      if (document.visibilityState !== 'visible') return
      void loadUserBadges(username, 'background')
        .then((record) => {
          if (!cancelled) {
            setOutcome({
              username,
              outcome: { status: 'loaded', ids: record.data, fetchedAt: record.fetchedAt },
            })
          }
        })
        .catch(() => {
          // 后台刷新失败保留现有数据
        })
    }
    const timer = window.setInterval(revalidate, AUTO_REFRESH_MS)
    document.addEventListener('visibilitychange', revalidate)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', revalidate)
    }
  }, [status, username])

  const refresh = useCallback(async () => {
    if (status !== 'authenticated' || username === null) return
    setRefreshingUsername(username)
    setRefreshErrorUsername(null)
    try {
      const record = await loadUserBadges(username, 'force')
      setOutcome({
        username,
        outcome: { status: 'loaded', ids: record.data, fetchedAt: record.fetchedAt },
      })
    } catch {
      // 保留最近一次成功结果；若还没有成功结果，则留下可重试的失败态
      setRefreshErrorUsername(username)
      setOutcome((previous) =>
        previous?.username === username && previous.outcome.status === 'loaded'
          ? previous
          : { username, outcome: { status: 'failed' } },
      )
    } finally {
      setRefreshingUsername((current) => (current === username ? null : current))
    }
  }, [status, username])

  const earnedIds = useMemo(() => {
    if (outcome === null || outcome.username !== username) return null
    return outcome.outcome.status === 'loaded'
      ? new Set<string>(outcome.outcome.ids)
      : null
  }, [outcome, username])

  // 已拉取完成（无论成败）即不再视为加载中，失败态与未登录同样以 null 降级
  const settled = outcome !== null && outcome.username === username
  const enabled = status === 'authenticated' && username !== null
  const loading = enabled && (!settled || refreshingUsername === username)
  const error =
    enabled &&
    refreshingUsername !== username &&
    (refreshErrorUsername === username ||
      (outcome?.username === username && outcome.outcome.status === 'failed'))
  return {
    earnedIds,
    enabled,
    loading,
    error,
    lastUpdated:
      outcome?.username === username && outcome.outcome.status === 'loaded'
        ? (outcome.outcome.fetchedAt ?? null)
        : null,
    refresh,
  }
}
