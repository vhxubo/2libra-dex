import { describe, expect, it } from 'vitest'
import { BADGES } from './data'
import type { BadgeProgress } from './progressRules'
import {
  EMPTY_FILTERS,
  filterBadges,
  matchesQuery,
  normalizeQuery,
  sortBadges,
  sortKeyFromSortingState,
  sortingStateFromKey,
} from './query'

const byId = (id: string) => {
  const badge = BADGES.find((badge) => badge.id === id)
  if (!badge) throw new Error(`缺少测试数据:${id}`)
  return badge
}

describe('normalizeQuery', () => {
  it('去除首尾空白并按空白拆分关键词', () => {
    expect(normalizeQuery('  篝火   T0 ')).toEqual(['篝火', 't0'])
  })

  it('纯空白返回空数组', () => {
    expect(normalizeQuery('   ')).toEqual([])
  })
})

describe('matchesQuery', () => {
  it('按名称命中', () => {
    expect(matchesQuery(byId('followers'), '篝火')).toBe(true)
  })

  it('按 ID 命中且忽略英文大小写', () => {
    expect(matchesQuery(byId('followers'), 'FOLLOWERS')).toBe(true)
    expect(matchesQuery(byId('year_streak'), 'Year_Streak')).toBe(true)
  })

  it('按获取条件文本命中', () => {
    expect(matchesQuery(byId('year_streak'), '补签')).toBe(true)
  })

  it('多个关键词须全部命中', () => {
    expect(matchesQuery(byId('followers'), '篝火 金币')).toBe(true)
    expect(matchesQuery(byId('followers'), '篝火 不存在的词')).toBe(false)
  })

  it('去除首尾空白后匹配', () => {
    expect(matchesQuery(byId('followers'), '  篝火  ')).toBe(true)
  })

  it('无匹配返回 false', () => {
    expect(matchesQuery(byId('followers'), '不存在徽章xyz')).toBe(false)
  })
})

describe('filterBadges', () => {
  it('无条件筛选返回全部 34 条', () => {
    expect(filterBadges(BADGES, EMPTY_FILTERS)).toHaveLength(34)
  })

  it('等级多选取交集', () => {
    expect(filterBadges(BADGES, { ...EMPTY_FILTERS, levels: ['T0'] })).toHaveLength(15)
    expect(filterBadges(BADGES, { ...EMPTY_FILTERS, levels: ['T0', 'T3'] })).toHaveLength(18)
  })

  it('多条件组合取交集', () => {
    const result = filterBadges(BADGES, {
      q: '签到',
      levels: ['T0'],
      earned: 'all',
      earnedIds: null,
    })
    expect(result.every((badge) => badge.level === 'T0')).toBe(true)
    expect(result.length).toBeGreaterThan(0)
  })

  it('获得状态筛选：owned 只保留已获得，missing 反之', () => {
    const earnedIds = new Set(['followers', 'year_streak'])
    const owned = filterBadges(BADGES, { ...EMPTY_FILTERS, earned: 'owned', earnedIds })
    expect(owned.map((badge) => badge.id)).toEqual(['followers', 'year_streak'])
    const missing = filterBadges(BADGES, { ...EMPTY_FILTERS, earned: 'missing', earnedIds })
    expect(missing).toHaveLength(32)
    expect(missing.every((badge) => !earnedIds.has(badge.id))).toBe(true)
  })

  it('获得状态筛选与其他条件取交集', () => {
    const owned = filterBadges(BADGES, {
      ...EMPTY_FILTERS,
      levels: ['T0'],
      earned: 'owned',
      earnedIds: new Set(['followers', 'year_streak']),
    })
    expect(owned.map((badge) => badge.id)).toEqual(['followers', 'year_streak'])
  })

  it('已获得数据不可用时获得状态筛选不生效，避免误清空列表', () => {
    expect(filterBadges(BADGES, { ...EMPTY_FILTERS, earned: 'owned', earnedIds: null })).toHaveLength(34)
    expect(filterBadges(BADGES, { ...EMPTY_FILTERS, earned: 'missing', earnedIds: null })).toHaveLength(34)
  })
})

describe('sortBadges', () => {
  it('名称升序，同名以 ID 稳定排序', () => {
    const result = sortBadges(BADGES, 'name-asc')
    expect(result[0].id).toBe('2libra_1')
    for (let i = 1; i < result.length; i += 1) {
      const prev = result[i - 1]
      const curr = result[i]
      if (prev.name === curr.name) {
        expect(prev.id <= curr.id).toBe(true)
      } else {
        expect(prev.name.localeCompare(curr.name, 'zh-Hans-CN')).toBeLessThanOrEqual(0)
      }
    }
  })

  it('名称降序，同名以 ID 稳定排序', () => {
    const result = sortBadges(BADGES, 'name-desc')
    expect(result[0].id).toBe('rich')
    for (let i = 1; i < result.length; i += 1) {
      const prev = result[i - 1]
      const curr = result[i]
      if (prev.name === curr.name) {
        expect(prev.id <= curr.id).toBe(true)
      } else {
        expect(curr.name.localeCompare(prev.name, 'zh-Hans-CN')).toBeLessThanOrEqual(0)
      }
    }
  })

  it('不修改原数组', () => {
    const original = [...BADGES.map((badge) => badge.id)]
    sortBadges(BADGES, 'name-asc')
    expect(BADGES.map((badge) => badge.id)).toEqual(original)
  })

  it('进展降序：可量化的按比例从高到低，同比例按名称升序', () => {
    const measured = (ratio: number): BadgeProgress => ({
      status: 'measured',
      matched: ratio >= 1,
      ratio,
      clauses: [],
    })
    const progress = new Map<string, BadgeProgress>([
      ['followers', measured(0.5)],
      ['rich', measured(1)],
      ['year_streak', measured(0.9)],
      ['capybara', { status: 'unmeasurable', matched: false, ratio: 0, clauses: [] }],
    ])

    const result = sortBadges(BADGES, 'progress-desc', progress)
    expect(result.slice(0, 3).map((badge) => badge.id)).toEqual(['rich', 'year_streak', 'followers'])
    // 没有进展数据的徽章统一排在可量化徽章之后
    expect(
      result.slice(3).some((badge) => progress.get(badge.id)?.status === 'measured'),
    ).toBe(false)
    // 无法量化的部分按名称升序排列，顺序稳定可预期
    const rest = result.slice(3)
    for (let i = 1; i < rest.length; i += 1) {
      expect(rest[i - 1].name.localeCompare(rest[i].name, 'zh-Hans-CN')).toBeLessThanOrEqual(0)
    }
  })

  it('进展不可用时退化为名称升序', () => {
    const progressOrder = sortBadges(BADGES, 'progress-desc').map((badge) => badge.id)
    const nameOrder = sortBadges(BADGES, 'name-asc').map((badge) => badge.id)
    expect(progressOrder).toEqual(nameOrder)
  })
})

describe('表格排序状态映射', () => {
  it('SortKey 与 TanStack SortingState 双向转换', () => {
    for (const key of ['progress-desc', 'name-asc', 'name-desc'] as const) {
      expect(sortKeyFromSortingState(sortingStateFromKey(key))).toBe(key)
    }
  })

  it('空排序状态映射回默认排序（我的进展从高到低）', () => {
    expect(sortKeyFromSortingState([])).toBe('progress-desc')
    expect(sortKeyFromSortingState([{ id: 'unknown', desc: true }])).toBe('progress-desc')
  })
})
