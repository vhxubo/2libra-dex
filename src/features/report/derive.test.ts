import { describe, expect, it } from 'vitest'
import { deriveReport, dateLabel, fullDateLabel, windowRange } from './derive'
import type { UserReport } from './types'

function buildReport(overrides: Partial<UserReport> = {}): UserReport {
  return {
    username: 'jimmy',
    generatedAt: '2026-12-11T02:00:00.000Z',
    window: { start: '2026-12-04', end: '2026-12-10', days: 7 },
    profile: {
      username: 'jimmy',
      displayName: 'Jimmy',
      avatarUrl: null,
      level: 5,
      isPro: false,
      followerCount: 50,
      followingCount: 30,
      postCount: 10,
      commentCount: 100,
      homeView: 1000,
      equippedBadges: [{ name: '硅基认可', iconUrl: 'https://x/a.svg' }],
    },
    posts: [
      {
        shortId: 'p1',
        title: '帖子一',
        nodeName: '职场',
        nodeSlug: 'work',
        createdAt: '2026-12-09T10:00:00+08:00',
        words: 100,
        content: '正文内容',
        commentCount: 3,
        path: '/post/work/p1',
      },
      {
        shortId: 'p0',
        title: '旧帖',
        nodeName: '生活',
        nodeSlug: 'life',
        createdAt: '2026-12-01T10:00:00+08:00',
        words: 50,
        content: '正文内容',
        commentCount: 1,
        path: '/post/life/p0',
      },
    ],
    comments: [
      {
        id: 'c1',
        postShortId: 'p9',
        postTitle: '别人的帖子',
        nodeName: '职场',
        createdAt: '2026-12-10T09:00:00+08:00',
        words: 20,
        path: '/post/work/p9?commentId=c1',
      },
      {
        id: 'c2',
        postShortId: 'p9',
        postTitle: '别人的帖子',
        nodeName: '职场',
        createdAt: '2026-12-08T23:30:00+08:00',
        words: 10,
        path: '/post/work/p9?commentId=c2',
      },
      {
        id: 'c0',
        postShortId: 'p0',
        postTitle: '旧帖',
        nodeName: '生活',
        createdAt: '2026-12-01T09:00:00+08:00',
        words: 5,
        path: null,
      },
    ],
    notifications: [
      {
        id: 'n1',
        type: 'reply',
        at: '2026-12-09T12:00:00+08:00',
        from: { id: 'u2', username: 'alice', avatarUrl: 'https://x/a.png', isPro: true },
        title: '帖子一',
        excerpt: '写得不错',
        path: '/post/work/p1',
        amount: null,
        level: null,
        badgeName: null,
        reaction: null,
      },
      {
        id: 'n2',
        type: 'reaction',
        at: '2026-12-10T08:00:00+08:00',
        from: { id: 'u4', username: 'bob', avatarUrl: null, isPro: false },
        title: '帖子一',
        excerpt: null,
        path: '/post/work/p1',
        amount: null,
        level: null,
        badgeName: null,
        reaction: '👍',
      },
      {
        id: 'n3',
        type: 'follow',
        at: '2026-12-06T08:00:00+08:00',
        from: { id: 'u5', username: 'carol', avatarUrl: null, isPro: false },
        title: null,
        excerpt: null,
        path: null,
        amount: null,
        level: null,
        badgeName: null,
        reaction: null,
      },
      {
        id: 'n4',
        type: 'get_reward',
        at: '2026-12-08T08:00:00+08:00',
        from: { id: 'u2', username: 'alice', avatarUrl: null, isPro: false },
        title: '帖子一',
        excerpt: null,
        path: '/post/work/p1',
        amount: 50,
        level: null,
        badgeName: null,
        reaction: null,
      },
      {
        id: 'n5',
        type: 'level_up',
        at: '2026-12-07T08:00:00+08:00',
        from: null,
        title: null,
        excerpt: null,
        path: null,
        amount: null,
        level: 5,
        badgeName: null,
        reaction: null,
      },
      {
        id: 'n6',
        type: 'badge_unlocked',
        at: '2026-12-05T08:00:00+08:00',
        from: null,
        title: null,
        excerpt: null,
        path: null,
        amount: null,
        level: null,
        badgeName: '硅基认可',
        reaction: null,
      },
      {
        id: 'n7',
        type: 'reply',
        at: '2026-12-01T12:00:00+08:00',
        from: { id: 'u6', username: 'dave', avatarUrl: null, isPro: false },
        title: '旧帖',
        excerpt: null,
        path: null,
        amount: null,
        level: null,
        badgeName: null,
        reaction: null,
      },
    ],
    transactions: [
      {
        id: 't1',
        at: '2026-12-09T10:00:00+08:00',
        amount: -60,
        reason: 'post',
        title: '帖子一',
        path: '/post/work/p1',
        comment: null,
        commentText: null,
        discount: { base: 120, saved: 60, extra: 0 },
        person: null,
      },
      {
        id: 't2',
        at: '2026-12-09T11:00:00+08:00',
        amount: -30,
        reason: 'send_reward',
        title: '帖子一',
        path: '/post/work/p1',
        comment: null,
        commentText: null,
        discount: null,
        person: { id: 'u2', username: 'alice', avatarUrl: null, isPro: false },
      },
      {
        id: 't3',
        at: '2026-12-10T11:00:00+08:00',
        amount: 100,
        reason: 'receive_reward',
        title: '帖子一',
        path: '/post/work/p1',
        comment: null,
        commentText: null,
        discount: null,
        person: { id: 'u4', username: 'bob', avatarUrl: null, isPro: false },
      },
      {
        id: 't4',
        at: '2026-12-10T12:00:00+08:00',
        amount: -20,
        reason: 'pandora_extend',
        title: null,
        path: null,
        comment: null,
        commentText: null,
        discount: { base: 15, saved: 0, extra: 5 },
        person: null,
      },
      {
        id: 't5',
        at: '2026-12-01T12:00:00+08:00',
        amount: -40,
        reason: 'comment',
        title: '旧帖',
        path: null,
        comment: null,
        commentText: null,
        discount: null,
        person: null,
      },
    ],
    badges: [
      {
        code: 'silicon',
        name: '硅基认可',
        iconUrl: 'https://x/a.svg',
        iconUrlLarge: null,
        achievedAt: '2026-12-05T01:00:00.000Z',
        level: 1,
        description: null,
      },
      {
        code: 'old',
        name: '旧徽章',
        iconUrl: null,
        iconUrlLarge: null,
        achievedAt: '2026-11-01T01:00:00.000Z',
        level: 0,
        description: null,
      },
    ],
    followers: [
      {
        username: 'alice',
        avatarUrl: null,
        isPro: false,
        isFollowing: true,
        followedAt: '2026-11-20T08:00:00+08:00',
      },
      {
        username: 'carol',
        avatarUrl: null,
        isPro: false,
        isFollowing: true,
        followedAt: '2026-12-06T08:00:00+08:00',
      },
      {
        username: 'bob',
        avatarUrl: null,
        isPro: false,
        isFollowing: false,
        followedAt: '2026-12-09T08:00:00+08:00',
      },
    ],
    errors: [],
    coverage: {
      notifications: { scanned: 6, truncated: false, error: null },
      coins: { scanned: 4, truncated: false, error: null },
      posts: { scanned: 1, truncated: false, error: null },
      comments: { scanned: 2, truncated: false, error: null },
      followers: { scanned: 3, truncated: false, error: null },
    },
    ...overrides,
  }
}

