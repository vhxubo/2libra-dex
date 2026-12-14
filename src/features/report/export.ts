/**
 * 周报原始数据导出：把 Worker 抓回来的原始 JSON 原样交给用户。
 *
 * 只做序列化与下载，不复用 derive.ts 的派生口径——发给其它 AI 的应该是
 * 「接口真正返回了什么」，由对方自己决定怎么解读。完整报告与每个数据集
 * 都能单独导出，文件头带上账号与窗口，脱离页面也能看懂。
 */
import type { UserReport } from './types'

/** 可单独导出的数据集，顺序与页面区块一致。 */
export type ReportDatasetKey =
  | 'profile'
  | 'posts'
  | 'comments'
  | 'notifications'
  | 'transactions'
  | 'badges'
  | 'followers'
  | 'coverage'

export interface DatasetDescriptor {
  key: ReportDatasetKey
  /** 中文名，用于按钮与文件名注释。 */
  label: string
  /** 一句话说明这个数据集里装的是什么。 */
  hint: string
  /** 当前条数（对象型数据集返回 null，由 UI 自行处理）。 */
  count: (report: UserReport) => number | null
}

export const REPORT_DATASETS: readonly DatasetDescriptor[] = [
  { key: 'profile', label: '账号资料', hint: '等级、粉丝数、佩戴徽章等快照', count: () => null },
  { key: 'posts', label: '我的帖子', hint: '标题、正文、字数与回复数', count: (r) => r.posts.length },
  { key: 'comments', label: '我的评论', hint: '评论时间、字数与落点', count: (r) => r.comments.length },
  {
    key: 'notifications',
    label: '收到的通知',
    hint: '回复、@、表态、关注、打赏与升级',
    count: (r) => r.notifications.length,
  },
  {
    key: 'transactions',
    label: '金币流水',
    hint: '收支、原因、评论文本与折扣',
    count: (r) => r.transactions.length,
  },
  { key: 'badges', label: '徽章', hint: '已获得徽章与达成时间', count: (r) => r.badges.length },
  {
    key: 'followers',
    label: '粉丝名单',
    hint: '关注日期与是否回关',
    count: (r) => r.followers.length,
  },
  {
    key: 'coverage',
    label: '覆盖情况',
    hint: '每类数据扫了多少、是否截断',
    count: () => null,
  },
]

/** 数据集的原始值：不做任何过滤或重排，保持 Worker 返回的样子。 */
export function datasetValue(report: UserReport, key: ReportDatasetKey): unknown {
  return report[key]
}

/**
 * 写进导出文件的指示词。只取结构里需要的三列，和 prompts.ts 的 ReportPrompt
 * 结构兼容（那边多一个 id），这里不反向依赖 prompts.ts，免得两个模块互相引用。
 */
export interface ExportPrompt {
  group: string
  title: string
  text: string
}

export interface ExportOptions {
  /** 要随数据一起写进文件的指示词；不传 / 空数组表示只导出原始数据。 */
  prompts?: readonly ExportPrompt[]
}

/** 文件名安全化：用户名里可能有 / 之类字符，不能带进文件名。 */
function fileSafe(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned === '' ? 'user' : cleaned
}

/** 完整报告或单个数据集的下载文件名。带指示词时文件名也标出来。 */
export function exportFileName(
  report: UserReport,
  key: ReportDatasetKey | 'all',
  withPrompts = false,
): string {
  const name = fileSafe(report.username)
  const end = /^\d{4}-\d{2}-\d{2}$/.test(report.window.end) ? report.window.end : 'report'
  return `2libra-weekly-${name}-${end}-${key}${withPrompts ? '-with-prompts' : ''}.json`
}

/** 每个 JSON 文件自带一小段说明，贴给 AI 时对方能直接看懂口径。 */
function envelope(
  report: UserReport,
  dataset: ReportDatasetKey | 'all',
  options: ExportOptions = {},
): Record<string, unknown> {
  const prompts = options.prompts ?? []
  return {
    source: '2libra-dex /report',
    username: report.username,
    window: report.window,
    generatedAt: report.generatedAt,
    exportedAt: new Date().toISOString(),
    dataset,
    note:
      '原始数据，未做任何派生统计；时间为原始接口值（UTC 或带时区），窗口按东八区自然日，不含今天。',
    ...(prompts.length > 0 && {
      instructions: {
        usage: '下面的 prompts 是给 AI 的分析指令，data / report 才是原始数据；先读指令再分析数据。',
        prompts: prompts.map((prompt) => ({
          group: prompt.group,
          title: prompt.title,
          instruction: prompt.text,
        })),
      },
    }),
  }
}

/** 完整报告序列化。 */
export function serializeFullReport(report: UserReport, options: ExportOptions = {}): string {
  return JSON.stringify({ ...envelope(report, 'all', options), report }, null, 2)
}

/** 单个数据集序列化。 */
export function serializeDataset(
  report: UserReport,
  key: ReportDatasetKey,
  options: ExportOptions = {},
): string {
  return JSON.stringify(
    { ...envelope(report, key, options), data: datasetValue(report, key) },
    null,
    2,
  )
}

/** 触发浏览器下载；调用方负责在 need 时先序列化。 */
export function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  // 浏览器在 click 后即开始读取 blob，此时回收即可；保留一个宏任务更稳妥。
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
