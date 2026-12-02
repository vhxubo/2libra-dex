import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/features/auth/AuthContext'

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

/** 个人常量变化低频，与徽章获得状态共用 5 分钟缓存口径。 */
const CACHE_TTL_MS = 5 * 60 * 1000

interface CacheEntry {
  metrics: ProgressMetric[]
  fetchedAt: number
}

interface RequestFailure {
  message: string
  status: number
}

class ProgressRequestError extends Error {
  constructor(readonly failure: RequestFailure) {
    super(failure.message)
  }
}

const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<ProgressMetric[]>>()

/** 测试专用：清空模块级缓存与在途请求。 */
export function resetUserProgressCache(): void {
  cache.clear()
  inflight.clear()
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

async function loadProgress(username: string, force = false): Promise<ProgressMetric[]> {
  const cached = cache.get(username)
  if (!force && cached !== undefined && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.metrics
  }
  const pending = inflight.get(username)
  if (pending !== undefined) return pending
  const request = (async () => {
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
    const metrics = data.metrics.map((metric) => ({
      key: metric.key,
      label: metric.label,
      value: toFiniteNumber(metric.value) as number,
    }))
    cache.set(username, { metrics, fetchedAt: Date.now() })
    return metrics
  })()
  inflight.set(username, request)
  try {
    return await request
  } finally {
    inflight.delete(username)
  }
}

function failureOf(error: unknown): RequestFailure {
  if (error instanceof ProgressRequestError) return error.failure
  return { message: '无法连接进展接口', status: 0 }
}

interface ProgressOutcome {
  username: string
  metrics: ProgressMetric[] | null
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
    loadProgress(username)
      .then((metrics) => {
        if (!cancelled) {
          setOutcome({ username, metrics })
          setRefreshFailure(null)
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setOutcome({ username, metrics: null, failure: failureOf(error) })
      })
    return () => {
      cancelled = true
    }
  }, [status, username])

  const refresh = useCallback(async () => {
    if (status !== 'authenticated' || username === null) return
    setRefreshingUsername(username)
    setRefreshFailure(null)
    try {
      const metrics = await loadProgress(username, true)
      setOutcome({ username, metrics })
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
    refresh,
  }
}
