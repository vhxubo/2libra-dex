/**
 * 周报的「交给 AI 分析」区块：导出原始数据 + 一键复制指示词。
 *
 * 数据一律走 export.ts 的序列化，保持 Worker 返回的原始字段；
 * 指示词走 prompts.ts，复制时可只带指令，也可把完整数据一起带上，
 * 贴给其它 AI 就不必再来回传文件。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Braces, Brain, Check, ClipboardCheck, Copy, Download, Sparkles, WandSparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'
import {
  downloadJsonFile,
  exportFileName,
  REPORT_DATASETS,
  serializeDataset,
  serializeFullReport,
  type ReportDatasetKey,
} from '../export'
import { buildHandoffText, PROMPT_GROUP_LABELS, promptsOfGroup, type PromptGroup } from '../prompts'
import type { UserReport } from '../types'
import { SectionCard, SectionHeading } from './Cards'

type FeedbackState = 'done' | 'fail'

/** 复制 / 下载后的短暂反馈，按按钮 key 记录，互不串台。 */
function useFeedback(resetMs = 1800) {
  const [feedback, setFeedback] = useState<{ key: string; state: FeedbackState } | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  const report = useCallback(
    (key: string, ok: boolean) => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      setFeedback({ key, state: ok ? 'done' : 'fail' })
      timer.current = window.setTimeout(() => setFeedback(null), resetMs)
    },
    [resetMs],
  )

  const stateOf = useCallback(
    (key: string): FeedbackState | null => (feedback?.key === key ? feedback.state : null),
    [feedback],
  )

  return { stateOf, report }
}

function ActionButton({
  label,
  state,
  icon: Icon,
  onClick,
  variant = 'outline',
  className,
}: {
  label: string
  state: FeedbackState | null
  icon: LucideIcon
  onClick: () => void
  variant?: 'outline' | 'default' | 'ghost'
  className?: string
}) {
  const text =
    state === 'done' ? '已复制' : state === 'fail' ? '复制失败' : label
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      className={cn('h-7 gap-1 px-2 text-[11px]', className)}
      onClick={onClick}
      aria-label={text === '已复制' || text === '复制失败' ? `${label}（${text}）` : label}
    >
      {state === 'done' ? <ClipboardCheck className="size-3.5" aria-hidden /> : <Icon className="size-3.5" aria-hidden />}
      {text}
    </Button>
  )
}

/** 下载按钮：浏览器下载没有可查询的结果，失败时只保留按钮原样。 */
function DownloadButton({
  filename,
  content,
}: {
  filename: string
  content: () => string
}) {
  const [downloaded, setDownloaded] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  const handleDownload = () => {
    try {
      downloadJsonFile(filename, content())
      setDownloaded(true)
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setDownloaded(false), 1800)
    } catch {
      // 极端环境（禁用了 Blob URL）不做提示，按钮仍可再次点击。
      setDownloaded(false)
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 gap-1 px-2 text-[11px]"
      onClick={handleDownload}
      aria-label={downloaded ? `下载 ${filename}（已开始）` : `下载 ${filename}`}
    >
      {downloaded ? <Check className="size-3.5" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
      {downloaded ? '已下载' : '下载'}
    </Button>
  )
}

function ExportCard({ report }: { report: UserReport }) {
  const { stateOf, report: reportFeedback } = useFeedback()
  const fullJson = () => serializeFullReport(report)
  const fullKey = 'full-json'

  const copyFull = () => {
    void copyText(fullJson()).then((ok) => reportFeedback(fullKey, ok))
  }

  return (
    <SectionCard
      title="原始数据"
      hint="Worker 抓回来的字段原样导出，未做派生统计"
      icon={Braces}
      action={
        <span className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] tabular-nums text-muted-foreground">
          {report.window.start} — {report.window.end}
        </span>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <DownloadButton filename={exportFileName(report, 'all')} content={fullJson} />
        <ActionButton
          label="复制完整 JSON"
          state={stateOf(fullKey)}
          icon={Copy}
          onClick={copyFull}
        />
        <span className="text-[11px] text-muted-foreground">完整报告 · 含全部数据集与窗口说明</span>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {REPORT_DATASETS.map((dataset) => {
          const key = dataset.key as ReportDatasetKey
          const count = dataset.count(report)
          const copyKey = `dataset:${key}`
          const copy = () => {
            void copyText(serializeDataset(report, key)).then((ok) => reportFeedback(copyKey, ok))
          }
          return (
            <div
              key={key}
              className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-xs font-medium">
                  <span className="truncate">{dataset.label}</span>
                  {count !== null && (
                    <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{count} 条</span>
                  )}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-muted-foreground" title={dataset.hint}>
                  {dataset.hint}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <ActionButton
                  label="复制"
                  state={stateOf(copyKey)}
                  icon={Copy}
                  onClick={copy}
                />
                <DownloadButton
                  filename={exportFileName(report, key)}
                  content={() => serializeDataset(report, key)}
                />
              </div>
            </div>
          )
        })}
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
        单独导出某一类时，文件头同样带上账号、窗口与生成时间；JSON 可直接上传给其它 AI，
        或喂给它做进一步分析。
      </p>
    </SectionCard>
  )
}

function PromptGroupCard({
  group,
  report,
}: {
  group: PromptGroup
  report: UserReport
}) {
  const { stateOf, report: reportFeedback } = useFeedback()
  const meta = PROMPT_GROUP_LABELS[group]
  const Icon = group === 'analysis' ? Brain : WandSparkles

  return (
    <SectionCard title={meta.title} hint={meta.hint} icon={Icon}>
      <ul className="space-y-2.5">
        {promptsOfGroup(group).map((prompt) => {
          const copyKey = `prompt:${prompt.id}`
          const handoffKey = `prompt:${prompt.id}:data`
          return (
            <li
              key={prompt.id}
              className="rounded-xl border border-border bg-muted/20 px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-xs font-medium">{prompt.title}</span>
                <span className="text-[10px] text-muted-foreground">{prompt.hint}</span>
              </div>
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                {prompt.text}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <ActionButton
                  label="复制指示词"
                  state={stateOf(copyKey)}
                  icon={Copy}
                  onClick={() => {
                    void copyText(prompt.text).then((ok) => reportFeedback(copyKey, ok))
                  }}
                />
                <ActionButton
                  label="连数据一起复制"
                  state={stateOf(handoffKey)}
                  icon={Sparkles}
                  variant="default"
                  onClick={() => {
                    void copyText(buildHandoffText(prompt, report)).then((ok) =>
                      reportFeedback(handoffKey, ok),
                    )
                  }}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </SectionCard>
  )
}

export function DataExportSection({ report }: { report: UserReport }) {
  return (
    <section aria-labelledby="report-ai-heading" className="space-y-4">
      <SectionHeading
        id="report-ai-heading"
        title="交给 AI 分析"
        hint="导出原始数据，或复制现成指示词接着往下看"
        icon={Braces}
      />
      <ExportCard report={report} />
      <div className="grid gap-4 lg:grid-cols-2">
        <PromptGroupCard group="analysis" report={report} />
        <PromptGroupCard group="portrait" report={report} />
      </div>
    </section>
  )
}
