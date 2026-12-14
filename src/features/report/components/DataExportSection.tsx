/**
 * 周报的「交给 AI 分析」区块：导出全部原始数据 + 复制一条通用指示词。
 *
 * 数据很长，不塞进剪贴板，一律走文件下载。剪贴板只留短文本，方便直接
 * 粘贴到其它 AI 的对话框里。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Braces, Check, ClipboardCheck, Copy, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/clipboard'
import {
  downloadJsonFile,
  exportFileName,
  serializeFullReport,
} from '../export'
import { REPORT_PROMPTS } from '../prompts'
import type { UserReport } from '../types'
import { SectionCard, SectionHeading } from './Cards'

type FeedbackState = 'done' | 'fail'

/** 复制后的短暂反馈，按按钮 key 记录，互不串台。 */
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

function CopyPromptButton({
  label,
  text,
  state,
  onCopied,
}: {
  label: string
  text: string
  state: FeedbackState | null
  onCopied: (ok: boolean) => void
}) {
  const shown = state === 'done' ? '已复制' : state === 'fail' ? '复制失败' : label
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 gap-1 px-2 text-[11px]"
      onClick={() => {
        void copyText(text).then(onCopied)
      }}
      aria-label={state === null ? label : `${label}（${shown}）`}
    >
      {state === 'done' ? (
        <ClipboardCheck className="size-3.5" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {shown}
    </Button>
  )
}

/** 下载按钮：浏览器下载没有可查询的结果，失败时只保留按钮原样。 */
function DownloadButton({
  filename,
  content,
  label = '下载',
}: {
  filename: string
  content: () => string
  label?: string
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
      aria-label={downloaded ? `${label}（已开始）` : label}
      title={filename}
    >
      {downloaded ? <Check className="size-3.5" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
      {downloaded ? '已下载' : label}
    </Button>
  )
}

function ExportCard({ report }: { report: UserReport }) {
  const fullJson = () => serializeFullReport(report)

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
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <DownloadButton
          filename={exportFileName(report, 'all', false)}
          content={fullJson}
          label="导出全部数据"
        />
        <span className="text-[11px] text-muted-foreground">JSON 文件包含完整报告、全部数据集与窗口说明</span>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
        数据通常很长，剪贴板贴到其它 AI 容易被截断，因此用文件交接。
      </p>
    </SectionCard>
  )
}

function PromptCard() {
  const { stateOf, report: reportFeedback } = useFeedback()
  const prompt = REPORT_PROMPTS[0]
  const copyKey = `prompt:${prompt.id}`

  return (
    <SectionCard title="通用指示词" hint="复制后贴到 AI，再上传上面的 JSON 文件" icon={Copy}>
      <div className="rounded-xl border border-border bg-muted/20 px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium">{prompt.title}</p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">{prompt.hint}</p>
          </div>
          <CopyPromptButton
            label="复制指示词"
            text={prompt.text}
            state={stateOf(copyKey)}
            onCopied={(ok) => reportFeedback(copyKey, ok)}
          />
        </div>
        <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">{prompt.text}</p>
      </div>
    </SectionCard>
  )
}

export function DataExportSection({ report }: { report: UserReport }) {
  return (
    <section aria-labelledby="report-ai-heading" className="space-y-4">
      <SectionHeading
        id="report-ai-heading"
        title="交给 AI 分析"
        hint="导出全部数据，再复制一条指示词交给 AI"
        icon={Braces}
      />
      <ExportCard report={report} />
      <PromptCard />
    </section>
  )
}
