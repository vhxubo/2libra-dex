// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadPng } from './imageHost'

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
  it('按 EasyImages 的表单格式提交 image + token', async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        captured.push({ url, init })
        return jsonResponse({
          result: 'success',
          code: 200,
          url: 'https://pic.mxpy.cn/i/a.png',
          thumb: 'https://pic.mxpy.cn/t.png',
          del: 'https://pic.mxpy.cn/d.png',
        })
      }),
    )

    const result = await uploadPng('token-1', bytes, 'wall.png')
    expect(result).toEqual({
      url: 'https://pic.mxpy.cn/i/a.png',
      thumb: 'https://pic.mxpy.cn/t.png',
      deleteUrl: 'https://pic.mxpy.cn/d.png',
    })

    expect(captured[0]?.url).toBe('https://pic.mxpy.cn/api/index.php')
    const form = captured[0]?.init?.body as FormData
    expect(form.get('token')).toBe('token-1')
    expect((form.get('image') as File).name).toBe('wall.png')
  })

  it('result 不是 success 时抛错并带上图床的说明', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ result: 'failed', code: 205, message: '不允许的类型' })),
    )
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow('图床上传失败：不允许的类型')
  })

  it('返回非 JSON 且不是临时故障时直接抛错', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>bad request</html>', { status: 400 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow(
      '图床返回了无法解析的内容（HTTP 400）',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('522 时重试，后续成功后正常返回', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('<html>522</html>', { status: 522 }))
      .mockResolvedValueOnce(
        jsonResponse({ result: 'success', url: 'https://pic.mxpy.cn/i/ok.png' }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadPng('t', bytes, 'w.png')).resolves.toMatchObject({
      url: 'https://pic.mxpy.cn/i/ok.png',
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('连续 522 后给出明确提示', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>522</html>', { status: 522 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow(
      '图床暂时不可用（HTTP 522），请重试',
    )
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('网络异常重试三次后提示稍后重试', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('boom')
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow('无法连接图床，请稍后重试')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
