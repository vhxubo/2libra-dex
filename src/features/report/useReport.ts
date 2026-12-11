/**
 * 周报数据：一次请求拿回 7 天窗口的全部原始事件，按「账号 + 自然日」缓存。
 *
 * 周报是 T+1 口径（窗口结束于昨天），服务端一天只生成一次，
 * 所以本地也只留当天这一份：跨零点自动失效，不长期占着 localStorage；
 * 手动刷新绕过本地缓存（服务端仍返回当天那一份）。
 * 只有降级报告可以「重新生成」：绕过本地缓存，服务端确认报告降级后重新入队。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/features/auth/AuthContext'
import { createUserCache } from '@/lib/userDataCache'
import type { UserReport } from './types'

export interface ReportFailure {
  message: string
  status: number
  code: string | null
  requiredScope: string | null
}

/** 与 Worker 的 ReportProgressEvent 一一对应。 */
export type ReportStage =
  | 'profile'
  | 'badges'
  | 'notifications'
  | 'coins'
  | 'posts'
  | 'comments'
  | 'followers'

export const REPORT_STAGES: ReportStage[] = [
  'profile',
  'badges',
  'notifications',
  'coins',
  'posts',
  'comments',
  'followers',
]

export interface ReportProgress {
  stage: ReportStage
  status: 'start' | 'progress' | 'done' | 'error'
  label: string
  page?: number
  scanned?: number
  total?: number
  completed?: number
  message?: string
}

/** latest 用于展示当前动作，stages 用于统计「已完成 n / 7」。 */
export interface ReportProgressState {
  latest: ReportProgress | null
  queuePosition: number | null
  stages: Partial<Record<ReportStage, ReportProgress>>
}

const EMPTY_PROGRESS: ReportProgressState = { latest: null, queuePosition: null, stages: {} }

