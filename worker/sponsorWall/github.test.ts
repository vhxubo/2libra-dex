// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SponsorWallConfig } from './config'
import { encodeBase64Utf8 } from './base64'
import { GitHubError, listWallDomains, putFile, readFileText } from './github'

const config: SponsorWallConfig = {
  repo: 'vhxubo/2libra-assets',
  branch: 'main',
  token: 'gh-token',
  cdnBase: 'https://cdn.jsdelivr.net/gh/vhxubo/2libra-assets@main',
  maxPages: 40,
  maxSponsors: 60,
}

/** 测试里解码 base64：Worker 侧没有 Buffer，用 atob + TextDecoder 保持一致。 */
function decodeBase64(value: string): string {
  const binary = atob(value)
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('putFile', () => {
  it('文件不存在时新建，不带 sha', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init })
        if (init?.method === 'PUT') return jsonResponse({ commit: { sha: 'new-commit' } })
        return jsonResponse({ message: 'Not Found' }, 404)
      }),
    )

    const commit = await putFile(config, 'sponsors/a/b/wall.svg', '<svg/>', 'chore: wall')
    expect(commit).toBe('new-commit')
    expect(calls).toHaveLength(2)
    expect(calls[0]?.url).toContain('/contents/sponsors/a/b/wall.svg?ref=main')

    const body = JSON.parse(String(calls[1]?.init?.body)) as Record<string, unknown>
    expect(body.sha).toBeUndefined()
    expect(body.branch).toBe('main')
    expect(body.message).toBe('chore: wall')
    expect(decodeBase64(String(body.content))).toBe('<svg/>')
    expect((calls[1]?.init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer gh-token',
    )
  })

  it('文件已存在时带上 sha 覆盖', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init })
        if (init?.method === 'PUT') return jsonResponse({ commit: { sha: 'updated' } })
        return jsonResponse({ sha: 'existing-sha' })
      }),
    )

    await putFile(config, 'sponsors/a/b/wall.svg', '<svg/>', 'chore: wall')
    const body = JSON.parse(String(calls[1]?.init?.body)) as Record<string, unknown>
    expect(body.sha).toBe('existing-sha')
  })

  it('权限不足时抛出可读错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'PUT'
          ? jsonResponse({ message: 'Resource not accessible by personal access token' }, 403)
          : jsonResponse({ sha: 'sha' }),
      ),
    )

    await expect(putFile(config, 'x.svg', '<svg/>', 'm')).rejects.toThrow(GitHubError)
    await expect(putFile(config, 'x.svg', '<svg/>', 'm')).rejects.toThrow(
      'GitHub 令牌没有写入该仓库的权限',
    )
  })

  it('网络失败时抛 GitHubError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    await expect(putFile(config, 'x.svg', '<svg/>', 'm')).rejects.toThrow('无法连接 GitHub API')
  })
})

describe('listWallDomains', () => {
  it('只保留目录项', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse([
          { name: 'blog.example.com', type: 'dir' },
          { name: 'notes.md', type: 'file' },
          { name: 'github', type: 'dir' },
        ]),
      ),
    )
    expect(await listWallDomains(config, 'vhxubo')).toEqual(['blog.example.com', 'github'])
  })

  it('目录不存在时返回空数组', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'Not Found' }, 404)),
    )
    expect(await listWallDomains(config, 'nobody')).toEqual([])
  })
})

describe('readFileText', () => {
  it('解码 base64 内容', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ encoding: 'base64', content: encodeBase64Utf8('{"a":1}') }),
      ),
    )
    expect(await readFileText(config, 'meta.json')).toBe('{"a":1}')
  })

  it('文件不存在返回 null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'Not Found' }, 404)),
    )
    expect(await readFileText(config, 'meta.json')).toBeNull()
  })
})
