import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GallerySection from './GallerySection'
import type { GalleryData } from './types'

function mockGallery(data: GalleryData | null, fail = false) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (fail) return Promise.reject(new Error('network down'))
      return Response.json(data)
    }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GallerySection', () => {
  it('0 人时给出空态引导，引导成为第一个', async () => {
    mockGallery({ count: 0, walls: [] })
    render(<GallerySection />)
    expect(await screen.findByText('还没有人上传赞助墙')).toBeInTheDocument()
    expect(screen.getByText(/成为第一个/)).toBeInTheDocument()
    expect(screen.queryByText(/人在用赞助墙/)).not.toBeInTheDocument()
  })

  it('突出显示人数，并列出每张墙的链接', async () => {
    mockGallery({
      count: 2,
      walls: [
        {
          username: 'alice',
          thumb: null,
          stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/alice.svg',
          sponsors: 12,
          updatedAt: '2026-12-09 12:00',
        },
        {
          username: 'bob',
          thumb: null,
          stableUrl: 'https://2libra-dex.vhxubo.com/sponsor-wall/image/bob.svg',
          sponsors: 3,
          updatedAt: '2026-12-08 10:00',
        },
      ],
    })
    render(<GallerySection />)
    expect(await screen.findByText(/人在用赞助墙/)).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /alice 的赞助墙/ })).toHaveAttribute(
      'href',
      'https://2libra-dex.vhxubo.com/sponsor-wall/image/alice.svg',
    )
    expect(screen.getByText('12 位 · 12-09')).toBeInTheDocument()
  })

  it('人数多于展示数时说明只展示最近几张', async () => {
    const walls = Array.from({ length: 15 }, (_, index) => ({
      username: `user${index}`,
      thumb: null,
      stableUrl: `https://example.com/${index}.svg`,
      sponsors: index,
      updatedAt: '2026-12-09 12:00',
    }))
    mockGallery({ count: 15, walls })
    render(<GallerySection />)
    expect(await screen.findByText(/展示最近 12 张/)).toBeInTheDocument()
    expect(screen.getAllByRole('link')).toHaveLength(12)
  })

  it('接口失败时降级为空态，不抛出错误', async () => {
    mockGallery(null, true)
    render(<GallerySection />)
    await waitFor(() => {
      expect(screen.getByText('还没有人上传赞助墙')).toBeInTheDocument()
    })
  })
})
