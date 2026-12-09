/**
 * GitHub 内容接口：把生成好的 SVG 与元数据提交到独立仓库。
 *
 * 用 contents API 而不是 Git Data API：一次生成只写两个文件，contents API 各一条 PUT 就够，
 * 不需要建 blob/tree/commit 再挪 ref。已存在的文件必须先拿到 sha 才能覆盖，
 * 这正是「同一用户名 + 域名重复生成 = 原地更新」的实现方式。
 */
import { encodeBase64Utf8 } from './base64'
import type { SponsorWallConfig } from './config'

const API = 'https://api.github.com'

/** GitHub 调用失败；status 为 0 表示网络层失败。 */
export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message)
  }
}

function headers(config: SponsorWallConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': '2libra-dex-sponsor-wall',
    'Content-Type': 'application/json',
  }
}

function describe(status: number, fallback?: string): string {
  if (status === 401) return 'GitHub 令牌无效或已过期'
  if (status === 403) return 'GitHub 令牌没有写入该仓库的权限'
  if (status === 404) return 'GitHub 仓库或分支不存在'
  if (status === 409) return 'GitHub 仓库内容冲突，请稍后重试'
  if (status === 422) return 'GitHub 拒绝了提交内容'
  return fallback ?? `GitHub 请求失败（HTTP ${status}）`
}

async function request(
  config: SponsorWallConfig,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  try {
    return await fetch(`${API}${path}`, { ...init, headers: headers(config) })
  } catch {
    throw new GitHubError('无法连接 GitHub API')
  }
}

/** 读取已有文件的 sha；文件不存在（404）返回 null。 */
async function readSha(config: SponsorWallConfig, path: string): Promise<string | null> {
  const response = await request(
    config,
    `/repos/${config.repo}/contents/${path}?ref=${encodeURIComponent(config.branch)}`,
  )
  if (response.status === 404) return null
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null
    throw new GitHubError(describe(response.status, payload?.message), response.status)
  }
  const payload = (await response.json().catch(() => null)) as { sha?: unknown } | null
  return typeof payload?.sha === 'string' ? payload.sha : null
}

/** 写入（或覆盖）一个文本文件，返回本次提交的 commit SHA。 */
export async function putFile(
  config: SponsorWallConfig,
  path: string,
  content: string,
  message: string,
): Promise<string | null> {
  const sha = await readSha(config, path)
  const body: Record<string, unknown> = {
    message,
    content: encodeBase64Utf8(content),
    branch: config.branch,
  }
  if (sha !== null) body.sha = sha

  const response = await request(config, `/repos/${config.repo}/contents/${path}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null
    throw new GitHubError(describe(response.status, payload?.message), response.status)
  }
  const payload = (await response.json().catch(() => null)) as { commit?: { sha?: unknown } } | null
  return typeof payload?.commit?.sha === 'string' ? payload.commit.sha : null
}

export interface WallFile {
  path: string
  content: string
}

/**
 * 依次提交多个文件（串行：同一分支并发 PUT 容易撞 409），返回最后一个 commit SHA。
 */
export async function commitFiles(
  config: SponsorWallConfig,
  files: WallFile[],
  message: string,
): Promise<string | null> {
  let commit: string | null = null
  for (const file of files) {
    commit = await putFile(config, file.path, file.content, message)
  }
  return commit
}

/** 读取仓库里的文本文件；不存在返回 null。 */
export async function readFileText(
  config: SponsorWallConfig,
  path: string,
): Promise<string | null> {
  const response = await request(
    config,
    `/repos/${config.repo}/contents/${path}?ref=${encodeURIComponent(config.branch)}`,
  )
  if (response.status === 404) return null
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null
    throw new GitHubError(describe(response.status, payload?.message), response.status)
  }
  const payload = (await response.json().catch(() => null)) as {
    content?: unknown
    encoding?: unknown
  } | null
  if (typeof payload?.content !== 'string' || payload.encoding !== 'base64') return null
  const base64 = payload.content.replace(/\n/g, '')
  try {
    const binary = atob(base64)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

/** 列出某个用户名下已经生成过的域名目录；目录不存在返回空数组。 */
export async function listWallDomains(
  config: SponsorWallConfig,
  username: string,
): Promise<string[]> {
  const response = await request(
    config,
    `/repos/${config.repo}/contents/sponsors/${username}?ref=${encodeURIComponent(config.branch)}`,
  )
  if (response.status === 404) return []
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null
    throw new GitHubError(describe(response.status, payload?.message), response.status)
  }
  const payload = (await response.json().catch(() => null)) as unknown
  if (!Array.isArray(payload)) return []
  return payload
    .filter(
      (entry): entry is { name: string; type: string } =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { name?: unknown }).name === 'string' &&
        (entry as { type?: unknown }).type === 'dir',
    )
    .map((entry) => entry.name)
    .sort()
}
