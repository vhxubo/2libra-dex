import { describe, expect, it } from 'vitest'
import type { ReportComment, ReportPost, ReportTransaction, UserReport } from './types'
import { buildWordCloud, tokenize } from './wordCloud'

const RANGE = { start: '2026-12-04', end: '2026-12-10', days: 7 as const }

function post(shortId: string, createdAt: string, content: string): ReportPost {
  return {
    shortId,
    title: '帖子',
    nodeName: '职场',
    nodeSlug: 'work',
    createdAt,
    words: 0,
    content,
    commentCount: 0,
    floors: null,
    views: null,
    path: `/post/work/${shortId}`,
  }
}

function transaction(id: string, at: string, commentText: string | null): ReportTransaction {
  return {
    id,
    at,
    amount: -10,
    reason: 'send_reward',
    title: null,
    path: null,
    comment: commentText,
    commentText,
    discount: null,
    person: null,
  }
}

function report(overrides: Partial<UserReport> = {}): UserReport {
  return {
    username: 'jimmy',
    generatedAt: '2026-12-11T00:00:00.000Z',
    window: { start: '2026-12-04', end: '2026-12-10', days: 7 },
    profile: {} as UserReport['profile'],
    posts: [],
    comments: [] as ReportComment[],
    notifications: [],
    transactions: [],
    badges: [],
    followers: [],
    errors: [],
    coverage: {} as UserReport['coverage'],
    ...overrides,
  }
}

describe('tokenize', () => {
  it('切出中英文词，丢掉链接、表情、单字与虚词', () => {
    const tokens = tokenize('词云测试 hello world 的 了 https://x.co/abc :heart:')
    expect(tokens).toContain('hello')
    expect(tokens).toContain('world')
    expect(tokens.join('')).toContain('词云')
    expect(tokens).not.toContain('的')
    expect(tokens).not.toContain('了')
    expect(tokens.join('')).not.toContain('https')
    expect(tokens.join('')).not.toContain('heart')
  })

  it('空文本不产词', () => {
    expect(tokenize('')).toEqual([])
  })
})

describe('buildWordCloud', () => {
  it('只聚合窗口内的帖子正文与金币流水评论，按频次排序并映射字号', () => {
    const view = report({
      posts: [
        post('p1', '2026-12-09T10:00:00+08:00', '词云 词云 测试'),
        post('p2', '2026-12-08T10:00:00+08:00', '词云 评论'),
        post('old', '2026-11-01T10:00:00+08:00', '过期内容 过期内容'),
      ],
      transactions: [
        transaction('t1', '2026-12-07T10:00:00+08:00', '测试 测试 点赞'),
        transaction('t2', '2026-11-01T10:00:00+08:00', '旧评论 旧评论'),
      ],
    })

    const result = buildWordCloud(view, RANGE)
    const words = new Map(result.words.map((word) => [word.text, word]))

    expect(result.sources).toEqual({ posts: 2, transactions: 1 })
    expect(words.get('词云')?.count).toBe(3)
    expect(words.get('测试')?.count).toBe(3)
    expect(words.get('评论')?.count).toBe(1)
    expect(words.get('点赞')?.count).toBe(1)
    expect(words.has('过期内容')).toBe(false)
    expect(words.has('旧评论')).toBe(false)
    expect(result.unique).toBe(4)
    expect(result.words.map((word) => word.count)).toEqual([...result.words.map((word) => word.count)].sort((a, b) => b - a))
    expect(result.words[0]?.size).toBeGreaterThan(result.words[result.words.length - 1]?.size ?? 0)
  })

  it('旧缓存没有正文 / 流水评论字段时返回空词云，不报错', () => {
    const legacy = report({
      posts: [post('p1', '2026-12-09T10:00:00+08:00', '')],
      transactions: [transaction('t1', '2026-12-09T10:00:00+08:00', null)],
    })
    delete (legacy.posts[0] as Partial<ReportPost>).content
    delete (legacy.transactions[0] as Partial<ReportTransaction>).commentText

    const result = buildWordCloud(legacy, RANGE)
    expect(result.words).toEqual([])
    expect(result.sources).toEqual({ posts: 0, transactions: 0 })
  })

  it('limit 控制词云展示的最大词数', () => {
    const view = report({
      posts: [post('p1', '2026-12-09T10:00:00+08:00', '你好世界今天天气很好')],
    })
    expect(buildWordCloud(view, RANGE, 2).words).toHaveLength(2)
  })
})