/** 本地只镜像「今天」这一份，最多留一天。 */
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function localDayOf(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

/** localStorage 可能被旧版本写坏：结构不对就丢弃，重新回源。 */
function normalizeReport(value: unknown): UserReport | null {
  if (!isRecord(value)) return null
  const window = value.window
  const valid =
    typeof value.username === 'string' &&
    isRecord(window) &&
    typeof window.start === 'string' &&
    typeof window.end === 'string' &&
    isRecord(value.profile) &&
    Array.isArray(value.posts) &&
    Array.isArray(value.comments) &&
    Array.isArray(value.notifications) &&
    Array.isArray(value.transactions) &&
    Array.isArray(value.badges) &&
    Array.isArray(value.followers) &&
    Array.isArray(value.errors) &&
    isRecord(value.coverage)
  return valid ? (value as unknown as UserReport) : null
}

const cache = createUserCache<UserReport>({
  // v4 包含 degraded 标记。
  storagePrefix: '2libra:report:v4',
  maxAgeMs: CACHE_MAX_AGE_MS,
  isFresh: (record, now) => localDayOf(record.fetchedAt) === localDayOf(now),
  validate: normalizeReport,
})

/** 测试专用：清空模块级缓存。 */
export function resetReportCache(): void {
  cache.clear()
}

function failureError(
  message: string,
  status: number,
  code: string | null,
  requiredScope: string | null,
): Error {
  return Object.assign(new Error(message), {
    failure: { message, status, code, requiredScope } satisfies ReportFailure,
  })
}

async function jsonFailure(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as
    | (Record<string, unknown> & {
        message?: unknown
        code?: unknown
        required_scope?: unknown
      })
    | null
  const message =
    typeof body?.message === 'string' && body.message.trim() !== ''
      ? body.message
      : `周报生成失败（HTTP ${response.status}）`
  return failureError(
    message,
    response.status,
    typeof body?.code === 'string' ? body.code : null,
    typeof body?.required_scope === 'string' ? body.required_scope : null,
  )
}

/**
 * 走 SSE 端点读流式响应：progress 事件实时更新进度，done 事件带回完整报告。
 * 旧版 Worker 或测试替身直接回 JSON 时当作一份完整报告处理，保证灰度期间可用。
 * force 只用于「异常报告重新生成」，由服务端确认当天结果是否允许重算。
 */
async function fetchReport(
  force: boolean,
  onProgress: (event: ReportProgress) => void,
  onQueue: (position: number) => void,
  signal: AbortSignal,
): Promise<UserReport> {
  const response = await fetch(`/api/auth/report/stream${force ? '?force=1' : ''}`, {
    cache: force ? 'no-store' : 'default',
    signal,
  })
  const isSse = response.headers.get('content-type')?.includes('text/event-stream') === true
  if (!isSse) {
    if (!response.ok) throw await jsonFailure(response)
    const report = normalizeReport(await response.json().catch(() => null))
    if (report === null) throw failureError('周报数据格式异常', 0, null, null)
    return report
  }
  if (!response.ok) throw await jsonFailure(response)

  const stream = response.body
  if (stream === null) throw failureError('周报数据格式异常', 0, null, null)

  return new Promise<UserReport>((resolve, reject) => {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let settled = false
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      void reader.cancel().catch(() => {})
      reject(error instanceof Error ? error : failureError('周报生成中断，请重试', 0, null, null))
    }
    const handleEvent = (name: string, data: string): void => {
      if (settled) return
      if (name === 'queue') {
        try {
          const event = JSON.parse(data) as { position?: number }
          if (typeof event?.position === 'number') onQueue(event.position)
        } catch {
          // 单条队列状态坏掉不影响后续事件
        }
        return
      }
      if (name === 'progress') {
        try {
          const event = JSON.parse(data) as ReportProgress
          if (typeof event?.stage === 'string') onProgress(event)
        } catch {
          // 单条进度坏掉不影响后续事件
        }
        return
      }
      let payload: unknown
      try {
        payload = JSON.parse(data)
      } catch {
        fail(failureError('周报数据格式异常', 0, null, null))
        return
      }
      if (name === 'done') {
        const result = payload as { report?: unknown; sessionRefreshed?: boolean }
        const report = normalizeReport(result?.report)
        if (report === null) {
          fail(failureError('周报数据格式异常', 0, null, null))
          return
        }
        if (result?.sessionRefreshed === true) {
          // HttpOnly cookie 只能由响应头写入，借 session 接口把轮换后的令牌落盘
          void fetch('/api/auth/session', { cache: 'no-store' }).catch(() => {})
        }
        settled = true
        resolve(report)
        return
      }
      if (name === 'error') {
        const detail = payload as {
          message?: unknown
          status?: unknown
          code?: unknown
          required_scope?: unknown
        }
        const message =
          typeof detail?.message === 'string' && detail.message.trim() !== ''
            ? detail.message
            : '周报生成失败，请稍后重试'
        fail(
          failureError(
            message,
            typeof detail?.status === 'number' ? detail.status : 0,
            typeof detail?.code === 'string' ? detail.code : null,
            typeof detail?.required_scope === 'string' ? detail.required_scope : null,
          ),
        )
      }
    }

    const pump = async (): Promise<void> => {
      try {
        while (!settled) {
          const { value, done } = await reader.read()
          if (done) break
          // 兼容 \r\n 换行与跨 chunk 切断的事件
          buffer = `${buffer}${decoder.decode(value, { stream: true })}`.replace(/\r\n/g, '\n')
          let index = buffer.indexOf('\n\n')
          while (!settled && index !== -1) {
            const frame = buffer.slice(0, index)
            buffer = buffer.slice(index + 2)
            let eventName = 'message'
            const dataLines: string[] = []
            for (const line of frame.split('\n')) {
              if (line === '' || line.startsWith(':')) continue
              const colon = line.indexOf(':')
              const field = colon === -1 ? line : line.slice(0, colon)
              let text = colon === -1 ? '' : line.slice(colon + 1)
              if (text.startsWith(' ')) text = text.slice(1)
              if (field === 'event') eventName = text
              else if (field === 'data') dataLines.push(text)
            }
            if (dataLines.length > 0) handleEvent(eventName, dataLines.join('\n'))
            index = buffer.indexOf('\n\n')
          }
        }
        if (!settled) fail(failureError('周报生成中断，请重试', 0, null, null))
      } catch (error) {
        fail(error)
      }
    }
    void pump()
  })
}

