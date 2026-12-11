import {
  fetchUserReport,
  reportCacheKey,
  ReportScopeError,
  ReportUnauthorizedError,
  ReportUnavailableError,
  shanghaiDate,
  type ReportProgressEvent,
  type UserReport,
} from './report'
import { openTokens, sealTokens } from './tokens'

const MAX_PENDING = 6
const JOB_TIMEOUT_MS = 25_000
const JOB_LEASE_MS = 35_000
const RESULT_TTL_MS = 48 * 60 * 60 * 1000
const RESULT_CHUNK_SIZE = 32_000
const POLL_INTERVAL_MS = 5_000
const MAX_POLLS = 40

// Minimal structural types for the SQLite Durable Object binding.
export interface ReportQueueBinding {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

interface QueueStorage {
  sql: {
    exec<T extends Record<string, string | number | null>>(
      query: string,
      ...bindings: (string | number | null)[]
    ): Iterable<T> & { toArray(): T[] }
  }
  transactionSync<T>(callback: () => T): T
  setAlarm(time: number): Promise<void>
}

interface Submission {
  username: string
  userId: string
  now: number
  force: boolean
  sealed: string
}

type JobStatus = 'queued' | 'running' | 'done' | 'error'
type Job = {
  id: string
  status: JobStatus
  input: string | null
  progress: string
  error: string | null
  degraded: number
  deadline: number
}

type QueueFailure = { status: number; message: string; requiredScope?: string }
export interface ReportQueueProgress {
  id: string
  status: 'queued' | 'running'
  position: number
  progress: ReportProgressEvent[]
}

type Snapshot =
  | ReportQueueProgress
  | { id: string; status: 'done'; report: UserReport; cache: 'hit' | 'miss' }
  | { status: 'error'; error: QueueFailure }

export class ReportQueueError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** One global FIFO for reports. An alarm owns each generation independently of viewers. */
export class ReportQueue {
  private readonly storage: QueueStorage

  constructor(state: { storage: QueueStorage }, private readonly env: { AUTH_SESSION_KEY?: string }) {
    this.storage = state.storage
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS report_jobs (
      id TEXT PRIMARY KEY, report_key TEXT NOT NULL, status TEXT NOT NULL,
      input TEXT, progress TEXT NOT NULL DEFAULT '[]', error TEXT,
      degraded INTEGER NOT NULL DEFAULT 0, deadline INTEGER NOT NULL DEFAULT 0,
      expires INTEGER NOT NULL
    )`)
    this.storage.sql.exec('CREATE INDEX IF NOT EXISTS report_jobs_key ON report_jobs (report_key)')
    this.storage.sql.exec('CREATE INDEX IF NOT EXISTS report_jobs_expiry ON report_jobs (expires)')
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS report_parts (
      id TEXT NOT NULL, part INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, part)
    )`)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const sql = this.storage.sql
    let job: Job | undefined
    let cache: 'hit' | 'miss' = 'miss'
    if (request.method === 'POST' && url.pathname === '/jobs') {
      const input = await request.json() as Submission
      const key = reportCacheKey(input.username, shanghaiDate(input.now))
      job = sql.exec<Job>(`SELECT * FROM report_jobs WHERE report_key = ?
        AND status IN ('queued', 'running') ORDER BY rowid DESC LIMIT 1`, key).toArray()[0]
      if (job === undefined) {
        const cached = sql.exec<Job>(`SELECT * FROM report_jobs WHERE report_key = ?
          AND status = 'done' AND expires > ? ORDER BY rowid DESC LIMIT 1`, key, Date.now()).toArray()[0]
        if (cached !== undefined && !(input.force && cached.degraded === 1)) {
          job = cached
          cache = 'hit'
        }
      }
      if (job === undefined) {
        const active = sql.exec<{ count: number }>(`SELECT count(*) AS count FROM report_jobs
          WHERE status IN ('queued', 'running')`).toArray()[0].count
        if (active >= MAX_PENDING) {
          return this.failure(503, '周报队列已满，请稍后重试')
        }
        const id = crypto.randomUUID()
        job = sql.exec<Job>(`INSERT INTO report_jobs (id, report_key, status, input, expires)
          VALUES (?, ?, 'queued', ?, ?) RETURNING *`, id, key, JSON.stringify(input),
          Date.now() + RESULT_TTL_MS).toArray()[0]
        if (active === 0) await this.storage.setAlarm(Date.now())
      }
    } else if (request.method === 'GET') {
      job = sql.exec<Job>('SELECT * FROM report_jobs WHERE id = ?', url.pathname.slice('/jobs/'.length)).toArray()[0]
    }
    if (job === undefined) return this.failure(404, '周报任务已过期，请重新打开报告')