describe('日期口径', () => {
  it('窗口结束于昨天，切 3 天时只缩起点', () => {
    const report = buildReport()
    expect(windowRange(report, 7)).toEqual({ start: '2026-12-04', end: '2026-12-10', days: 7 })
    expect(windowRange(report, 3)).toEqual({ start: '2026-12-08', end: '2026-12-10', days: 3 })
  })

  it('日期标签', () => {
    expect(dateLabel('2026-12-04')).toBe('12/4')
    expect(fullDateLabel('2026-12-04')).toBe('12 月 4 日')
  })
})

describe('deriveReport（近 7 天）', () => {
  const view = deriveReport(buildReport(), 7)

  it('产出只算窗口内，活跃天数与连续天数按发帖 / 评论', () => {
    expect(view.output.posts).toBe(1)
    expect(view.output.comments).toBe(2)
    expect(view.output.words).toBe(130)
    expect(view.output.activeDays).toBe(3)
    expect(view.output.longestStreak).toBe(3)
    expect(view.output.nodes).toEqual([{ name: '职场', slug: 'work', count: 1, words: 100 }])
  })

  it('时段热力按东八区落格', () => {
    expect(view.output.heatmap.max).toBe(1)
    expect(view.output.heatmap.total).toBe(3)
    expect(view.output.heatmap.peakHour).toBe(9)
  })

  it('帖子表现：只算窗口内，字数与回复按分区与日期交叉', () => {
    expect(view.performance.posts.map((post) => post.shortId)).toEqual(['p1'])
    expect(view.performance).toMatchObject({
      totalReplies: 3,
      totalWords: 100,
      averageReplies: 3,
      repliedPosts: 1,
      repliedRate: 100,
    })
    expect(view.performance.topPost?.shortId).toBe('p1')
    expect(view.performance.byNode).toEqual([
      { name: '职场', slug: 'work', posts: 1, replies: 3 },
    ])
    expect(view.performance.matrix.dates.map((date) => date.label)).toEqual([
      '12/4',
      '12/5',
      '12/6',
      '12/7',
      '12/8',
      '12/9',
      '12/10',
    ])
    expect(view.performance.matrix.rows[0]).toMatchObject({ name: '职场', slug: 'work' })
    expect(view.performance.matrix.rows[0]?.cells[5]).toEqual({ posts: 1, replies: 3 })
    // 旧帖落在窗口外，不进矩阵
    expect(view.performance.matrix.rows).toHaveLength(1)
  })

  it('沟通：回复 / 表态 / 关注 / 打赏分桶，亲密度排序与双向占比', () => {
    expect(view.communication.received).toMatchObject({
      replies: 1,
      mentions: 0,
      reactions: 1,
      follows: 1,
      rewards: 1,
      rewardCoins: 50,
      responders: 3,
    })
    expect(view.communication.people.map((person) => person.username)).toEqual([
      'alice',
      'carol',
      'bob',
    ])
    expect(view.communication.people[0]).toMatchObject({
      intimacy: 100,
      tier: '灵魂搭子',
      bidirectional: true,
      mutualFollow: true,
    })
    expect(view.communication.people[0]?.tags).toContain('打赏我 50')
    expect(view.communication.bidirectional).toBe(2)
    expect(view.communication.bidirectionalRatio).toBe(67)
  })

  it('关系：新粉丝按对方的关注日期统计，回关率只看名单覆盖到的人', () => {
    expect(view.relationship.newFollowers.map((follower) => follower.username)).toEqual([
      'bob',
      'carol',
    ])
    expect(view.relationship.newFollowerCount).toBe(2)
    // bob 未回关、carol 已回关
    expect(view.relationship.followBackRate).toBe(50)
    expect(view.relationship.followBackKnown).toBe(2)
    expect(view.relationship.followerTotal).toBe(50)
  })

  it('金币：收支、净额、节省与溢价', () => {
    expect(view.coins).toMatchObject({
      income: 100,
      expense: 110,
      net: -10,
      saved: 60,
      extra: 5,
    })
    expect(view.coins.tipsOut).toMatchObject({ coins: 30, count: 1, average: 30 })
    expect(view.coins.tipsOut.targets[0]).toMatchObject({ title: '帖子一', coins: 30 })
    // 打赏人只认打赏通知（n4 alice 50），不认 receive_reward 流水上的 person（bob）
    expect(view.coins.tipsIn).toMatchObject({ coins: 50, count: 1, unknown: 0 })
    expect(view.coins.tipsIn.people.map((person) => person.username)).toEqual(['alice'])
    expect(view.coins.reasons.map((reason) => reason.reason)).toEqual([
      'receive_reward',
      'post',
      'send_reward',
      'pandora_extend',
    ])
  })

  it('徽章与等级：窗口内新徽章与升级通知', () => {
    expect(view.badges.earned.map((badge) => badge.code)).toEqual(['silicon'])
    expect(view.badges.total).toBe(2)
    expect(view.badges.level).toBe(5)
    expect(view.badges.levelUps).toHaveLength(1)
  })

  it('一句话概览', () => {
    expect(view.overview).toBe('这 7 天发了 1 帖、2 条评论，被 3 人回应，净支出 10 金币。')
  })
})

