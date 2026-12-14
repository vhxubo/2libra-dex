import { describe, expect, it } from 'vitest'
import {
  datasetValue,
  exportFileName,
  REPORT_DATASETS,
  serializeDataset,
  serializeFullReport,
} from './export'
import type { UserReport } from './types'

const report: UserReport = {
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
  posts: [
    {
      shortId: 'p1',
      title: '帖子一',
      nodeName: null,
      nodeSlug: null,
      createdAt: '2026-12-09T10:00:00+08:00',
      words: 100,
      content: '正文内容',
      commentCount: 3,
      path: '/post/work/p1',
    },
  ],
  comments: [],
  notifications: [],
  transactions: [],
  badges: [],
  followers: [],
  errors: [],
  coverage: {
    notifications: { scanned: 0, truncated: false, error: null },
    coins: { scanned: 0, truncated: false, error: null },
    posts: { scanned: 1, truncated: false, error: null },
    comments: { scanned: 0, truncated: false, error: null },
    followers: { scanned: 0, truncated: false, error: null },
  },
}

describe('周报原始数据导出', () => {
  it('每个数据集描述符都能从报告里取到对应字段', () => {
    for (const dataset of REPORT_DATASETS) {
      expect(datasetValue(report, dataset.key)).toBe(report[dataset.key])
      expect(dataset.count(report)).toBe(
        Array.isArray(report[dataset.key]) ? (report[dataset.key] as unknown[]).length : null,
      )
    }
  })

  it('文件名包含账号、窗口结束日与数据集，且对用户名做安全化', () => {
    expect(exportFileName(report, 'all')).toBe('2libra-weekly-jimmy-2026-12-10-all.json')
    expect(exportFileName(report, 'posts')).toBe('2libra-weekly-jimmy-2026-12-10-posts.json')
    const weird = { ...report, username: '../a b' }
    expect(exportFileName(weird, 'all')).not.toContain('/')
    expect(exportFileName(weird, 'all')).not.toContain(' ')
  })

  it('完整报告序列化保留原始报告与口径说明', () => {
    const parsed = JSON.parse(serializeFullReport(report)) as {
      source: string
      username: string
      window: UserReport['window']
      dataset: string
      report: UserReport
    }
    expect(parsed.source).toBe('2libra-dex /report')
    expect(parsed.username).toBe('jimmy')
    expect(parsed.window).toEqual(report.window)
    expect(parsed.dataset).toBe('all')
    expect(parsed.report).toEqual(report)
    // 原始数据一字不漏：正文与回复数都在
    expect(parsed.report.posts[0].content).toBe('正文内容')
    expect(parsed.report.posts[0].commentCount).toBe(3)
  })

  it('单数据集序列化只带该字段，且注明数据集名', () => {
    const parsed = JSON.parse(serializeDataset(report, 'posts')) as {
      dataset: string
      data: UserReport['posts']
      report?: unknown
    }
    expect(parsed.dataset).toBe('posts')
    expect(parsed.data).toEqual(report.posts)
    expect(parsed.report).toBeUndefined()
  })

  it('带指示词时写入 instructions，不带时完全省略该字段', () => {
    const prompts = [
      { group: 'analysis', title: '一句话复盘', text: '请复盘这周。' },
      { group: 'portrait', title: '人设卡', text: '请画人设卡。' },
    ]
    const withPrompts = JSON.parse(serializeFullReport(report, { prompts })) as {
      instructions?: { usage: string; prompts: Array<{ group: string; title: string; instruction: string }> }
      report: UserReport
    }
    expect(withPrompts.instructions?.prompts).toHaveLength(2)
    expect(withPrompts.instructions?.prompts[0]).toEqual({
      group: 'analysis',
      title: '一句话复盘',
      instruction: '请复盘这周。',
    })
    expect(withPrompts.report).toEqual(report)

    const without = JSON.parse(serializeFullReport(report)) as { instructions?: unknown }
    expect(without.instructions).toBeUndefined()
  })

  it('文件名在携带指示词时加 -with-prompts 后缀', () => {
    expect(exportFileName(report, 'all', true)).toBe(
      '2libra-weekly-jimmy-2026-12-10-all-with-prompts.json',
    )
    expect(exportFileName(report, 'badges', true)).toBe(
      '2libra-weekly-jimmy-2026-12-10-badges-with-prompts.json',
    )
  })
})