    if (job.status === 'done') {
      const parts = sql.exec<{ body: string }>('SELECT body FROM report_parts WHERE id = ? ORDER BY part', job.id)
      const report = JSON.parse(Array.from(parts, ({ body }) => body).join('')) as UserReport
      return Response.json({ id: job.id, status: 'done', report, cache } satisfies Snapshot)
    }
    if (job.status === 'error') {
      return Response.json({ status: 'error', error: JSON.parse(job.error!) as QueueFailure } satisfies Snapshot)
    }
    const position = job.status === 'running' ? 0 : sql.exec<{ count: number }>(
      `SELECT count(*) AS count FROM report_jobs WHERE status IN ('queued', 'running')
       AND rowid < (SELECT rowid FROM report_jobs WHERE id = ?)`, job.id,
    ).toArray()[0].count + 1
    return Response.json({ id: job.id, status: job.status, position,
      progress: JSON.parse(job.progress) as ReportProgressEvent[] } satisfies Snapshot)
  }

  async alarm(): Promise<void> {
    const sql = this.storage.sql
    const now = Date.now()
    sql.exec(`DELETE FROM report_parts WHERE id IN (SELECT id FROM report_jobs WHERE expires <= ?)`, now)
    sql.exec('DELETE FROM report_jobs WHERE expires <= ?', now)
    const running = sql.exec<Job>("SELECT * FROM report_jobs WHERE status = 'running' LIMIT 1").toArray()[0]
    if (running !== undefined) {
      if (running.deadline > now) {
        await this.storage.setAlarm(running.deadline)
        return
      }
      this.finishFailure(running.id, { status: 504, message: '周报生成超时，请重试' })
    }
    const job = sql.exec<Job>("SELECT * FROM report_jobs WHERE status = 'queued' ORDER BY rowid LIMIT 1").toArray()[0]
    if (job === undefined) {
      const expiry = sql.exec<{ next: number | null }>('SELECT min(expires) AS next FROM report_jobs').toArray()[0].next
      if (expiry !== null) await this.storage.setAlarm(expiry)
      return
    }

    const deadline = Date.now() + JOB_LEASE_MS
    sql.exec("UPDATE report_jobs SET status = 'running', deadline = ? WHERE id = ?", deadline, job.id)
    // Recover the queue if the invocation is interrupted before it can advance.
    await this.storage.setAlarm(deadline)
    const signal = AbortSignal.timeout(JOB_TIMEOUT_MS)
    try {
      const { username, userId, now: requestedAt, sealed } = JSON.parse(job.input!) as Submission
      const tokens = this.env.AUTH_SESSION_KEY ? await openTokens(sealed, this.env.AUTH_SESSION_KEY) : null
      if (tokens === null) throw new ReportUnauthorizedError('周报授权已失效')
      const progress = new Map<string, ReportProgressEvent>()
      const report = await fetchUserReport(username, tokens.access_token, { id: userId, username }, {
        now: requestedAt, signal,
        onProgress: (event) => {
          progress.delete(event.stage)
          progress.set(event.stage, event)
          sql.exec("UPDATE report_jobs SET progress = ? WHERE id = ? AND status = 'running'",
            JSON.stringify([...progress.values()]), job.id)
        },
      })
      const body = JSON.stringify(report)
      this.storage.transactionSync(() => {
        const updated = sql.exec(`UPDATE report_jobs SET status = 'done', input = NULL, progress = '[]', degraded = ?
          WHERE id = ? AND status = 'running' RETURNING id`, Number(report.degraded), job.id).toArray()
        if (updated.length === 0) return
        for (let offset = 0, part = 0; offset < body.length; part += 1) {
          let end = Math.min(body.length, offset + RESULT_CHUNK_SIZE)
          // SQLite encodes each part as UTF-8, so keep surrogate pairs together.
          const last = body.charCodeAt(end - 1)
          if (last >= 0xd800 && last <= 0xdbff) end -= 1
          sql.exec('INSERT INTO report_parts (id, part, body) VALUES (?, ?, ?)', job.id, part, body.slice(offset, end))
          offset = end
        }
      })
    } catch (error) {
      const failure = signal.aborted ? { status: 504, message: '周报生成超时，请重试' }
        : error instanceof ReportUnauthorizedError ? { status: 401, message: error.message }
        : error instanceof ReportScopeError ? { status: 403, message: error.message, requiredScope: error.requiredScope }
        : error instanceof ReportUnavailableError ? { status: 502, message: error.message }
        : { status: 500, message: '周报生成失败，请稍后重试' }
      this.finishFailure(job.id, failure)
    } finally {
      await this.storage.setAlarm(Date.now())
    }
  }