describe('收到打赏只认打赏通知', () => {
  it('流水里的 receive_reward 不会凭空生成打赏人', () => {
    const report = buildReport({
      notifications: [],
      transactions: [
        {
          id: 't9',
          at: '2026-12-10T11:00:00+08:00',
          amount: 50,
          reason: 'receive_reward',
          title: '帖子一',
          path: '/post/work/p1',
          comment: null,
          commentText: null,
          discount: null,
          // 金币池分账 / 红包这类收入也会带一个「对方」，但不是打赏人
          person: { id: 'u9', username: 'liang', avatarUrl: null, isPro: false },
        },
      ],
    })
    const view = deriveReport(report, 7)
    expect(view.coins.income).toBe(50)
    expect(view.coins.tipsIn.count).toBe(0)
    expect(view.coins.tipsIn.people).toEqual([])
  })

  it('通知没有打赏人时计入 unknown，不塞进榜单', () => {
    const report = buildReport({
      notifications: [
        {
          id: 'n9',
          type: 'get_reward',
          at: '2026-12-10T09:00:00+08:00',
          from: null,
          title: '帖子一',
          excerpt: null,
          path: '/post/work/p1',
          amount: 20,
          level: null,
          badgeName: null,
          reaction: null,
        },
      ],
      transactions: [],
    })
    const view = deriveReport(report, 7)
    expect(view.coins.tipsIn).toMatchObject({ count: 1, coins: 20, unknown: 1 })
    expect(view.coins.tipsIn.people).toEqual([])
  })
})

