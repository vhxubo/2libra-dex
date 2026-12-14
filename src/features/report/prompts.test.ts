import { describe, expect, it } from 'vitest'
import { buildHandoffText, PROMPT_GROUP_LABELS, promptsOfGroup, REPORT_PROMPTS } from './prompts'
import type { UserReport } from './types'

const report = {
  username: 'jimmy',
  generatedAt: '2026-12-11T02:00:00.000Z',
  window: { start: '2026-12-04', end: '2026-12-10', days: 7 },
  profile: {
    username: 'jimmy',
    displayName: null,
    avatarUrl: null,
    level: 5,
    isPro: false,
    followerCount: 10,
    followingCount: 3,
    postCount: 1,
    commentCount: 1,
    homeView: 100,
    equippedBadges: [],
  },
  posts: [],
  comments: [],
  notifications: [],
  transactions: [],
  badges: [],
  followers: [],
  errors: [],
  coverage: {
    notifications: { scanned: 0, truncated: false, error: null },
    coins: { scanned: 0, truncated: false, error: null },
    posts: { scanned: 0, truncated: false, error: null },
    comments: { scanned: 0, truncated: false, error: null },
    followers: { scanned: 0, truncated: false, error: null },
  },
} satisfies UserReport

describe('周报指示词', () => {
  it('两组都有条目，id 不重复，且分组标签齐全', () => {
    expect(promptsOfGroup('analysis').length).toBeGreaterThan(0)
    expect(promptsOfGroup('portrait').length).toBeGreaterThan(0)
    expect(new Set(REPORT_PROMPTS.map((prompt) => prompt.id)).size).toBe(REPORT_PROMPTS.length)
    for (const group of ['analysis', 'portrait'] as const) {
      expect(PROMPT_GROUP_LABELS[group].title).toBeTruthy()
    }
  })

  it('每条指示词都有标题、说明与正文，且说明数据来源', () => {
    for (const prompt of REPORT_PROMPTS) {
      expect(prompt.title.length).toBeGreaterThan(0)
      expect(prompt.hint.length).toBeGreaterThan(0)
      expect(prompt.text.length).toBeGreaterThan(20)
      expect(prompt.text).toContain('数据')
    }
  })

  it('一键复制文本 = 指示词正文 + 完整原始数据 JSON', () => {
    const prompt = REPORT_PROMPTS[0]
    const text = buildHandoffText(prompt, report)
    expect(text).toContain(prompt.text)
    expect(text).toContain('```json')
    expect(text).toContain('"username": "jimmy"')
    expect(text).toContain('"dataset": "all"')
  })
})