  private finishFailure(id: string, error: QueueFailure): void {
    this.storage.sql.exec(`UPDATE report_jobs SET status = 'error', input = NULL, progress = '[]', error = ?
      WHERE id = ? AND status = 'running'`, JSON.stringify(error), id)
  }

  private failure(status: number, message: string): Response {
    return Response.json({ status: 'error', error: { status, message } } satisfies Snapshot)
  }
}

/** Each viewer has its own I/O context. Only the Durable Object shares job state. */
export function reportQueueClient(binding: ReportQueueBinding, secret: string, signal: AbortSignal) {
  const stub = binding.get(binding.idFromName('reports'))
  let polls = 0
  const call = async (path: string, body?: Submission): Promise<Snapshot> => {
    signal.throwIfAborted()
    const response = await stub.fetch(new Request(`https://report-queue.internal/jobs${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })).catch((error: unknown) => {
      signal.throwIfAborted()
      console.error('[report] 读取周报队列失败', error)
      throw new ReportQueueError('周报队列暂时不可用，请稍后重试', 503)
    })
    if (!response.ok) throw new ReportQueueError('周报队列暂时不可用，请稍后重试', 503)
    return response.json() as Promise<Snapshot>
  }
  const submit = async (input: Omit<Submission, 'sealed'>, accessToken: string) => {
    const sealed = await sealTokens({ access_token: accessToken, token_type: 'Bearer', expires_in: 0, scope: '' }, secret)
    return call('', { ...input, sealed })
  }
  const wait = async (
    result: Snapshot,
    onUpdate?: (snapshot: ReportQueueProgress) => void,
  ) => {
    while (result.status !== 'done' && result.status !== 'error') {
      onUpdate?.(result)
      if (polls >= MAX_POLLS) throw new ReportQueueError('周报仍在生成，请稍后重新打开报告', 504)
      polls += 1
      await new Promise<void>((resolve, reject) => {
        signal.throwIfAborted()
        const abort = () => { clearTimeout(timer); reject(signal.reason) }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', abort)
          resolve()
        }, POLL_INTERVAL_MS)
        signal.addEventListener('abort', abort, { once: true })
      })
      result = await call(`/${result.id}`)
    }
    if (result.status === 'error') {
      const { status, message, requiredScope } = result.error
      if (status === 401) throw new ReportUnauthorizedError(message)
      if (status === 403 && requiredScope !== undefined) throw new ReportScopeError(message, requiredScope)
      throw new ReportQueueError(message, status)
    }
    return result
  }
  return { submit, wait }
}
