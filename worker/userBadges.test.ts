// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchUserBadges, UserBadgesUnavailableError } from './userBadges'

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

    const ids = await fetchUserBadges('vhxubo')
    expect(ids).toEqual(['i_was_here', 'listen_to_me', 'on_time'])
    expect(fetchMock).toHaveBeenCalledWith(
      'https://2libra.com/api/v1/users/vhxubo/badges',
    )
  })

  it('用户名做 URL 编码，避免路径注入', async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => Response.json(badgeWall))
    vi.stubGlobal('fetch', fetchMock)

    await fetchUserBadges('a/b?c=d')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://2libra.com/api/v1/users/a%2Fb%3Fc%3Dd/badges',
    )
  })

  it('徽章墙为空时返回空数组', async () => {
    vi.stubGlobal('fetch', vi.fn(async (): Promise<Response> => Response.json({ c: 0, d: [] })))
    await expect(fetchUserBadges('nobody')).resolves.toEqual([])
  })

  it('信封 c 非 0 或数据形状异常时抛 UserBadgesUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 404, d: null })),
    )
    await expect(fetchUserBadges('ghost')).rejects.toThrow(UserBadgesUnavailableError)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => Response.json({ c: 0, d: {} })),
    )
    await expect(fetchUserBadges('ghost')).rejects.toThrow(UserBadgesUnavailableError)
  })

  it('非 200 响应抛 UserBadgesUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => new Response(null, { status: 404 })),
    )
    await expect(fetchUserBadges('ghost')).rejects.toThrow(UserBadgesUnavailableError)
  })

  it('网络异常抛 UserBadgesUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (): Promise<Response> => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(fetchUserBadges('vhxubo')).rejects.toThrow(UserBadgesUnavailableError)
  })
})
