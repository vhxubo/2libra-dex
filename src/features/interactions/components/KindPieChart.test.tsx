import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { KIND_BREAKDOWN_LABELS } from '@/features/economy/format'
import { KindPieChart } from './KindPieChart'

const props = {
  title: '去向构成',
  total: 820,
  metric: 'coins' as const,
  labels: KIND_BREAKDOWN_LABELS,
  unit: '笔',
}

describe('KindPieChart', () => {
  it('按主指标从大到小画扇区，图例给出笔数、金币与占比', () => {
    const { container } = render(
      <KindPieChart
        {...props}
        items={[
          { kind: 'comment', count: 4, coins: 220 },
          { kind: 'post', count: 8, coins: 600 },
        ]}
      />,
    )

    expect(screen.getByRole('heading', { name: '去向构成' })).toBeInTheDocument()
    // 中心显示构成合计（打赏按金币）
    expect(screen.getByText('820')).toBeInTheDocument()
    expect(screen.getByText('金币')).toBeInTheDocument()

    // 图例按金币降序：帖子打赏在前
    const labels = screen.getAllByText(/打赏$/)
    expect(labels.map((node) => node.textContent)).toEqual(['帖子打赏', '评论打赏'])
    expect(screen.getByText('8 笔 · 600 金币')).toBeInTheDocument()
    expect(screen.getByText('4 笔 · 220 金币')).toBeInTheDocument()
    expect(screen.getByText('73%')).toBeInTheDocument()
    expect(screen.getByText('27%')).toBeInTheDocument()

    // Recharts 真的画出了饼图
    expect(container.querySelector('svg.recharts-surface')).not.toBeNull()
  })

  it('没有构成数据时不渲染区块', () => {
    const { container } = render(<KindPieChart {...props} items={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
