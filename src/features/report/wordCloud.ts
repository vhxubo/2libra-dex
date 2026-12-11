/**
 * 正文词云的文本聚合：窗口内的「帖子正文 + 金币流水评论」→ 词频 → 词云尺寸。
 *
 * 数据来源刻意收敛到 Worker 已经抓到的两处文本：
 * - `posts[].content`：帖子列表接口自带的正文；
 * - `transactions[].commentText`：金币流水里的 `relate_comment`。
 * 不逐帖抓 `replies` 正文，也不读全站评论时间线——词云不制造额外请求。
 *
 * 前端按当前选中的 3 / 7 天窗口重新聚合，不重新回源。
 */
import type { ReportRange } from './derive'
import type { UserReport } from './types'

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function shanghaiDate(time: number): string {
  const shifted = new Date(time + SHANGHAI_OFFSET_MS)
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`
}

function inRange(iso: string | null | undefined, range: ReportRange): boolean {
  if (iso === null || iso === undefined) return false
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return false
  const date = shanghaiDate(time)
  return date >= range.start && date <= range.end
}

/** 高频虚词：留着只会把真正有信息量的词挤小。 */
const STOP_WORDS = new Set(
  `的 了 和 是 在 我 你 他 她 它 我们 你们 他们 这 那 这个 那个 这些 那些
   有 就 不 也 都 而 及 与 或 并 且 一个 一种 一样 一下 一点 一些 一切
   什么 怎么 这样 那样 这么 那么 可以 没有 因为 所以 但是 如果 然后 还是
   已经 就是 不是 只是 自己 大家 这里 那里 时候 现在 非常 真的 可能 应该
   需要 觉得 知道 一直 还有 出来 起来 看到 对于 关于 通过 根据 以及 并且
   不过 其实 多少 自己 这样 那种 全部 整个 之后 之前 之间 一直 一般 有些
   the and for with that this you are but not have has was were from they them
   your our its into out about will can just one all get got very there here`
    .split(/\s+/)
    .filter((word) => word !== ''),
)

/** 兜底分词：老浏览器没有 Intl.Segmenter 时用「英文词 + 中文二元组」。 */
function fallbackTokens(text: string): string[] {
  const tokens: string[] = []
  for (const match of text.matchAll(/[A-Za-z][A-Za-z'-]{1,}/g)) {
    const token = normalizeToken(match[0])
    if (token !== null) tokens.push(token)
  }
  for (const match of text.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = match[0]
    for (let index = 0; index + 1 < run.length; index += 1) {
      const token = normalizeToken(run.slice(index, index + 2))
      if (token !== null) tokens.push(token)
    }
  }
  return tokens
}

function normalizeToken(raw: string): string | null {
  const token = raw
    .toLocaleLowerCase('zh-CN')
    .replace(/^[\p{P}\p{S}]+/u, '')
    .replace(/[\p{P}\p{S}]+$/u, '')
    .trim()
  if (token.length < 2 || token.length > 16) return null
  if (/^\d+$/.test(token)) return null
  if (STOP_WORDS.has(token)) return null
  return token
}

/** 浏览器原生中文分词；标点与单字在这里就被丢掉。 */
const SEGMENTER =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : null

/** 一段正文 / 评论 → 可计数的词。 */
export function tokenize(text: string): string[] {
  const clean = text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/:[a-z0-9_+-]+:/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
  if (SEGMENTER === null) return fallbackTokens(clean)

  const tokens: string[] = []
  // 原生词典不收录的新词（如「词云」）会被切成单字，连续单字按二元组补回来。
  let singleRun = ''
  const flushSingles = (): void => {
    for (let index = 0; index + 1 < singleRun.length; index += 1) {
      const token = normalizeToken(singleRun.slice(index, index + 2))
      if (token !== null) tokens.push(token)
    }
    singleRun = ''
  }
  for (const part of SEGMENTER.segment(clean)) {
    if (part.isWordLike !== true) {
      flushSingles()
      continue
    }
    const segment = part.segment
    if (/^[\u4e00-\u9fff]$/.test(segment) && !STOP_WORDS.has(segment)) {
      singleRun += segment
      continue
    }
    flushSingles()
    const token = normalizeToken(segment)
    if (token !== null) tokens.push(token)
  }
  flushSingles()
  return tokens
}

export interface CloudWord {
  text: string
  /** @visx/wordcloud 的字号。 */
  size: number
  count: number
}

export interface WordCloudSummary {
  words: CloudWord[]
  /** 有文本且落在窗口内的帖子 / 流水评论条数。 */
  sources: { posts: number; transactions: number }
  /** 去重后的总词数（可能大于 words.length 的上限）。 */
  unique: number
}

export const CLOUD_WORD_LIMIT = 60
const MIN_FONT_SIZE = 14
const MAX_FONT_SIZE = 48

/**
 * 按窗口聚合词频。旧缓存没有 content / commentText 时按空文本处理，不抛错。
 */
export function buildWordCloud(
  report: UserReport,
  range: ReportRange,
  limit: number = CLOUD_WORD_LIMIT,
): WordCloudSummary {
  const counts = new Map<string, number>()
  const addText = (text: string): void => {
    for (const token of tokenize(text)) counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  const sources = { posts: 0, transactions: 0 }

  for (const post of report.posts) {
    if (!inRange(post.createdAt, range)) continue
    const content = typeof post.content === 'string' ? post.content : ''
    if (content.trim() === '') continue
    sources.posts += 1
    addText(content)
  }
  for (const transaction of report.transactions) {
    if (!inRange(transaction.at, range)) continue
    const text =
      typeof transaction.commentText === 'string' && transaction.commentText !== ''
        ? transaction.commentText
        : (transaction.comment ?? '')
    if (typeof text !== 'string' || text.trim() === '') continue
    sources.transactions += 1
    addText(text)
  }

  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, Math.max(0, limit))
  const max = ranked[0]?.[1] ?? 1
  const span = Math.max(1, max - 1)
  const words = ranked.map(([text, count]) => ({
    text,
    count,
    size: MIN_FONT_SIZE + Math.round((MAX_FONT_SIZE - MIN_FONT_SIZE) * Math.sqrt((count - 1) / span)),
  }))

  return { words, sources, unique: counts.size }
}
