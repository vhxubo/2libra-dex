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

const createObjectURL = vi.fn(() => 'blob:mock')
const revokeObjectURL = vi.fn()

beforeEach(() => {
  vi.mocked(copyText).mockClear()
  createObjectURL.mockClear()
  revokeObjectURL.mockClear()
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL,
    revokeObjectURL,
  })
})

describe('DataExportSection', () => {
  it('展示原始数据导出与两组指示词', () => {
    render(<DataExportSection report={report} />)

    expect(screen.getByRole('heading', { name: '交给 AI 分析' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '原始数据' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '数据分析' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '俏皮画像' })).toBeInTheDocument()
    expect(screen.getByText('我的帖子')).toBeInTheDocument()
    expect(screen.getByText('1 条')).toBeInTheDocument()
    expect(screen.getAllByText('连数据一起复制').length).toBeGreaterThan(0)
  })

  it('复制完整 JSON 按钮写入完整报告', async () => {
    render(<DataExportSection report={report} />)

    fireEvent.click(screen.getByRole('button', { name: '复制完整 JSON' }))
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(1))
    const copied = vi.mocked(copyText).mock.calls[0][0]
    expect(copied).toContain('"dataset": "all"')
    expect(copied).toContain('正文内容')
    expect(screen.getAllByText(/已复制/).length).toBeGreaterThan(0)
  })

  it('单数据集复制只包含该数据集', async () => {
    render(<DataExportSection report={report} />)

    // 「我的帖子」那一行的复制按钮
    const row = screen.getByText('我的帖子').closest('div.rounded-xl')
    expect(row).not.toBeNull()
    const copyButton = Array.from(row!.querySelectorAll('button')).find(
      (button) => button.getAttribute('aria-label') === '复制',
    )
    expect(copyButton).toBeDefined()
    fireEvent.click(copyButton!)
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(1))
    const copied = vi.mocked(copyText).mock.calls[0][0]
    expect(copied).toContain('"dataset": "posts"')
    expect(copied).not.toContain('"dataset": "all"')
  })

  it('「连数据一起复制」把指示词与原始数据拼在一起', async () => {
    render(<DataExportSection report={report} />)

    const buttons = screen.getAllByRole('button', { name: '连数据一起复制' })
    fireEvent.click(buttons[0])
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(1))
    const copied = vi.mocked(copyText).mock.calls[0][0]
    expect(copied).toContain('你是我的创作教练')
    expect(copied).toContain('```json')
    expect(copied).toContain('"dataset": "all"')
  })

  it('下载按钮触发浏览器下载，文件名带账号与窗口', () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<DataExportSection report={report} />)

    const all = screen.getByRole('button', { name: /下载 2libra-weekly-jimmy-2026-12-10-all\.json/ })
    fireEvent.click(all)

    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(click).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /已开始/ })).toBeInTheDocument()
    click.mockRestore()
  })
})
