import { describe, expect, it } from 'vitest'
import { PANDORA_EVENTS } from './data'
import type { PandoraEvent } from './types'
import {
  dedupeEvents,
  filterEvents,
  groupEvents,
  matchesQuery,
  nextSortKey,
  normalizeQuery,
  RARITY_ORDER,
  sortGroups,
} from './query'

describe('dedupeEvents', () => {
  const base: PandoraEvent = {
    id: 'newest',
    rarity: 'gold',
    tierCode: 'gold',
    eventCode: 'comment_min_length',
    eventName: '多说多写',
    eventTitle: '评论回复只能输入 10 个字以上。',
    rolledValue: 10,
    createdAt: '2026-10-12T00:31:00.008Z',
  }

  it('内容完全一致的重复事件只保留最新一条', () => {
    const result = dedupeEvents([
      base,
      { ...base, id: 'older', createdAt: '2026-10-10T00:33:00.012Z' },
      { ...base, id: 'oldest', createdAt: '2026-10-08T00:25:00.057Z' },
    ])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('newest')
  })

  it('代码/名称/文本任一不同即视为不同事件', () => {
    const result = dedupeEvents([
      base,
      { ...base, id: 'other-code', eventCode: 'comment_min_length_v2' },
      { ...base, id: 'other-name', eventName: '多说多写 v2' },
      { ...base, id: 'other-title', eventTitle: '评论回复只能输入 20 个字以上。' },
    ])
    expect(result).toHaveLength(4)
  })

  it('数值不同但文本相同视为同一事件，保留最新一条', () => {
    const result = dedupeEvents([
      base,
      { ...base, id: 'older-null-value', rolledValue: null, createdAt: '2026-10-10T00:33:00.012Z' },
      { ...base, id: 'older-other-value', rolledValue: 20, createdAt: '2026-10-08T00:25:00.057Z' },
    ])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('newest')
  })

  it('效果相同仅稀有度/tier 不同时保留最新的那条', () => {
    const older = { ...base, id: 'older-gold', rarity: 'gold' as const, tierCode: 'gold' }
    const result = dedupeEvents([
      base,
      { ...older, createdAt: '2026-10-12T00:31:00.008Z' },
    ])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('newest')
    expect(result[0].rarity).toBe('gold')
  })

  it('不修改原数组', () => {
    const events = [base, { ...base, id: 'older' }]
    dedupeEvents(events)
    expect(events).toHaveLength(2)
    expect(events[1].id).toBe('older')
  })
})

describe('normalizeQuery', () => {
  it('去除首尾空白并按空白拆分关键词', () => {
    expect(normalizeQuery('  金币雨   purple ')).toEqual(['金币雨', 'purple'])
  })

  it('纯空白返回空数组', () => {
    expect(normalizeQuery('   ')).toEqual([])
  })
})

describe('matchesQuery', () => {
  const byName = (name: string) => {
    const event = PANDORA_EVENTS.find((item) => item.eventName === name)
    if (!event) throw new Error(`缺少测试数据:${name}`)
    return event
  }

  it('按事件名称与效果文本命中', () => {
    const smallRain = PANDORA_EVENTS.find(
      (event) => event.eventName === '金币雨' && event.eventTitle.includes('小小金币雨'),
    )
    if (!smallRain) throw new Error('缺少测试数据:小小金币雨')
    expect(matchesQuery(smallRain, '小小金币雨')).toBe(true)
  })

  it('按 event_code 与 tier_code 命中且忽略英文大小写', () => {
    expect(matchesQuery(byName('多说多写'), 'COMMENT_MIN_LENGTH')).toBe(true)
    expect(matchesQuery(byName('缩小灯'), 'Avatar_Shrink_Purple')).toBe(true)
  })

  it('按稀有度代码或中文标签命中', () => {
    expect(matchesQuery(byName('动起来！'), 'purple')).toBe(true)
    expect(matchesQuery(byName('动起来！'), '紫色')).toBe(true)
  })

  it('多个关键词须全部命中', () => {
    const purpleCoin = PANDORA_EVENTS.find(
      (event) => event.eventName === '金币雨' && event.rarity === 'purple',
    )
    if (!purpleCoin) throw new Error('缺少测试数据:紫色金币雨')
    expect(matchesQuery(purpleCoin, '金币雨 紫色')).toBe(true)
    expect(matchesQuery(purpleCoin, '金币雨 bronze')).toBe(false)
  })

  it('无匹配返回 false', () => {
    expect(matchesQuery(byName('金币雨'), '绝不存在的词xyz')).toBe(false)
  })
})

describe('filterEvents', () => {
  it('空白搜索词返回去重后的全部事件', () => {
    expect(filterEvents(PANDORA_EVENTS, '')).toHaveLength(PANDORA_EVENTS.length)
    expect(filterEvents(PANDORA_EVENTS, '   ')).toHaveLength(PANDORA_EVENTS.length)
  })

  it('按名称过滤「金币雨」', () => {
    const result = filterEvents(PANDORA_EVENTS, '金币雨')
    const expected = PANDORA_EVENTS.filter((event) => event.eventName === '金币雨')
    expect(result.length).toBeGreaterThan(0)
    expect(result).toHaveLength(expected.length)
    expect(result.every((event) => event.eventName === '金币雨')).toBe(true)
  })

  it('不修改原数组', () => {
    const original = PANDORA_EVENTS.map((event) => event.id)
    filterEvents(PANDORA_EVENTS, '金币雨')
    expect(PANDORA_EVENTS.map((event) => event.id)).toEqual(original)
  })
})

