import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode,
  Frame,
  ImageDown,
  Loader2,
  LogIn,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthContext'
import { copyText } from '@/lib/clipboard'
import GallerySection from './GallerySection'
import { cn } from '@/lib/utils'
import {
  describeCause,
  fetchFeatureConfig,
  fetchMyWall,
  generateWallStream,
  publishWall,
  WallApiError,
} from './api'
import { saveBlob, saveSvg, svgToPngBlob } from './download'
import { notifyUploadFailure, notifyUploadSuccess } from './uploadNotice'
import type {
  SavedWall,
  SponsorWallFeatureConfig,
  WallPreview,
  WallPublish,
  WallStage,
} from './types'

/** PNG 导出倍率：800 → 1600px 宽，贴公众号 / 知乎也够清楚。 */
const PNG_SCALE = 2

type Phase = 'idle' | 'generating' | 'uploading'

function formatCoins(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value)
}

function markdownImage(url: string): string {
  return `![2libra 赞助者墙](${url})`
}

/**
 * 展示用缓存版本号：图床地址每次上传都不同，拿它算个短哈希。
 * 稳定地址的响应带 `max-age=60`，重新上传后浏览器可能还在用旧缓存，
 * 加一个只在展示时生效的 `?v=` 就能立刻看到新图（复制出去仍是干净的稳定地址）。
 */
function cacheBustTag(publish: WallPublish): string {
  let hash = 0
  for (let index = 0; index < publish.url.length; index += 1) {
    hash = (Math.imul(hash, 31) + publish.url.charCodeAt(index)) | 0
  }
  return Math.abs(hash).toString(36)
}

function imageMarkup(url: string, width: number, themed: boolean): string {
  const image = `<img src="${themed ? `${url}?theme=light` : url}" alt="2libra 赞助者墙" width="${width}" />`
  if (!themed) return image
  return `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="${url}?theme=dark" />
  <source media="(prefers-color-scheme: light)" srcset="${url}?theme=light" />
  ${image}
</picture>`
}

/** PNG Blob → base64（去掉 data URL 前缀），交给 Worker 转存 2libra 图床。 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const index = result.indexOf(',')
      if (index === -1) reject(new Error('图片编码失败'))
      else resolve(result.slice(index + 1))
    }
    reader.onerror = () => reject(new Error('图片编码失败'))
    reader.readAsDataURL(blob)
  })
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 gap-1.5 rounded-lg"
      onClick={() => {
        void copyText(value).then((ok) => {
          if (!ok) return
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1600)
        })
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied ? '已复制' : label}
    </Button>
  )
}

/** 三段进度对应的展示文案，顺序与服务端回传一致。 */
const PROGRESS_STEPS: Array<{ stage: WallStage; label: string }> = [
  { stage: 'scan', label: '扫描打赏通知' },
  { stage: 'avatars', label: '加载头像' },
  { stage: 'render', label: '渲染图片' },
]

/** 流式生成的三阶段指示：当前阶段转圈，已完成打勾，未开始置灰。 */
function ProgressSteps({ current }: { current: WallStage | null }) {
  // 首帧还没收到服务端事件时，先按第一段进行中显示，避免出现「三段全灰」的空窗
  const found = current === null ? -1 : PROGRESS_STEPS.findIndex((s) => s.stage === current)
  const currentIndex = found === -1 ? 0 : found
  return (
    <ol role="status" className="flex flex-col gap-2 text-xs">
      {PROGRESS_STEPS.map((step, index) => {
        const done = index < currentIndex
        const active = index === currentIndex
        return (
          <li
            key={step.stage}
            aria-current={active ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-lg border px-3 py-2',
              active
                ? 'border-primary/40 bg-accent text-accent-foreground'
                : done
                  ? 'border-border bg-muted/30 text-muted-foreground'
                  : 'border-border bg-card text-muted-foreground/60',
            )}
          >
            <span className="flex size-5 shrink-0 items-center justify-center">
              {done ? (
                <Check className="size-4" aria-hidden />
              ) : active ? (
                <Loader2
                  className="size-4 animate-spin motion-reduce:animate-none"
                  aria-hidden
                />
              ) : (
                <span className="size-1.5 rounded-full bg-current" aria-hidden />
              )}
            </span>
            <span>{step.label}</span>
            {active && <span className="ms-auto text-[10px]">进行中…</span>}
            {done && <span className="ms-auto text-[10px]">完成</span>}
          </li>
        )
      })}
    </ol>
  )
}