describe('deriveReport（旧缓存兼容）', () => {
  it('帖子缺 commentCount / words 时按 0 处理，不会算出 NaN', () => {
    const legacy = buildReport({
      posts: [
        {
          shortId: 'p1',
          title: '旧缓存帖',
          nodeName: '职场',
          nodeSlug: 'work',
          createdAt: '2026-12-09T10:00:00+08:00',
          path: '/post/work/p1',
        } as never,
      ],
    })
    const view = deriveReport(legacy, 7)
    expect(view.performance.totalReplies).toBe(0)
    expect(view.performance.totalWords).toBe(0)
    expect(view.performance.averageReplies).toBe(0)
    expect(view.performance.repliedRate).toBe(0)
  })
})

describe('deriveReport（近 3 天）', () => {
  const view = deriveReport(buildReport(), 3)

  it('更早的粉丝与通知被排除', () => {
    expect(view.range.start).toBe('2026-12-08')
    expect(view.communication.received.follows).toBe(0)
    // carol 关注于 12-06，落在窗口外；bob 关注于 12-09，仍在窗口内
    expect(view.relationship.newFollowers.map((follower) => follower.username)).toEqual(['bob'])
    expect(view.relationship.followBackRate).toBe(0)
    expect(view.communication.people.map((person) => person.username)).toEqual(['alice', 'bob'])
  })

  it('产出与金币仍按窗口切分', () => {
    expect(view.output.posts).toBe(1)
    expect(view.output.comments).toBe(2)
    expect(view.coins.expense).toBe(110)
    expect(view.output.activeDays).toBe(3)
  })
})
