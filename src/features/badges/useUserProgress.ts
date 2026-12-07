import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/features/auth/AuthContext'
import { createUserCache } from '@/lib/userDataCache'

export interface ProgressMetric {
  key: string
  label: string
  /** 归一化后的数值；兼容旧版 Worker 下发的数字字符串。 */
  value: number
}

/** 逐徽章匹配用的常量视图；未下发的 key 由规则层按 0 处理。 */
export interface ProgressConstants {
  values: Readonly<Record<string, number>>
  labels: Readonly<Record<string, string>>
}

/** 缓存数据最多展示 24 小时，超时后不展示旧值。 */
const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000
/** 进入页面/切回标签页时的后台校验节流：30 秒内不重复回源。 */
const REVALIDATE_MIN_INTERVAL_MS = 30 * 1000
/** 页面停留期间的定时刷新间隔。 */
const AUTO_REFRESH_MS = 5 * 60 * 1000

interface RequestFailure {
  message: string
  status: number
}

class ProgressRequestError extends Error {
  constructor(readonly failure: RequestFailure) {
    super(failure.message)
  }
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function isMetric(value: unknown): value is ProgressMetric {
  if (typeof value !== 'object' || value === null) return false
  const metric = value as Record<string, unknown>
  return (
    typeof metric.key === 'string' &&
    typeof metric.label === 'string' &&
    toFiniteNumber(metric.value) !== null
  )
}

function normalizeMetric(metric: ProgressMetric): ProgressMetric {
  return {
    key: metric.key,
    label: metric.label,
    value: toFiniteNumber(metric.value) as number,
  }
}

const cache = createUserCache<ProgressMetric[]>({
  storagePrefix: '2libra:user-progress',
  maxAgeMs: MAX_CACHE_AGE_MS,
  // 持久化数据可能被其它标签页写坏，读取时重新校验并归一化
  validate: (value) =>
    Array.isArray(value) && value.every(isMetric) ? value.map(normalizeMetric) : null,
})

/** 测试专用：清空模块级缓存与在途请求。 */
export function resetUserProgressCache(): void {
  cache.clear()
}

async function loadProgress(username: string, mode: 'force' | 'background') {
  return cache.load(username, mode, REVALIDATE_MIN_INTERVAL_MS, async (force) => {
    const response = await fetch('/api/auth/user-progress', force ? { cache: 'no-store' } : undefined)
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { message?: unknown } | null
      const message =
        body !== null && typeof body.message === 'string' && body.message.trim() !== ''
          ? body.message
          : `HTTP ${response.status}`
      throw new ProgressRequestError({ message, status: response.status })
    }
    const data = (await response.json().catch(() => null)) as
      | { username?: unknown; metrics?: unknown }
      | null
    if (
      data === null ||
      data.username !== username ||
      !Array.isArray(data.metrics) ||
      !data.metrics.every(isMetric)
    ) {
      throw new ProgressRequestError({ message: '个人常量数据格式异常或用户不匹配', status: 0 })
    }
    return data.metrics.map(normalizeMetric)
  })
}

function failureOf(error: unknown): RequestFailure {
  if (error instanceof ProgressRequestError) return error.failure
  return { message: '无法连接进展接口', status: 0 }
}

interface ProgressOutcome {
  username: string
  metrics: ProgressMetric[] | null
  fetchedAt?: number
  failure?: RequestFailure
}

export interface UserProgressState {
  metrics: ProgressMetric[] | null
  /** 由归一化常量拼出的匹配输入；未拉取到时为 null。 */
  constants: ProgressConstants | null
  loading: boolean
  error: boolean
  /** 接口返回的失败原因，用于区分令牌过期与上游不可用。 */
  errorMessage: string | null
  /** 401：登录态已过期，需要重新授权。 */
  unauthorized: boolean
  /** 最近一次成功获取的时间戳；未拉取到时为 null。 */
  lastUpdated: number | null
  refresh: () => Promise<void>
}

/** 登录后拉取个人介绍接口下发的全部数值常量，供逐徽章匹配使用。 */
export function useUserProgress(): UserProgressState {
  const { status, user } = useAuth()
  const username = user?.username ?? null
  const [outcome, setOutcome] = useState<ProgressOutcome | null>(null)
  const [refreshingUsername, setRefreshingUsername] = useState<string | null>(null)
  const [refreshFailure, setRefreshFailure] = useState<
    ({ username: string } & RequestFailure) | null
  >(null)

  useEffect(() => {
    if (status !== 'authenticated' || username === null) return
    let cancelled = false
    // 先展示缓存（即使已过 TTL），再后台校验，避免每次进入页面都先空白
    const cached = cache.read(username)
    if (cached !== null) {
      queueMicrotask(() => {
        if (!cancelled) setOutcome({ username, metrics: cached.data, fetchedAt: cached.fetchedAt })
      })
    }
    void loadProgress(username, 'background')
      .then((record) => {
        if (cancelled) return
        setOutcome({ username, metrics: record.data, fetchedAt: record.fetchedAt })
        setRefreshFailure(null)
      })
      .catch((error: unknown) => {
        // 已有缓存时后台失败不打断浏览
        if (cancelled || cached !== null) return
        setOutcome({ username, metrics: null, failure: failureOf(error) })
      })
    return () => {
      cancelled = true
    }
  }, [status, username])

  // 停留期间定时刷新；标签页切回可见时也校验一次（30 秒内不重复回源）
  useEffect(() => {
    if (status !== 'authenticated' || username === null) return
    let cancelled = false
    const revalidate = () => {
      if (document.visibilityState !== 'visible') return
      void loadProgress(username, 'background')
        .then((record) => {
          if (!cancelled) {
            setOutcome({ username, metrics: record.data, fetchedAt: record.fetchedAt })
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
    setRefreshFailure(null)
    try {
      const record = await loadProgress(username, 'force')
      setOutcome({ username, metrics: record.data, fetchedAt: record.fetchedAt })
    } catch (error) {
      const failure = failureOf(error)
      setRefreshFailure({ username, ...failure })
      setOutcome((previous) =>
        previous?.username === username && previous.metrics !== null
          ? previous
          : { username, metrics: null, failure },
      )
    } finally {
      setRefreshingUsername((current) => (current === username ? null : current))
    }
  }, [status, username])

  const settled = outcome !== null && outcome.username === username
  const enabled = status === 'authenticated' && username !== null
  const metrics = useMemo(
    () => (outcome?.username === username ? outcome.metrics : null),
    [outcome, username],
  )
  const constants = useMemo<ProgressConstants | null>(() => {
    if (metrics === null) return null
    return {
      values: Object.fromEntries(metrics.map((metric) => [metric.key, metric.value])),
      labels: Object.fromEntries(metrics.map((metric) => [metric.key, metric.label])),
    }
  }, [metrics])

  const activeFailure: RequestFailure | null =
    refreshFailure?.username === username
      ? { message: refreshFailure.message, status: refreshFailure.status }
      : outcome?.username === username && outcome.metrics === null
        ? (outcome.failure ?? { message: '个人常量获取失败', status: 0 })
        : null

  return {
    metrics,
    constants,
    loading: enabled && (!settled || refreshingUsername === username),
    error: enabled && refreshingUsername !== username && activeFailure !== null,
    errorMessage: activeFailure?.message ?? null,
    unauthorized: activeFailure?.status === 401,
    lastUpdated:
      outcome?.username === username ? (outcome.fetchedAt ?? null) : null,
    refresh,
  }
}
