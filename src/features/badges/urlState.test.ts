import { describe, expect, it } from 'vitest'
import {
  badgeStateToSearchParams,
  DEFAULT_URL_STATE,
  parseBadgeSearchParams,
  type BadgeUrlState,
} from './urlState'

function parse(queryString: string) {
  return parseBadgeSearchParams(new URLSearchParams(queryString))
}

describe('parseBadgeSearchParams', () => {
  it('空参数恢复默认状态', () => {
    expect(parse('')).toEqual(DEFAULT_URL_STATE)
  })

  it('默认排序为我的进展从高到低', () => {
    expect(DEFAULT_URL_STATE.sort).toBe('progress-desc')
    expect(parse('').sort).toBe('progress-desc')
  })

  it('解析全部合法参数', () => {
    const state = parse(
      '?q=篝火&level=T0,T2&earned=owned&sort=name-desc&view=table&icon=large&page=3&badge=followers',
    )
    expect(state).toEqual({
      q: '篝火',
      levels: ['T0', 'T2'],
      earned: 'owned',
      sort: 'name-desc',
      view: 'table',
      iconMode: 'large',
      page: 3,
      badgeId: 'followers',
    })
  })

  it('非法等级被过滤，合法等级按固定顺序排列', () => {
    expect(parse('?level=T9,T1')).toEqual({ ...DEFAULT_URL_STATE, levels: ['T1'] })
    expect(parse('?level=T2,,T0')).toEqual({ ...DEFAULT_URL_STATE, levels: ['T0', 'T2'] })
  })

  it('非法排序、视图、图标、页码恢复默认', () => {
    expect(parse('?sort=bogus').sort).toBe('progress-desc')
    expect(parse('?sort=default').sort).toBe('progress-desc')
    // 旧的获得率排序链接已下线，回落到默认排序
    expect(parse('?sort=rate-desc').sort).toBe('progress-desc')
    expect(parse('?sort=rate-asc').sort).toBe('progress-desc')
    expect(parse('?view=grid').view).toBe('card')
    expect(parse('?icon=huge').iconMode).toBe('small')
    expect(parse('?page=0').page).toBe(1)
    expect(parse('?page=abc').page).toBe(1)
    expect(parse('?page=-3').page).toBe(1)
  })

  it('属性类型参数已下线，解析时忽略', () => {
    expect(parse('?attr=描述')).toEqual(DEFAULT_URL_STATE)
    expect(badgeStateToSearchParams({ ...DEFAULT_URL_STATE, levels: ['T1'] }).get('attr')).toBeNull()
  })

  it('获得状态只接受 owned / missing，其余恢复默认', () => {
    expect(parse('?earned=owned').earned).toBe('owned')
    expect(parse('?earned=missing').earned).toBe('missing')
    expect(parse('?earned=all').earned).toBe('all')
    expect(parse('?earned=bogus').earned).toBe('all')
  })

  it('详情徽章 ID 保留并去除首尾空白', () => {
    expect(parse('?badge= followers ').badgeId).toBe('followers')
    expect(parse('?badge=').badgeId).toBeNull()
  })

  it('搜索关键词原样保留，不做裁剪', () => {
    expect(parse('?q= abc ').q).toBe(' abc ')
  })
})

describe('badgeStateToSearchParams', () => {
  it('默认状态序列化为空参数', () => {
    expect(badgeStateToSearchParams(DEFAULT_URL_STATE).toString()).toBe('')
  })

  it('解析-序列化-再解析保持一致', () => {
    const query =
      '?q=篝火&level=T0,T2&earned=missing&sort=name-asc&view=table&icon=large&page=3&badge=followers'
    const once = parse(query)
    const params = badgeStateToSearchParams(once)
    expect(parse(`?${params.toString()}`)).toEqual(once)
  })

  it('获得状态非默认值时写入 earned 参数，默认不写入', () => {
    expect(badgeStateToSearchParams({ ...DEFAULT_URL_STATE, earned: 'owned' }).get('earned')).toBe(
      'owned',
    )
    expect(badgeStateToSearchParams({ ...DEFAULT_URL_STATE, earned: 'missing' }).get('earned')).toBe(
      'missing',
    )
    expect(badgeStateToSearchParams({ ...DEFAULT_URL_STATE, earned: 'all' }).get('earned')).toBe(
      null,
    )
  })

  it('大图标写入 icon 参数，小图标不写入', () => {
    expect(badgeStateToSearchParams({ ...DEFAULT_URL_STATE, iconMode: 'large' }).get('icon')).toBe(
      'large',
    )
    expect(badgeStateToSearchParams({ ...DEFAULT_URL_STATE, iconMode: 'small' }).get('icon')).toBe(
      null,
    )
  })

  it('多关键词搜索原样写入', () => {
    const state: BadgeUrlState = { ...DEFAULT_URL_STATE, q: '篝火 金币' }
    expect(badgeStateToSearchParams(state).get('q')).toBe('篝火 金币')
  })
})
