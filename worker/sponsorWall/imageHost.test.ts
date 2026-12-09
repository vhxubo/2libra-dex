// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ImageHostError, uploadPng } from './imageHost'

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

  it('返回非 JSON 时抛错', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>502</html>', { status: 502 })),
    )
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toBeInstanceOf(ImageHostError)
  })

  it('网络异常提示稍后重试', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('boom')
      }),
    )
    await expect(uploadPng('t', bytes, 'w.png')).rejects.toThrow('无法连接图床，请稍后重试')
  })
})