export default function SponsorWallPage() {
  const { status, user, loginAvailable, login } = useAuth()
  const [feature, setFeature] = useState<SponsorWallFeatureConfig | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  /** 流式生成当前处于哪一段；null 表示还没开始或已结束。 */
  const [progress, setProgress] = useState<WallStage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorDetail, setErrorDetail] = useState<string | null>(null)
  const [needsAuthorization, setNeedsAuthorization] = useState(false)
  const [wall, setWall] = useState<WallPreview | null>(null)
  /** 服务端记录里已有的那张；页面加载就拿来展示。 */
  const [saved, setSaved] = useState<SavedWall | null>(null)
  /** 本次会话刚上传的结果，优先于旧记录展示。 */
  const [published, setPublished] = useState<WallPublish | null>(null)
  /**
   * 已经上传成功的那一版预览。
   * 用对象引用判断「链接是不是指向当前这张」：重新生成成功才会换成新对象，
   * 生成失败时旧对象原样留着，也就不会把一张其实已经上传的图误标成上一版。
   */
  const [uploadedWall, setUploadedWall] = useState<WallPreview | null>(null)
  const [previewReady, setPreviewReady] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const resultRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchFeatureConfig()
      .then((next) => {
        if (!cancelled) setFeature(next)
      })
      .catch(() => {
        if (cancelled) return
        setFeature({
          enabled: false,
          uploadEnabled: false,
          width: 800,
          maxSponsors: 60,
          pageUrl: '',
        })
      })
    return () => {
      cancelled = true
    }
  }, [])

  // 登录后先把服务端记录的旧墙拉回来；没有再走空态，不必每次重新生成
  useEffect(() => {
    if (status !== 'authenticated') return
    let cancelled = false
    void fetchMyWall()
      .then((next) => {
        if (cancelled) return
        setSaved(next)
        setPublished(null)
        setWall(null)
        setUploadedWall(null)
        setPreviewReady(false)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [status, user?.username])

  // 手机上新结果在按钮下方，生成完直接带过去
  useEffect(() => {
    if (wall === null || window.innerWidth >= 1024) return
    resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [wall])

  // 预览是服务端直出的 SVG（头像已内联），换图后等 <img> 的 onLoad 再放开操作
  const objectUrl = useMemo(
    () =>
      wall === null ? null : URL.createObjectURL(new Blob([wall.svg], { type: 'image/svg+xml' })),
    [wall],
  )
  useEffect(
    () => () => {
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl)
    },
    [objectUrl],
  )

  const generate = useCallback(async () => {
    setPhase('generating')
    setProgress(null)
    setError(null)
    setErrorDetail(null)
    setNeedsAuthorization(false)
    setDownloadError(null)
    setPreviewReady(false)
    try {
      // 旧链接先留着：等新图真的生成出来，才会因为换了预览对象而提示「指向上一版」
      setWall(await generateWallStream(setProgress))
    } catch (cause) {
      if (cause instanceof WallApiError) {
        setError(cause.message)
        setErrorDetail(cause.detail ?? null)
        setNeedsAuthorization(
          cause.status === 401 || (cause.status === 403 && cause.code === 'insufficient_scope'),
        )
      } else {
        setError('生成失败，请检查网络后重试')
      }
    } finally {
      setPhase('idle')
      setProgress(null)
    }
  }, [])

  /** 上传走 2libra 图床：浏览器栅格化浅/深两张 PNG，稳定地址再把它们包成单链主题图。 */
  const upload = useCallback(async () => {
    if (wall === null) return
    setPhase('uploading')
    setError(null)
    setErrorDetail(null)
    setNeedsAuthorization(false)
    // 记下卡在哪一步：渲染失败和上传失败的原因完全不同，笼统一句话会让人无从下手
    let failedAt: 'render' | 'encode' | 'upload' = 'render'
    try {
      const [lightPng, darkPng] = await Promise.all([
        svgToPngBlob(wall.svg, { scale: PNG_SCALE, theme: 'light' }),
        svgToPngBlob(wall.svg, { scale: PNG_SCALE, theme: 'dark' }),
      ])
      failedAt = 'encode'
      const [image, darkImage] = await Promise.all([
        blobToBase64(lightPng),
        blobToBase64(darkPng),
      ])
      failedAt = 'upload'
      const result = await publishWall({ image, darkImage, ticket: wall.ticket })
      setPublished({ ...result, sponsors: wall.sponsors })
      // 记下「这一版已经上传过」，链接从此指向它
      setUploadedWall(wall)
      notifyUploadSuccess(
        result.stableUrl === null
          ? '已传到 2libra 图床，但没绑定 KV：复制上面那条直链使用'
          : '固定链接已指向最新一版，下方可直接复制',
      )
    } catch (cause) {
      if (cause instanceof WallApiError) {
        // 令牌过期或缺少 upload scope：保留行内提示，那里有「重新授权」按钮
        const needsAuth =
          cause.status === 401 ||
          (cause.status === 403 && cause.code === 'insufficient_scope')
        if (needsAuth) {
          setError(cause.message)
          setErrorDetail(cause.detail ?? null)
          setNeedsAuthorization(true)
        }
        notifyUploadFailure(cause.message, cause.detail ?? null)
      } else {
        console.error('[sponsor-wall] upload failed at', failedAt, cause)
        notifyUploadFailure(
          failedAt === 'upload'
            ? '上传失败，请稍后重试，或先下载图片自行托管'
            : '图片导出失败，请重试或改下载图片自行托管',
          describeCause(cause),
        )
      }
    } finally {
      setPhase('idle')
    }
  }, [wall])

  const download = useCallback(
    async (kind: 'png' | 'svg') => {
      if (wall === null) return
      const base = `2libra-sponsor-wall-${wall.username}`
      setDownloading(true)
      setDownloadError(null)
      try {
        if (kind === 'svg') {
          saveSvg(wall.svg, `${base}.svg`)
          return
        }
        const blob = await svgToPngBlob(wall.svg, { scale: PNG_SCALE, theme: 'light' })
        saveBlob(blob, `${base}@${PNG_SCALE}x.png`)
      } catch {
        setDownloadError('导出图片失败，可改下载 SVG 或换个浏览器再试')
      } finally {
        setDownloading(false)
      }
    },
    [wall],
  )

  const header = (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
      <div className="flex items-start gap-3 sm:gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-primary/15 bg-accent text-accent-foreground sm:size-12">
          <Frame className="size-5 sm:size-6" aria-hidden />
        </span>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">赞助墙</h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground">
              <ShieldCheck className="size-3" aria-hidden />
              服务端生成
            </span>
          </div>
        </div>
      </div>
    </header>
  )

  /** 各状态共用的页面骨架：顶部是自己那张，底部是大家的墙（公开可见）。 */
  const layout = (children: ReactNode) => (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      {header}
      {children}
      <GallerySection />
    </div>
  )

  if (status === 'loading' || feature === null) {
    return layout(
      <p role="status" className="text-sm text-muted-foreground">
        正在加载…
      </p>,
    )
  }

  if (!feature.enabled) {
    return layout(
      <div className="rounded-2xl border border-border bg-card px-5 py-8 text-center">
        <ShieldAlert className="mx-auto size-6 text-muted-foreground" aria-hidden />
        <p className="mt-3 text-sm font-medium">赞助墙暂未开放</p>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
          服务端还没有配置登录会话密钥，配置后即可生成。
        </p>
      </div>,
    )
  }

  if (status !== 'authenticated') {
    return layout(
      <div className="rounded-2xl border border-border bg-card px-5 py-10 text-center">
        <Frame className="mx-auto size-6 text-muted-foreground" aria-hidden />
        <p className="mt-3 text-sm font-medium">登录后生成你的赞助墙</p>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
          生成需要读取你的打赏通知（read:me），上传需要图片上传权限（upload）。
        </p>
        <Button
          className="mt-5 gap-2"
          disabled={!loginAvailable}
          title={loginAvailable ? '使用 2libra 账号登录' : '登录暂未开放'}
          onClick={() => void login({ notifications: true, upload: true }).catch(() => undefined)}
        >
          <LogIn aria-hidden />
          使用 2libra 账号登录
        </Button>
      </div>,
    )
  }

  const busy = phase !== 'idle'
  const actionsReady = previewReady && !busy
  // 本次上传优先；还没上传过就用服务端记录里已有的那张
  const activePublish = published ?? saved
  const link = activePublish === null ? null : (activePublish.stableUrl ?? activePublish.url)
  const hasStableLink = activePublish?.stableUrl != null
  /** 当前预览就是已经上传的那一版（同一个对象引用）。 */
  const uploadCurrent = wall !== null && uploadedWall === wall
  const linkIsStale = wall !== null && activePublish !== null && !uploadCurrent
  /** 展示用的地址带上版本号，避免浏览器把上一版的 60 秒缓存当成新图。 */
  const displaySrc =
    link === null || activePublish === null
      ? undefined
      : `${link}${link.includes('?') ? '&' : '?'}v=${cacheBustTag(activePublish)}`
  const embed = link === null ? '' : imageMarkup(link, feature.width, hasStableLink)
  const markdown = link !== null && !hasStableLink ? markdownImage(link) : embed
  /** 最简单的一行式图片链接：稳定地址自带深浅色适配，贴到 README / 博客即可。 */
  const simpleMarkdown = link === null ? '' : markdownImage(link)
  const html = `<p align="center">\n  ${embed.replaceAll('\n', '\n  ')}\n</p>`

  // 上传走登录用户自己的 2libra 令牌，没有「图床未配置」这种状态；没链接就不显示分享区
  const linkSection =
    link === null ? null : (
      <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">图片地址</h3>
            <CopyButton value={link} label="复制链接" />
          </div>
          <code className="block break-all rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-[11px]">
            {link}
          </code>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">最简单图片链接</h3>
            <CopyButton value={simpleMarkdown} label="复制图片链接" />
          </div>
          <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] leading-relaxed">
            {simpleMarkdown}
          </pre>
          {hasStableLink && (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              稳定地址自带深浅色适配，这条就能直接贴到 README / 博客。
            </p>
          )}
        </div>

        {hasStableLink && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">Markdown（主题自适应）</h3>
              <CopyButton value={markdown} label="复制 Markdown" />
            </div>
            <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] leading-relaxed">
              {markdown}
            </pre>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">HTML（居中）</h3>
            <CopyButton value={html} label="复制 HTML" />
          </div>
          <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] leading-relaxed">
            {html}
          </pre>
        </div>

        {activePublish?.stableUrl === null && (
          <p className="text-[11px] text-amber-700 dark:text-amber-400">
            没绑定 KV，稳定地址不可用；上面这条是图床直链，重新生成后需要换链接。
          </p>
        )}
        {activePublish !== null && activePublish.stableUrl !== null && (
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-[11px]">
              图床直链 {activePublish.url}
            </code>
            <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 rounded-lg">
              <a href={activePublish.url} target="_blank" rel="noreferrer noopener">
                <ExternalLink aria-hidden />
                查看浅色原图
              </a>
            </Button>
            {activePublish.darkUrl && (
              <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 rounded-lg">
                <a href={activePublish.darkUrl} target="_blank" rel="noreferrer noopener">
                  <ExternalLink aria-hidden />
                  查看深色原图
                </a>
              </Button>
            )}
          </div>
        )}
      </div>
    )

  const statsLine =
    wall !== null ? (
      <p className="text-[11px] text-muted-foreground">
        {formatCoins(wall.sponsors)} 位支持者 · 更新于 {wall.updatedAt} · 左下角 {wall.footerUrl}
      </p>
    ) : activePublish !== null ? (
      <p className="text-[11px] text-muted-foreground">
        {formatCoins(activePublish.sponsors ?? 0)} 位支持者 · 更新于 {activePublish.updatedAt} ·
        左下角 {feature.pageUrl}
      </p>
    ) : null

  return layout(
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">@{user?.username} 的赞助墙</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            固定 {feature.width}px 宽 · 按累计打赏取前 {feature.maxSponsors} 位
          </p>
        </div>
        <Button
          type="button"
          className="gap-2"
          disabled={busy}
          onClick={() => void generate()}
        >
          {phase === 'generating' ? (
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <RefreshCw aria-hidden />
          )}
          {phase === 'generating'
            ? '正在生成…'
            : activePublish === null
              ? '生成赞助墙'
              : '重新生成'}
        </Button>
      </header>

      <div className="space-y-4 p-4 sm:p-5">
        {error !== null && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive"
          >
            {error}
            {errorDetail !== null && (
              <code className="mt-1 block break-all font-mono text-[10px] leading-relaxed opacity-80">
                {errorDetail}
              </code>
            )}
            {needsAuthorization && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ms-2 h-7 rounded-lg"
                disabled={!loginAvailable}
                onClick={() => void login({ notifications: true, upload: true }).catch(() => undefined)}
              >
                重新授权
              </Button>
            )}
          </div>
        )}

        {phase === 'generating' && <ProgressSteps current={progress} />}

        {wall === null ? (
          activePublish === null ? (
            phase === 'generating' ? null : (
              <div className="rounded-xl border border-dashed border-border px-5 py-12 text-center">
                <Download className="mx-auto size-6 text-muted-foreground" aria-hidden />
                <p className="mt-3 text-sm font-medium">只需要点一次生成</p>
              </div>
            )
          ) : (
            <div ref={resultRef} className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-border bg-muted/30 p-2">
                <img
                  src={displaySrc}
                  alt="已发布的赞助墙"
                  className="mx-auto block h-auto w-full max-w-full rounded-lg"
                />
              </div>
              {linkSection}
              {statsLine}
            </div>
          )
        ) : (
          <div ref={resultRef} className="space-y-4">
            <div className="relative overflow-hidden rounded-xl border border-border bg-muted/30 p-2">
              {objectUrl !== null && (
                <img
                  key={objectUrl}
                  src={objectUrl}
                  alt="赞助墙预览"
                  onLoad={() => setPreviewReady(true)}
                  onError={() => setPreviewReady(true)}
                  className={cn(
                    'mx-auto block h-auto w-full max-w-full rounded-lg transition-opacity',
                    previewReady ? 'opacity-100' : 'opacity-0',
                  )}
                />
              )}
              {!previewReady && (
                <p className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                  正在加载图片…
                </p>
              )}
            </div>

            {linkIsStale && (
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
                下方链接仍指向上一版；上传这张新图后会自动换成最新内容。
              </p>
            )}
            {linkSection}
            {statsLine}

            {wall.avatars.placeholder > 0 && (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                头像已内联 {wall.avatars.loaded}/{wall.avatars.total} 张，其余
                {wall.avatars.placeholder} 位使用默认图案（上游没有头像或图片下载失败）。
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                className="gap-2"
                disabled={!actionsReady || downloading}
                onClick={() => void download('png')}
              >
                {downloading ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                ) : (
                  <ImageDown aria-hidden />
                )}
                下载 PNG（{PNG_SCALE}×）
              </Button>
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                disabled={!actionsReady}
                onClick={() => void download('svg')}
              >
                <FileCode aria-hidden />
                下载 SVG
              </Button>
              {feature.uploadEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2"
                  disabled={
                    !actionsReady || (published !== null && uploadCurrent) || wall.ticket === ''
                  }
                  title={
                    wall.ticket === ''
                      ? '上传凭据签发失败，请重新生成'
                      : activePublish === null
                        ? '上传到 2libra 图床'
                        : '上传后固定链接会指向这张新图'
                  }
                  onClick={() => void upload()}
                >
                  {phase === 'uploading' ? (
                    <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                  ) : (
                    <UploadCloud aria-hidden />
                  )}
                  {phase === 'uploading'
                    ? '正在上传…'
                    : published !== null && uploadCurrent
                      ? '已上传'
                      : activePublish === null
                        ? '上传成固定链接'
                        : '上传更新链接'}
                </Button>
              )}
            </div>

            {downloadError !== null && (
              <p className="text-[11px] text-destructive">{downloadError}</p>
            )}

            {wall.stats.truncated && (
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
                只扫描了最近 {wall.stats.scannedPages} 页打赏通知，更早的打赏没有进图。
              </p>
            )}
          </div>
        )}
      </div>
    </section>,
  )
}
