import { describe, expect, it } from 'vitest'
import type { ActivityStats, ActivityTarget } from '@/features/economy/useActivityStats'
import {
  RANK_LIMIT,
  ledgerCutoff,
  localDate,
  metricValue,
  rankPeople,
  rankTargets,
  summarizeDirection,
} from './directionSummary'

function target(overrides: Partial<ActivityTarget> = {}): ActivityTarget {
  return {
    path: '/post/dev/abc',
    title: '一篇帖子',
    excerpt: null,
    kind: 'post',
    count: 1,
    coins: 10,
    ...overrides,
  }
}

function stats(overrides: Partial<ActivityStats> = {}): ActivityStats {
  return {
    totalCount: 12,
    scannedCount: 12,
    scannedAll: 12,
    scannedCoins: 820,
    complete: true,
    truncated: false,
    interrupted: false,
    firstAt: '2025-03-01T12:00:00',
    lastAt: '2026-12-01T12:00:00',
    byKind: [],
    byEmoji: [],
    topRecipients: [],
    topTargets: [],
    ...overrides,
  }
}

describe('summarizeDirection', () => {
  it('汇总金币、笔数、均值与时间跨度', () => {
    expect(summarizeDirection(stats())).toMatchObject({
      coins: 820,
      count: 12,
      scannedCount: 12,
      average: '68.3',
      range: '2025-03 至 2026-12',
      latestDate: '2026-12-01',
      complete: true,
      coverage: 100,
    })
  })

  it('上游没给总笔数时退回已扫描笔数', () => {
    const summary = summarizeDirection(stats({ totalCount: 0, scannedCount: 4, scannedCoins: 40 }))
    expect(summary.count).toBe(4)
    expect(summary.average).toBe('10')
    expect(summary.coverage).toBe(100)
  })

  it('没有记录时跨度与最近日期为 null', () => {
    const summary = summarizeDirection(
      stats({
        totalCount: 0,
        scannedCount: 0,
        scannedCoins: 0,
        firstAt: null,
        lastAt: null,
      }),
    )
    expect(summary.count).toBe(0)
    expect(summary.coins).toBe(0)
    expect(summary.range).toBeNull()
    expect(summary.latestDate).toBeNull()
  })

  it('未扫完时按笔数给出覆盖率', () => {
    const summary = summarizeDirection(
      stats({ complete: false, totalCount: 5000, scannedCount: 2000, scannedCoins: 2000 }),
    )
    expect(summary.complete).toBe(false)
    expect(summary.coverage).toBe(40)
  })
})

describe('ledgerCutoff', () => {
  it('返回本地日期的前一天', () => {
    expect(ledgerCutoff(new Date(2026, 11, 7, 15, 0, 0))).toBe('2026-12-06')
  })

  it('跨月与跨年都回退一天', () => {
    expect(ledgerCutoff(new Date(2026, 0, 1, 0, 30, 0))).toBe('2025-12-31')
    expect(ledgerCutoff(new Date(2026, 2, 1, 23, 0, 0))).toBe('2026-02-28')
  })
})

describe('localDate', () => {
  it('按本地日期格式化，非法值返回 null', () => {
    expect(localDate('2026-12-01T12:00:00')).toBe('2026-12-01')
    expect(localDate(null)).toBeNull()
    expect(localDate('not-a-date')).toBeNull()
  })
})

describe('metricValue', () => {
  it('打赏看金币，表情看次数', () => {
    const value = { count: 30, coins: 6 }
    expect(metricValue(value, 'coins')).toBe(6)
    expect(metricValue(value, 'count')).toBe(30)
  })
})

describe('rankTargets', () => {
  it('打赏按金币从多到少，同额按笔数从多到少', () => {
    const ranking = rankTargets(
      stats({
        topTargets: [
          target({ path: '/post/a', coins: 100, count: 1 }),
          target({ path: '/post/b', coins: 300, count: 2 }),
          target({ path: '/post/c', coins: 100, count: 5 }),
        ],
      }),
    )
    expect(ranking.map((item) => item.path)).toEqual(['/post/b', '/post/c', '/post/a'])
  })

  it('表情按次数从多到少，同次数按金币从多到少', () => {
    const ranking = rankTargets(
      stats({
        topTargets: [
          target({ path: '/post/a', count: 3, coins: 3 }),
          target({ path: '/post/b', count: 9, coins: 9 }),
          target({ path: '/post/c', count: 3, coins: 6 }),
        ],
      }),
      RANK_LIMIT,
      'count',
    )
    expect(ranking.map((item) => item.path)).toEqual(['/post/b', '/post/c', '/post/a'])
  })

  it('默认最多展示 RANK_LIMIT 条', () => {
    const many = Array.from({ length: RANK_LIMIT + 5 }, (_, index) =>
      target({ path: `/post/${index}`, coins: index }),
    )
    expect(rankTargets(stats({ topTargets: many }))).toHaveLength(RANK_LIMIT)
    expect(rankTargets(stats({ topTargets: many }), 3)).toHaveLength(3)
  })
})

describe('rankPeople', () => {
  it('收到的打赏按打赏人金币从多到少排序', () => {
    const people = rankPeople(
      stats({
        topRecipients: [
          { id: 'u2', username: 'alice', avatarUrl: null, count: 1, coins: 100 },
          { id: 'u3', username: 'bob', avatarUrl: null, count: 4, coins: 400 },
          { id: 'u4', username: 'carol', avatarUrl: null, count: 2, coins: 100 },
        ],
      }),
    )
    expect(people.map((person) => person.username)).toEqual(['bob', 'carol', 'alice'])
  })

  it('收到的表情按给表情的次数从多到少排序', () => {
    const people = rankPeople(
      stats({
        topRecipients: [
          { id: 'u2', username: 'alice', avatarUrl: null, count: 2, coins: 2 },
          { id: 'u3', username: 'bob', avatarUrl: null, count: 18, coins: 18 },
          { id: 'u4', username: 'carol', avatarUrl: null, count: 2, coins: 9 },
        ],
      }),
      RANK_LIMIT,
      'count',
    )
    expect(people.map((person) => person.username)).toEqual(['bob', 'carol', 'alice'])
  })

  it('支出侧没有对手方，排名为空', () => {
    expect(rankPeople(stats({ topRecipients: [] }))).toEqual([])
  })
})
