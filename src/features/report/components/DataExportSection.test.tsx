import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { copyText } from '@/lib/clipboard'
import { DataExportSection } from './DataExportSection'
import type { UserReport } from '../types'

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))

const report: UserReport = {
  username: 'jimmy',
  generatedAt: '2026-12-11T02:00:00.000Z',
  window: { start: '2026-12-04', end: '2026-12-10', days: 7 },
  profile: {
    username: 'jimmy',
    displayName: null,
    avatarUrl: null,
    level: 5,
    isPro: false,
    followerCount: 10,
    followingCount: 3,
    postCount: 1,
    commentCount: 1,
    homeView: 100,
    equippedBadges: [],
  },
  posts: [
    {
      shortId: 'p1',
      title: '帖子一',
      nodeName: null,
      nodeSlug: null,
      createdAt: '2026-12-09T10:00:00+08:00',
      words: 100,
      content: '正文内容',
      commentCount: 3,
      path: '/post/work/p1',
    },
  ],
  comments: [],
  notifications: [],
  transactions: [],
  badges: [],
  followers: [],
  errors: [],
  coverage: {
    notifications: { scanned: 0, truncated: false, error: null },
    coins: { scanned: 0, truncated: false, error: null },
    posts: { scanned: 1, truncated: false, error: null },
    comments: { scanned: 0, truncated: false, error: null },
    followers: { scanned: 0, truncated: false, error: null },
  },
}

let blobContent = ''
const createObjectURL = vi.fn((blob: Blob) => {
  void blob.text().then((text) => {
    blobContent = text
  })
  return 'blob:mock'
})
const revokeObjectURL = vi.fn()

beforeEach(() => {
  vi.mocked(copyText).mockClear()
  createObjectURL.mockClear()
  revokeObjectURL.mockClear()
  blobContent = ''
  vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL })
})

describe('DataExportSection', () => {
  it('展示完整数据导出与单条指示词复制入口', () => {
    render(<DataExportSection report={report} />)

    expect(screen.getByRole('heading', { name: '交给 AI 分析' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '原始数据' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '通用指示词' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制指示词' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /导出全部数据/ })).toBeInTheDocument()
    expect(screen.queryByText('数据分析')).not.toBeInTheDocument()
    expect(screen.queryByText('俏皮画像')).not.toBeInTheDocument()
  })

  it('导出全部数据且不携带指示词', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<DataExportSection report={report} />)

    fireEvent.click(screen.getByRole('button', { name: /导出全部数据/ }))
    await waitFor(() => expect(blobContent).not.toBe(''))
    expect(blobContent).toContain('"dataset": "all"')
    expect(blobContent).toContain('正文内容')
    expect(blobContent).not.toContain('"instructions"')
    click.mockRestore()
  })

  it('复制指示词只写短文本，不含原始数据', async () => {
    render(<DataExportSection report={report} />)

    fireEvent.click(screen.getByRole('button', { name: '复制指示词' }))
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(1))
    const copied = vi.mocked(copyText).mock.calls[0][0]
    expect(copied).toContain('你是我的创作教练')
    expect(copied).not.toContain('```json')
    expect(copied).not.toContain('正文内容')
  })
})