export interface ReportState {
  data: UserReport | null
  loading: boolean
  error: ReportFailure | null
  /** 最近一次成功获取的时间戳。 */
  fetchedAt: number | null
  /** 生成中的实时进度；未在生成时为 null。 */
  progress: ReportProgressState
  refresh: () => void
  /** 只给降级报告用：绕过服务端当天缓存重新生成并覆盖。 */
  regenerate: () => void
}

function failureOf(error: unknown): ReportFailure {
  const failure = (error as { failure?: ReportFailure }).failure
  if (failure !== undefined) return failure
  return {
    message: error instanceof Error ? error.message : '无法连接周报接口',
    status: 0,
    code: null,
    requiredScope: null,
  }
}

export function useReport(enabled: boolean): ReportState {
  const { status, user } = useAuth()
  const username = user?.username ?? null
  const [data, setData] = useState<UserReport | null>(null)
  const [error, setError] = useState<ReportFailure | null>(null)
  const [loading, setLoading] = useState(false)
  const [fetchedAt, setFetchedAt] = useState<number | null>(null)
  const [progress, setProgress] = useState<ReportProgressState>(EMPTY_PROGRESS)
  const abortRef = useRef<AbortController | null>(null)

  // 组件卸载时关闭本次查看的 SSE，已入队的共享任务仍可继续
  useEffect(() => () => abortRef.current?.abort(), [])

  const load = useCallback(
    async (bypassLocal: boolean, bypassServer = false) => {
      if (username === null) return
      const key = username.toLowerCase()
      const cached = cache.read(key)
      if (cached !== null && !bypassLocal) {
        setData(cached.data)
        setFetchedAt(cached.fetchedAt)
      }
      setLoading(true)
      setProgress(EMPTY_PROGRESS)
      const controller = new AbortController()
      abortRef.current = controller
      try {
        const record = await cache.load(key, bypassLocal ? 'force' : 'background', 0, () =>
          fetchReport(
            bypassServer,
            (event) =>
              setProgress((prev) => ({
                ...prev,
                latest: event,
                stages: { ...prev.stages, [event.stage]: event },
              })),
            (position) => setProgress((prev) => ({ ...prev, queuePosition: position })),
            controller.signal,
          ),
        )
        setData(record.data)
        setFetchedAt(record.fetchedAt)
        setError(null)
      } catch (caught) {
        // 有旧数据时后台失败静默保留，不打断浏览
        if (cached === null || bypassServer) setError(failureOf(caught))
      } finally {
        if (abortRef.current === controller) abortRef.current = null
        setLoading(false)
        setProgress(EMPTY_PROGRESS)
      }
    },
    [username],
  )

  useEffect(() => {
    if (!enabled || status !== 'authenticated' || username === null) return
    // 放进微任务：load 里会同步 setState，直接在 effect 体里调用会触发级联渲染
    queueMicrotask(() => {
      void load(false)
    })
  }, [enabled, status, username, load])

  const refresh = useCallback(() => {
    void load(true)
  }, [load])

  const regenerate = useCallback(() => {
    void load(true, true)
  }, [load])

  return {
    data: enabled && status === 'authenticated' ? data : null,
    loading: enabled && status === 'authenticated' && loading,
    error: enabled && status === 'authenticated' ? error : null,
    fetchedAt,
    progress: enabled && status === 'authenticated' ? progress : EMPTY_PROGRESS,
    refresh,
    regenerate,
  }
}
