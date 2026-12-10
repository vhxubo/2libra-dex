// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_UPLOAD_BYTES, uploadPng } from './imageHost'

const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('uploadPng', () => {
  it('按 2libra 的格式提交 file + Bearer，解析 image_key / image_url', async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        captured.push({ url, init })
        return jsonResponse(
          {
            c: 0,
            m: '请求成功',
            d: {
              image_key: '8f3Kx2mQ7pR1tV5z.png',
              image_url: 'https://r2.2libra.com/public/8f3Kx2mQ7pR1tV5z.png',
            },
          },
          201,
        )
      }),
    )

    const result = await uploadPng('access-1', bytes, 'wall.png')
    expect(result).toEqual({
      key: '8f3Kx2mQ7pR1tV5z.png',
      url: 'https://r2.2libra.com/public/8f3Kx2mQ7pR1tV5z.png',
    })

    expect(captured[0]?.url).toBe('https://2libra.com/api/v1/upload/image')
    expect((captured[0]?.init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer access-1',
    )
    const form = captured[0]?.init?.body as FormData
    const file = form.get('file') as File
    expect(file.name).toBe('wall.png')
    expect(file.type).toBe('image/png')
  })

  it('配额用尽（429）时给出「每天 20 张」的说明', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ c: 429, m: 'rate limited', code: 'rate_limited' }, 429),
      ),
    )
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow(
      '今天的上传配额用完了（每人每天 20 张），请明天再试',
    )
  })

  it('缺少 upload scope（403）时提示重新授权，并带上错误码', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { c: 403, m: 'insufficient scope', code: 'insufficient_scope', required_scope: 'upload' },
          403,
        ),
      ),
    )
    const error = await uploadPng('t', bytes, 'w.png').catch((cause: unknown) => cause)
    expect(error).toMatchObject({
      message: '2libra 授权缺少上传图片的权限，请重新授权',
      status: 403,
      code: 'insufficient_scope',
    })
  })

  it('令牌失效（401）时提示重新登录', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ c: 401, m: 'unauthorized' }, 401)),
    )
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toMatchObject({
      message: '2libra 登录态已过期，请重新登录',
      status: 401,
    })
  })

  it('400 时把上游说明带进提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ c: 400, m: '不支持的文件类型', code: 'invalid_request' }, 400),
      ),
    )
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow(
      '2libra 无法处理这张图片：不支持的文件类型',
    )
  })

  it('返回非 JSON 时按状态码报错', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>bad request</html>', { status: 400 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow(
      '2libra 图床返回了无法解析的内容（HTTP 400）',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('网络异常直接报错，不重试（配额按张计）', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('boom')
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow('无法连接 2libra 图床，请稍后重试')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('超过 10 MB 直接拒绝，不发请求', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      uploadPng('t', new Uint8Array(MAX_UPLOAD_BYTES + 1), 'w.png'),
    ).rejects.toThrow('图片超过 10 MB，无法上传')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
