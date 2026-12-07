import { describe, expect, it } from 'vitest'
import raw from '../../../pandora.json'
import { PANDORA_EVENT_COUNT, PANDORA_EVENTS, RARITY_COUNTS, TIER_CODES } from './data'
import { RARITIES } from './types'

describe('pandora 数据接入', () => {
  it('内容完全重复的记录全部去重，meta 与实际条数一致', () => {
    expect(PANDORA_EVENT_COUNT).toBe(raw.events.length)
    expect(PANDORA_EVENTS).toHaveLength(raw.meta.eventCount)
  })

  it('内容字段完全一致的事件至多一条', () => {
    const seen = new Set(
      PANDORA_EVENTS.map((event) =>
        JSON.stringify([
          event.eventCode,
          event.eventName,
          event.eventTitle,
          event.tierCode,
          event.rarity,
          event.rolledValue,
        ]),
      ),
    )
    expect(seen.size).toBe(PANDORA_EVENTS.length)
  })

  it('rarity 均为已知取值', () => {
    expect(PANDORA_EVENTS.every((event) => RARITIES.includes(event.rarity))).toBe(true)
  })

  it('稀有度计数与总数一致', () => {
    expect(Object.values(RARITY_COUNTS).reduce((sum, count) => sum + count, 0)).toBe(
      PANDORA_EVENT_COUNT,
    )
    for (const rarity of RARITIES) {
      expect(RARITY_COUNTS[rarity]).toBe(
        PANDORA_EVENTS.filter((event) => event.rarity === rarity).length,
      )
    }
  })

  it('采集顺序为时间从新到旧', () => {
    for (let i = 1; i < PANDORA_EVENTS.length; i += 1) {
      expect(PANDORA_EVENTS[i - 1].createdAt >= PANDORA_EVENTS[i].createdAt).toBe(true)
    }
  })

  it('tier_code 去重且按字母排序', () => {
    expect(TIER_CODES).toEqual([...TIER_CODES].sort())
    expect(new Set(TIER_CODES).size).toBe(TIER_CODES.length)
    expect(TIER_CODES).toContain('bronze')
    expect(TIER_CODES).toContain('purple')
  })
})
