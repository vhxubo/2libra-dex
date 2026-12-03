import { describe, expect, it } from 'vitest'
import { BADGES } from './data'
import { BADGE_PROGRESS_RULES, evaluateBadgeProgress } from './progressRules'

describe('徽章进展归一化规则', () => {
  it('图鉴中的每一枚徽章都有匹配规则', () => {
    for (const badge of BADGES) {
      expect(BADGE_PROGRESS_RULES[badge.id], `${badge.id} 缺少规则`).toBeDefined()
    }
  })

  it('「超过」条件在等于阈值时未达标，超过后才达标', () => {
    const at = evaluateBadgeProgress('go_scout_ahead', { top_floor_count: 100 })
    expect(at.matched).toBe(false)
    expect(at.ratio).toBeLessThan(1)

    const over = evaluateBadgeProgress('go_scout_ahead', { top_floor_count: 101 })
    expect(over.matched).toBe(true)
    expect(over.ratio).toBe(1)
    expect(over.clauses[0]).toMatchObject({
      key: 'top_floor_count',
      value: 101,
      target: 100,
      comparator: 'gt',
    })
  })

  it('打赏金币按累计支出归一化，阈值 5000 需严格超过', () => {
    expect(evaluateBadgeProgress('open_handed', { tip_out_coins: 5000 }).matched).toBe(false)
    expect(evaluateBadgeProgress('open_handed', { tip_out_coins: 8227 }).matched).toBe(true)
  })

  it('多属性条件取最低一项作为整体进展，全部满足才达标', () => {
    const values = {
      craft_attr: 10,
      diligence_attr: 10,
      charm_attr: 10,
      luck_attr: 10,
      experience_attr: 10,
      karma_attr: 9,
    }
    const progress = evaluateBadgeProgress('grand_balance', values)
    expect(progress.matched).toBe(false)
    expect(progress.clauses).toHaveLength(6)
    expect(progress.ratio).toBeCloseTo(9 / 10)

    expect(evaluateBadgeProgress('grand_balance', { ...values, karma_attr: 10 }).matched).toBe(true)
  })

  it('未下发的常量按 0 处理，并使用中文标签展示', () => {
    const progress = evaluateBadgeProgress(
      'followers',
      {},
      { follower_count: '被关注数' },
    )
    expect(progress.clauses[0]).toMatchObject({ label: '被关注数', value: 0, matched: false })
    expect(progress.ratio).toBe(0)
  })

  it('night_post_count 始终以中文文案展示', () => {
    const missing = evaluateBadgeProgress('night_owl', { night_post_count: 3 })
    expect(missing.clauses[0]).toMatchObject({ key: 'night_post_count', label: '凌晨 2-6 点发帖数' })

    const rawKey = evaluateBadgeProgress(
      'night_owl',
      { night_post_count: 3 },
      { night_post_count: 'night_post_count' },
    )
    expect(rawKey.clauses[0].label).toBe('凌晨 2-6 点发帖数')

    const fromApi = evaluateBadgeProgress(
      'night_owl',
      { night_post_count: 3 },
      { night_post_count: '深夜发帖' },
    )
    expect(fromApi.clauses[0].label).toBe('深夜发帖')
  })

  it('无法量化的徽章明确返回原因，不误判为达标', () => {
    const progress = evaluateBadgeProgress('hot_and_cold', { comment_count: 999999 })
    expect(progress.status).toBe('unmeasurable')
    expect(progress.matched).toBe(false)
    expect(progress.reason).toContain('随机掉落')
    expect(progress.clauses).toEqual([])
  })

  it('「温暖的人」按发出的 ❤️ 统计，收到的 ❤️ 不计入', () => {
    const sent = evaluateBadgeProgress('warm_hearted', {
      heart_reaction_in: 9999,
      heart_reaction_out: 201,
    })
    expect(sent.matched).toBe(true)
    expect(sent.clauses[0]).toMatchObject({
      key: 'heart_reaction_out',
      note: '发送 ❤️',
      value: 201,
      target: 200,
    })

    expect(evaluateBadgeProgress('warm_hearted', { heart_reaction_in: 9999 }).matched).toBe(false)
  })

  it('「收藏家」按收藏他人帖子数判定，不用被收藏数代替', () => {
    const progress = evaluateBadgeProgress('collector', {
      collected_count: 9999,
      was_collected_count: 9999,
    })
    expect(progress.status).toBe('unmeasurable')
    expect(progress.matched).toBe(false)
    expect(progress.clauses).toEqual([])
  })

  it('近似匹配的条件透出提示文案', () => {
    const progress = evaluateBadgeProgress('justice', { review_count: 51 })
    expect(progress.caveat).toContain('检定')
  })
})
