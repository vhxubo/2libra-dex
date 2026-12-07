import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { CHANGELOG_DAY_COUNT, LATEST_UPDATED_AT } from './data'
import ChangelogPage from './ChangelogPage'

function renderPage() {
  return render(
    <MemoryRouter>
      <ChangelogPage />
    </MemoryRouter>,
  )
}

describe('更新记录页面', () => {
  it('按日期展示每天的更新，不展示版本号', () => {
    renderPage()

    expect(screen.getByRole('heading', { level: 1, name: '更新记录' })).toBeInTheDocument()
    expect(screen.getAllByText(LATEST_UPDATED_AT).length).toBeGreaterThan(0)
    expect(screen.getByText(new RegExp(`共 ${CHANGELOG_DAY_COUNT} 天更新`))).toBeInTheDocument()
    expect(screen.getAllByText('数据更新').length).toBeGreaterThan(0)
    expect(
      screen.getByRole('heading', { level: 2, name: '徽章与潘多拉事件数据更新' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: '更新记录与按日期发布' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '首次发布' })).toBeInTheDocument()
    expect(screen.queryByText(/v\d+\.\d+\.\d+/)).not.toBeInTheDocument()
  })

  it('提供返回徽章图鉴的链接', () => {
    renderPage()

    expect(screen.getByRole('link', { name: '徽章图鉴' })).toHaveAttribute('href', '/badges')
  })
})
