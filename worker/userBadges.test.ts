// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchUserBadges, UserBadgesUnauthorizedError, UserBadgesUnavailableError } from './userBadges'

const badgeWall = {
  c: 0,
  d: [
    { badge: { code: 'on_time' } },
    { badge: { code: 'i_was_here' } },
    { badge: { code: 'on_time' } },
    { badge: { code: 'listen_to_me' } },
  ],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchUserBadges', () => {
  it('从开放 API 徽章墙取 badge.code，去重并排序', async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => Response.json(badgeWall))
    vi.stubGlobal('fetch', fetchMock)

    const ids = await fetchUserBadges('vhxubo', 'at-1')
    expect(ids).toEqual(['i_was_here', 'listen_to_me', 'on_time'])
    expect(fetchMock).toHaveBeenCalledWith(
      'https://2libra.com/api/v1/users/vhxubo/badges',
      { headers: { Authorization: 'Bearer at-1' } },
    )
  })

  it('用户名做 URL 编码，避免路径注入', async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => Response.json(badgeWall))
    vi.stubGlobal('fetch', fetchMock)

    await fetchUserBadges('a/b?c=d', 'at-1')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://2libra.com/api/v1/users/a%2Fb%3Fc%3Dd/badges',
      { headers: { Authorization: 'Bearer at-1' } },
    )
  })

  it('徽章墙为空时返回空数组', async () => {
    vi.stubGlobal('fetch', vi.fn(async (): Promise<Response> => Response.json({ c: 0, d: [] })))
    await expect(fetchUserBadges('nobody', 'at-1')).resolves.toEqual([])
  })

  it('信封 c 非 0 或数据形状异常时抛 UserBadgesUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 404, d: null })),
    )
    await expect(fetchUserBadges('ghost', 'at-1')).rejects.toThrow(UserBadgesUnavailableError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 0, d: {} })),
    )
    await expect(fetchUserBadges('ghost', 'at-1')).rejects.toThrow(UserBadgesUnavailableError)
  })

  it('非 200 响应抛 UserBadgesUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => new Response(null, { status: 404 })),
    )
    await expect(fetchUserBadges('ghost', 'at-1')).rejects.toThrow(UserBadgesUnavailableError)
  })

  it('网络异常抛 UserBadgesUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(fetchUserBadges('vhxubo', 'at-1')).rejects.toThrow(UserBadgesUnavailableError)
  })

  it('401 抛 UserBadgesUnauthorizedError，交给调用方刷新令牌', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => new Response(null, { status: 401 })),
    )
    await expect(fetchUserBadges('ghost', 'at-1')).rejects.toThrow(UserBadgesUnauthorizedError)
  })
})
