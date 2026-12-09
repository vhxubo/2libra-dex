import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Avatar } from './Avatar'

describe('Avatar', () => {
  it('有头像地址时渲染 img', () => {
    render(<Avatar src="https://r2.2libra.com/avatars/a.webp" seed="alice" alt="alice 的头像" />)
    const img = screen.getByRole('img', { name: 'alice 的头像' })
    expect(img).toHaveAttribute('src', 'https://r2.2libra.com/avatars/a.webp')
  })

  it('头像为空时渲染 jdenticon 默认头像', () => {
    const { container } = render(<Avatar src={null} seed="alice" />)
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg?.querySelector('path')).not.toBeNull()
  })

  it('头像加载失败时退回默认头像', () => {
    const { container } = render(<Avatar src="https://example.com/broken.webp" seed="alice" />)
    fireEvent.error(container.querySelector('img') as HTMLImageElement)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('pro 为真时叠加官方 Pro 徽标', () => {
    const { container } = render(<Avatar src={null} seed="alice" pro className="size-8" />)
    const badge = screen.getByLabelText('2Libra Pro')
    expect(badge).toHaveAttribute('title', '2Libra Pro')
    const badgeImg = badge.querySelector('img')
    expect(badgeImg).toHaveAttribute('src', 'https://r2.2libra.com/site/pro.png')
    // 徽标挂在头像右下角，约 1/3 大小，不裁掉头像本体
    expect(badge.className).toContain('-bottom-[0.1rem]')
    expect(badge.className).toContain('size-1/3')
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('pro 为空时不渲染徽标', () => {
    render(<Avatar src={null} seed="alice" />)
    expect(screen.queryByLabelText('2Libra Pro')).toBeNull()
  })

  it('默认头像随 seed 变化，同一 seed 稳定', () => {
    const first = render(<Avatar src={null} seed="alice" />).container.innerHTML
    const again = render(<Avatar src={null} seed="alice" />).container.innerHTML
    const other = render(<Avatar src={null} seed="bob" />).container.innerHTML
    expect(first).toBe(again)
    expect(first).not.toBe(other)
  })
})
