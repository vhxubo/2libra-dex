import { describe, expect, it } from 'vitest'
import {
  CHANGELOG,
  CHANGELOG_DAYS,
  CHANGELOG_KIND_LABELS,
  LATEST_UPDATED_AT,
} from './data'

describe('更新记录数据', () => {
  it('最近更新日期取最新一条记录', () => {
    expect(LATEST_UPDATED_AT).toBe(CHANGELOG[0].date)
    expect(CHANGELOG_DAYS[0].date).toBe(LATEST_UPDATED_AT)
  })

  it('按日期合并，日期从新到旧且不重复', () => {
    expect(new Set(CHANGELOG_DAYS.map((day) => day.date)).size).toBe(CHANGELOG_DAYS.length)
    for (let i = 1; i < CHANGELOG_DAYS.length; i += 1) {
      expect(CHANGELOG_DAYS[i - 1].date >= CHANGELOG_DAYS[i].date).toBe(true)
    }
    expect(CHANGELOG_DAYS[0].updates).toHaveLength(
      CHANGELOG.filter((entry) => entry.date === LATEST_UPDATED_AT).length,
    )
  })

  it('每条记录都有合法日期、类型、标题与变更内容', () => {
    for (const entry of CHANGELOG) {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(CHANGELOG_KIND_LABELS[entry.kind]).toBeDefined()
      expect(entry.title.length).toBeGreaterThan(0)
      expect(entry.changes.length).toBeGreaterThan(0)
    }
  })

  it('数据更新也作为一条记录', () => {
    expect(CHANGELOG.some((entry) => entry.kind === 'data')).toBe(true)
  })
})
