/**
 * 正文词云：把窗口内的帖子正文与金币流水评论画成词云。
 *
 * 文本来源只有周报已经抓到的 `posts[].content` 与 `transactions[].commentText`，
 * 不额外抓帖子评论。布局用固定随机种子，切窗口时不会乱跳。
 */
import { useMemo } from 'react'
import { Wordcloud } from '@visx/wordcloud'
import { Cloud } from 'lucide-react'
import type { ReportView } from '../derive'
import { buildWordCloud } from '../wordCloud'
import type { UserReport } from '../types'
import { EmptyHint, SectionCard, SectionHeading } from './Cards'

const CLOUD_WIDTH = 680
const CLOUD_HEIGHT = 280
const CLOUD_FONT =
  'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
/** 颜色沿用图表主题变量，深浅色模式自动跟随。 */
const CLOUD_COLORS = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-5)',
  'var(--color-chart-6)',
]

/** 固定种子：同一份数据每次渲染布局一致，不会因重渲染乱跳。 */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function WordCloudSection({
  view,
  report,
}: {
  view: ReportView
  report: UserReport
}) {
  const cloud = useMemo(() => buildWordCloud(report, view.range), [report, view.range])

  return (
    <section aria-labelledby="report-words-heading" className="space-y-4">
      <SectionHeading
        id="report-words-heading"
        title="正文词云"
        hint="这窗口里写得最多的词"
        icon={Cloud}
        action={
          <span className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] tabular-nums text-muted-foreground">
            {cloud.sources.posts} 篇正文 · {cloud.sources.transactions} 条流水评论
          </span>
        }
      />
      <SectionCard
        title="高频词"
        hint="字号按出现次数；只取我的帖子正文与金币流水里的评论"
        icon={Cloud}
      >
        {cloud.words.length === 0 ? (
          <EmptyHint>这段时间没有可用于词云的正文或流水评论文本。</EmptyHint>
        ) : (
          <svg
            viewBox={`0 0 ${CLOUD_WIDTH} ${CLOUD_HEIGHT}`}
            className="h-auto w-full"
            role="img"
            aria-label={`正文词云，共 ${cloud.unique} 个不同的词，最大词频 ${cloud.words[0]?.count ?? 0}`}
          >
            <Wordcloud
              words={cloud.words}
              width={CLOUD_WIDTH}
              height={CLOUD_HEIGHT}
              font={CLOUD_FONT}
              fontSize={(word) => word.size}
              rotate={0}
              padding={2}
              random={seededRandom(20261211)}
            >
              {(words) =>
                words.map((word, index) => (
                  <text
                    key={word.text ?? String(index)}
                    textAnchor="middle"
                    transform={`translate(${word.x ?? CLOUD_WIDTH / 2}, ${word.y ?? CLOUD_HEIGHT / 2}) rotate(${word.rotate ?? 0})`}
                    fontSize={word.size ?? 14}
                    fontWeight={600}
                    fill={CLOUD_COLORS[index % CLOUD_COLORS.length]}
                  >
                    {word.text}
                  </text>
                ))
              }
            </Wordcloud>
          </svg>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          文本来自帖子本身的正文和金币流水附带的评论，不会去逐帖读取评论正文。切换上方的统计窗口只重算词频，不额外发请求。
        </p>
      </SectionCard>
    </section>
  )
}