describe('groupEvents', () => {
  it('事件按名称合并，计数与组数一致', () => {
    const groups = groupEvents(PANDORA_EVENTS)
    expect(groups).toHaveLength(new Set(PANDORA_EVENTS.map((event) => event.eventName)).size)
    expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(PANDORA_EVENTS.length)
  })

  it('「金币雨」组：最高稀有度紫色、tier_code 去重排序', () => {
    const group = groupEvents(PANDORA_EVENTS).find((item) => item.eventName === '金币雨')
    if (!group) throw new Error('缺少测试数据:金币雨')
    expect(group.count).toBeGreaterThan(1)
    expect(group.maxRarity).toBe('purple')
    expect(group.tierCodes).toEqual([...group.tierCodes].sort())
    expect(new Set(group.tierCodes).size).toBe(group.tierCodes.length)
  })

  it('组内事件按稀有度降序、同稀有度按数值降序排列', () => {
    const group = groupEvents(PANDORA_EVENTS).find((item) => item.eventName === '金币雨')
    if (!group) throw new Error('缺少测试数据:金币雨')
    // 首条应为数值最大的紫色金币雨
    expect(group.events[0].rarity).toBe('purple')
    expect(group.events[0].rolledValue).toBe(
      Math.max(...group.events.map((event) => event.rolledValue ?? Number.NEGATIVE_INFINITY)),
    )
    for (let i = 1; i < group.events.length; i += 1) {
      const prev = group.events[i - 1]
      const curr = group.events[i]
      const rarityDiff = RARITY_ORDER[prev.rarity] - RARITY_ORDER[curr.rarity]
      expect(rarityDiff).toBeGreaterThanOrEqual(0)
      if (rarityDiff === 0) {
        expect((prev.rolledValue ?? Number.NEGATIVE_INFINITY)).toBeGreaterThanOrEqual(
          curr.rolledValue ?? Number.NEGATIVE_INFINITY,
        )
      }
    }
  })

  it('组内无数值事件排在最后，newestAt 仍取组内最新时间', () => {
    const group = groupEvents(PANDORA_EVENTS).find((item) => item.eventName === '金币池！')
    if (!group) throw new Error('缺少测试数据:金币池！')
    const nullIndexes = group.events.flatMap((event, index) =>
      event.rolledValue == null ? [index] : [],
    )
    if (nullIndexes.length > 0) {
      expect(Math.min(...nullIndexes)).toBe(group.events.length - nullIndexes.length)
    }
    const newest = group.events.reduce(
      (latest, event) => (event.createdAt > latest ? event.createdAt : latest),
      group.events[0].createdAt,
    )
    expect(group.newestAt).toBe(newest)
  })

  it('过滤后分组反映过滤结果', () => {
    const groups = groupEvents(filterEvents(PANDORA_EVENTS, '金币雨'))
    expect(groups).toHaveLength(1)
    expect(groups[0].count).toBe(PANDORA_EVENTS.filter((event) => event.eventName === '金币雨').length)
  })

  it('不修改原数组', () => {
    const original = PANDORA_EVENTS.map((event) => event.id)
    groupEvents(PANDORA_EVENTS)
    expect(PANDORA_EVENTS.map((event) => event.id)).toEqual(original)
  })
})

describe('sortGroups', () => {
  it('默认稀有度降序：首组为紫色，末组为青铜，组内单调', () => {
    const result = sortGroups(groupEvents(PANDORA_EVENTS), 'rarity-desc')
    expect(result[0].maxRarity).toBe('purple')
    expect(result[result.length - 1].maxRarity).toBe('bronze')
    for (let i = 1; i < result.length; i += 1) {
      expect(
        RARITY_ORDER[result[i - 1].maxRarity] >= RARITY_ORDER[result[i].maxRarity],
      ).toBe(true)
    }
  })

  it('稀有度升序：青铜组在前', () => {
    const result = sortGroups(groupEvents(PANDORA_EVENTS), 'rarity-asc')
    expect(result[0].maxRarity).toBe('bronze')
  })

  it('同最高稀有度内按组内最新事件从新到旧回退', () => {
    const result = sortGroups(groupEvents(PANDORA_EVENTS), 'rarity-desc')
    for (let i = 1; i < result.length; i += 1) {
      if (result[i - 1].maxRarity === result[i].maxRarity) {
        expect(result[i - 1].newestAt >= result[i].newestAt).toBe(true)
      }
    }
  })

  it('tier_code 升序按组内最小 tier_code 单调', () => {
    const result = sortGroups(groupEvents(PANDORA_EVENTS), 'tier-asc')
    const smallest = result.reduce(
      (min, group) => (group.tierCodes[0] < min ? group.tierCodes[0] : min),
      result[0].tierCodes[0],
    )
    expect(result[0].tierCodes[0]).toBe(smallest)
    for (let i = 1; i < result.length; i += 1) {
      expect(result[i - 1].tierCodes[0] <= result[i].tierCodes[0]).toBe(true)
    }
  })

  it('不修改原数组', () => {
    const groups = groupEvents(PANDORA_EVENTS)
    const original = groups.map((group) => group.eventName)
    sortGroups(groups, 'rarity-asc')
    expect(groups.map((group) => group.eventName)).toEqual(original)
  })
})

describe('nextSortKey', () => {
  it('同列升降切换', () => {
    expect(nextSortKey('rarity-desc', 'rarity')).toBe('rarity-asc')
    expect(nextSortKey('rarity-asc', 'rarity')).toBe('rarity-desc')
    expect(nextSortKey('tier-desc', 'tier')).toBe('tier-asc')
    expect(nextSortKey('tier-asc', 'tier')).toBe('tier-desc')
  })

  it('跨列点击：稀有度落降序、tier_code 落升序', () => {
    expect(nextSortKey('tier-desc', 'rarity')).toBe('rarity-desc')
    expect(nextSortKey('rarity-desc', 'tier')).toBe('tier-asc')
  })
})
