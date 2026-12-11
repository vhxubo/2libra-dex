// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchUserProgress,
  UserProgressScopeError,
  UserProgressUnauthorizedError,
  UserProgressUnavailableError,
} from './userProgress'

const aboutEnvelope = {
  c: 0,
  d: {
    content: null,
    achievement_count: {
      level: '10',
      exp: '13793',
      streak: '71',
      post_count: 161,
      unknown_key: '9',
    },
    constantsLabel: {
      level: '等级',
      exp: '经验值',
      streak: '连续签到天数',
      post_count: '帖子数',
    },
  },
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchUserProgress', () => {
  it('从 about 接口读取个人常量与中文标签，按固定顺序归一化为数值', async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => Response.json(aboutEnvelope))
    vi.stubGlobal('fetch', fetchMock)

    const metrics = await fetchUserProgress('vhxubo', 'at-1')
    expect(metrics).toEqual([
      { key: 'level', label: '等级', value: 10 },
      { key: 'exp', label: '经验值', value: 13793 },
      { key: 'streak', label: '连续签到天数', value: 71 },
      { key: 'post_count', label: '帖子数', value: 161 },
    ])
    expect(fetchMock).toHaveBeenCalledWith(
      'https://2libra.com/api/v1/users/vhxubo/about',
      { headers: { Authorization: 'Bearer at-1' } },
    )
  })

  it('带令牌时以 Bearer 调用，可读取私有介绍', async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => Response.json(aboutEnvelope))
    vi.stubGlobal('fetch', fetchMock)

    await fetchUserProgress('vhxubo', 'at-1')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://2libra.com/api/v1/users/vhxubo/about',
      { headers: { Authorization: 'Bearer at-1' } },
    )
  })

  it('401 抛 UserProgressUnauthorizedError，调用方可刷新后重试', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => new Response(null, { status: 401 })),
    )
    await expect(fetchUserProgress('vhxubo', 'expired')).rejects.toThrow(
      UserProgressUnauthorizedError,
    )
  })

  it('缺少标签时回退为 key，缺失的常量跳过', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> =>
        Response.json({
          c: 0,
          d: { achievement_count: { level: '4' }, constantsLabel: {} },
        }),
      ),
    )
    await expect(fetchUserProgress('jimmy', 'at-1')).resolves.toEqual([
      { key: 'level', label: 'level', value: 4 },
    ])
  })

  it('无法解析为有限数值的常量跳过，不进入匹配数据', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> =>
        Response.json({
          c: 0,
          d: {
            achievement_count: { level: '4', coins: '1,234', exp: 'NaN', streak: '' },
            constantsLabel: { level: '等级', coins: '金币', exp: '经验值', streak: '签到' },
          },
        }),
      ),
    )
    await expect(fetchUserProgress('jimmy', 'at-1')).resolves.toEqual([
      { key: 'level', label: '等级', value: 4 },
    ])
  })

  it('信封异常或常量缺失时抛 UserProgressUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 404, d: null })),
    )
    await expect(fetchUserProgress('ghost', 'at-1')).rejects.toThrow(UserProgressUnavailableError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 0, d: { content: null } })),
    )
    await expect(fetchUserProgress('ghost', 'at-1')).rejects.toThrow(UserProgressUnavailableError)
  })

  it('非 200 响应与网络异常均抛 UserProgressUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => new Response(null, { status: 404 })),
    )
    await expect(fetchUserProgress('ghost', 'at-1')).rejects.toThrow(UserProgressUnavailableError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(fetchUserProgress('vhxubo', 'at-1')).rejects.toThrow(UserProgressUnavailableError)
  })

  it('403 insufficient_scope 单独抛 UserProgressScopeError，供调用方降级或要求重新授权', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> =>
        Response.json(
          { c: 403, code: 'insufficient_scope', m: '缺少权限范围：read', d: null },
          { status: 403 },
        ),
      ),
    )
    await expect(fetchUserProgress('vhxubo', 'at-1')).rejects.toThrow(UserProgressScopeError)
  })

  it('其他 403 按上游提示报错，不误判为 scope 问题', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> =>
        Response.json(
          { c: 403, code: 'permission_denied', m: '该用户已被限制访问', d: null },
          { status: 403 },
        ),
      ),
    )
    const error = await fetchUserProgress('vhxubo', 'at-1').catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(UserProgressUnavailableError)
    expect(error).not.toBeInstanceOf(UserProgressScopeError)
    expect(error).toMatchObject({ message: '该用户已被限制访问', status: 403 })
  })

  it('404 / 429 归一化为可展示的具体原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 404, d: null }, { status: 404 })),
    )
    await expect(fetchUserProgress('ghost', 'at-1')).rejects.toMatchObject({
      message: '2libra 用户不存在或介绍未公开',
      status: 404,
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 429, d: null }, { status: 429 })),
    )
    await expect(fetchUserProgress('vhxubo', 'at-1')).rejects.toMatchObject({
      message: '2libra 接口调用过于频繁，请稍后重试',
      status: 429,
    })
  })
})
