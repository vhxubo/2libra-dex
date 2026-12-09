import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthContext'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'
import { fetchFeatureConfig, fetchWalls, generateWall, WallApiError } from './api'
import { saveBlob, saveSvg, svgToPngBlob } from './download'
import type { SponsorWallFeatureConfig, WallResult, WallSummary } from './types'

/** 画布宽度候选：与 sponsor-wall 的 800 默认值对齐，够窄屏也能看清。 */
const WIDTH_OPTIONS = [640, 800, 1000] as const
/** PNG 导出倍率：2 倍即 800 → 1600px 宽，贴到公众号 / 知乎也够清楚。 */
const PNG_SCALE = 2

function formatCoins(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value)
}

function markdownSnippet(url: string, width: number): string {
  return `<p align="center">\n  <img src="${url}" alt="2libra 赞助者墙" width="${width}" />\n</p>`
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

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint !== undefined && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}

/**
 * 结果面板：预览 + 下载 + （可选）上传后的地址。
 * 有 svg 就本地渲染预览（服务端刚渲染出来的那版），已上传的旧墙退回 raw 地址。
 */
function ResultPanel({
  wall,
  width,
  uploadEnabled,
  uploading,
  onUpload,
}: {
  wall: WallResult | WallSummary
  width: number
  uploadEnabled: boolean
  uploading: boolean
  onUpload: () => void
}) {
  const hasSvg = 'svg' in wall
  const svg = hasSvg ? wall.svg : null
  const stats = 'stats' in wall ? wall.stats : null
  const uploaded = 'uploaded' in wall && wall.uploaded
  const urls = wall.urls
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  // 预览用 blob URL：媒体查询跟随浏览器主题，和最终嵌进 README 的效果一致
  const objectUrl = useMemo(
    () => (svg === null ? null : URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))),
    [svg],
  )
  useEffect(
    () => () => {
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl)
    },
    [objectUrl],
  )

  const previewSrc =
    objectUrl ??
    (urls === null ? null : `${urls.raw}?v=${encodeURIComponent(wall.updatedAt ?? '')}`)

  // 刚生成的结果直接用服务端返回的 svg；已上传的旧墙按 raw 地址取回来再导出
  const resolveSvg = async (): Promise<string | null> => {
    if (svg !== null) return svg
    if (urls === null) return null
    try {
      const response = await fetch(urls.raw, { cache: 'no-store' })
      return response.ok ? await response.text() : null
    } catch {
      return null
    }
  }

  const download = async (kind: 'png' | 'svg'): Promise<void> => {
    const base = `${wall.domain}-sponsor-wall`
    setDownloading(true)
    setDownloadError(null)
    try {
      const source = await resolveSvg()
      if (source === null) throw new Error('无法读取 SVG')
      if (kind === 'svg') {
        saveSvg(source, `${base}.svg`)
        return
      }
      const blob = await svgToPngBlob(source, { scale: PNG_SCALE, theme: 'light' })
      saveBlob(blob, `${base}@${PNG_SCALE}x.png`)
    } catch {
      setDownloadError('导出图片失败，可改下载 SVG 或换个浏览器再试')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{uploaded ? '已上传' : '生成结果'}</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {wall.domain}
            {wall.sponsors === null ? '' : ` · ${formatCoins(wall.sponsors)} 位支持者`}
            {wall.updatedAt === null ? '' : ` · ${wall.updatedAt}`}
          </p>
        </div>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
            uploaded
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'border-border bg-muted/60 text-muted-foreground',
          )}
        >
          <ShieldCheck className="size-3" aria-hidden />
          {uploaded ? '已提交到 GitHub' : '仅本地预览'}
        </span>
      </header>

      <div className="space-y-4 p-4 sm:p-5">
        <div className="overflow-hidden rounded-xl border border-border bg-muted/30 p-2">
          {previewSrc === null ? (
            <p className="py-10 text-center text-xs text-muted-foreground">没有可展示的图片</p>
          ) : (
            <img
              key={previewSrc}
              src={previewSrc}
              alt="赞助墙预览"
              className="mx-auto block h-auto w-full max-w-full rounded-lg"
            />
          )}
        </div>

        {(svg !== null || urls !== null) && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              className="gap-2"
              disabled={downloading}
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
              onClick={() => void download('svg')}
            >
              <FileCode aria-hidden />
              下载 SVG
            </Button>
            <span className="text-[11px] text-muted-foreground">
              预览与下载都不写仓库；PNG 为浅色 {PNG_SCALE} 倍图，SVG 可无损放大。
            </span>
          </div>
        )}

        {downloadError !== null && (
          <p className="text-[11px] text-destructive">{downloadError}</p>
        )}

        {stats !== null && (
          <dl className="grid gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-xl border border-border px-3 py-2">
              <dt className="text-muted-foreground">累计金币</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatCoins(stats.totalCoins)}
              </dd>
            </div>
            <div className="rounded-xl border border-border px-3 py-2">
              <dt className="text-muted-foreground">打赏笔数</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatCoins(stats.totalTransactions)}
              </dd>
            </div>
            <div className="rounded-xl border border-border px-3 py-2">
              <dt className="text-muted-foreground">扫描流水</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {stats.scannedPages}/{stats.totalPages} 页
              </dd>
            </div>
          </dl>
        )}

        {stats !== null && stats.truncated && (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
            本次只扫描了最近 {stats.scannedPages} 页流水，更早的打赏没有进图。需要完整覆盖可调高服务端的页数上限。
          </p>
        )}

        {urls === null ? (
          <div className="space-y-2 rounded-xl border border-dashed border-border px-3 py-3">
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              当前只做了本地渲染，仓库里没有这张图。需要托管成固定链接（嵌 README / 博客）时再上传。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 rounded-lg"
                disabled={!uploadEnabled || uploading}
                title={uploadEnabled ? '会重新生成一次并提交到仓库' : '服务端未配置 GitHub 上传'}
                onClick={onUpload}
              >
                {uploading ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                ) : (
                  <UploadCloud aria-hidden />
                )}
                上传到 GitHub
              </Button>
              <span className="text-[11px] text-muted-foreground">
                {uploadEnabled
                  ? `将提交到 ${wall.folder}`
                  : '上传功能未配置，可先下载图片自行托管'}
              </span>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-[11px]">
                  {urls.svg}
                </code>
                <CopyButton value={urls.svg} label="复制 CDN 链接" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-[11px]">
                  {wall.svgPath}
                </code>
                <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 rounded-lg">
                  <a href={urls.page} target="_blank" rel="noreferrer noopener">
                    <ExternalLink aria-hidden />
                    在 GitHub 查看
                  </a>
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium text-muted-foreground">嵌进 README</h3>
                <CopyButton value={markdownSnippet(urls.svg, width)} label="复制片段" />
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] leading-relaxed">
                {markdownSnippet(urls.svg, width)}
              </pre>
            </div>

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              jsDelivr 会缓存约 12 小时，刚更新的图在 CDN 上可能还是旧的；预览走本地渲染或 GitHub raw，看到的都是最新版本。
            </p>
          </>
        )}
      </div>
    </section>
  )
}

/** 已上传的墙：按仓库目录列出，点开可切回结果面板。 */
function WallsList({
  walls,
  onSelect,
}: {
  walls: WallSummary[]
  onSelect: (wall: WallSummary) => void
}) {
  if (walls.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
        还没有上传过赞助墙。
      </p>
    )
  }
  return (
    <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border bg-card">
      {walls.map((wall) => (
        <li key={wall.domain} className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={() => onSelect(wall)}
            className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="block truncate text-sm font-medium">{wall.domain}</span>
            <span className="mt-0.5 block text-[11px] text-muted-foreground">
              {wall.sponsors === null ? '支持者数量未知' : `${formatCoins(wall.sponsors)} 位支持者`}
              {wall.updatedAt === null ? '' : ` · ${wall.updatedAt}`}
            </span>
          </button>
          <CopyButton value={wall.urls.svg} label="复制链接" />
        </li>
      ))}
    </ul>
  )
}

export default function SponsorWallPage() {
  const { status, user, loginAvailable, login } = useAuth()
  const [feature, setFeature] = useState<SponsorWallFeatureConfig | null>(null)
  const [domain, setDomain] = useState('')
  const [title, setTitle] = useState('')
  const [link, setLink] = useState('')
  const [width, setWidth] = useState<number>(800)
  const [maxSponsors, setMaxSponsors] = useState(60)
  const [pending, setPending] = useState<'preview' | 'upload' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unauthorized, setUnauthorized] = useState(false)
  const [wall, setWall] = useState<WallResult | WallSummary | null>(null)
  const [walls, setWalls] = useState<WallSummary[]>([])
  const [wallsError, setWallsError] = useState(false)
  const resultRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchFeatureConfig()
      .then((next) => {
        if (cancelled) return
        setFeature(next)
        if (next.maxSponsors > 0) setMaxSponsors(next.maxSponsors)
      })
      .catch(() => {
        if (!cancelled) {
          setFeature({
            enabled: false,
            uploadEnabled: false,
            repo: null,
            branch: null,
            maxSponsors: 0,
            maxPages: 0,
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const loadWalls = useCallback(async () => {
    try {
      setWalls(await fetchWalls())
      setWallsError(false)
    } catch {
      setWallsError(true)
    }
  }, [])

  useEffect(() => {
    // 未登录或上传未配置时列表不会渲染，这里不需要清空状态
    if (status !== 'authenticated' || feature?.uploadEnabled !== true) return
    let cancelled = false
    void fetchWalls().then(
      (list) => {
        if (cancelled) return
        setWalls(list)
        setWallsError(false)
      },
      () => {
        if (!cancelled) setWallsError(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [status, feature?.uploadEnabled])

  // 手机上结果面板在表单下方，生成后直接带过去，不用手动往下翻
  useEffect(() => {
    if (wall === null || window.innerWidth >= 1024) return
    resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [wall])

  const submit = async (upload: boolean): Promise<void> => {
    setPending(upload ? 'upload' : 'preview')
    setError(null)
    setUnauthorized(false)
    try {
      const next = await generateWall({ domain, title, github: link, width, maxSponsors, upload })
      setWall(next)
      setDomain(next.domain)
      if (next.uploaded) await loadWalls()
    } catch (cause) {
      if (cause instanceof WallApiError) {
        setError(cause.message)
        if (cause.status === 401) setUnauthorized(true)
      } else {
        setError('生成失败，请检查网络后重试')
      }
    } finally {
      setPending(null)
    }
  }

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
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            把「谁打赏过我」渲染成一张图：先预览、下载高清图，需要固定链接时再上传到 GitHub。
          </p>
        </div>
      </div>
    </header>
  )

  if (status === 'loading' || feature === null) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {header}
        <p role="status" className="text-sm text-muted-foreground">
          正在加载…
        </p>
      </div>
    )
  }

  if (!feature.enabled) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {header}
        <div className="rounded-2xl border border-border bg-card px-5 py-8 text-center">
          <ShieldAlert className="mx-auto size-6 text-muted-foreground" aria-hidden />
          <p className="mt-3 text-sm font-medium">赞助墙暂未开放</p>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
            服务端还没有配置登录会话密钥，配置后即可生成。
          </p>
        </div>
      </div>
    )
  }

  if (status !== 'authenticated') {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {header}
        <div className="rounded-2xl border border-border bg-card px-5 py-10 text-center">
          <Frame className="mx-auto size-6 text-muted-foreground" aria-hidden />
          <p className="mt-3 text-sm font-medium">登录后生成你的赞助墙</p>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
            生成需要读取你的金币流水（read:economy）。图片由服务端渲染，浏览器不会上传任何图片。
          </p>
          <Button
            className="mt-5 gap-2"
            disabled={!loginAvailable}
            title={loginAvailable ? '使用 2libra 账号登录' : '登录暂未开放'}
            onClick={() => void login({ economy: true }).catch(() => undefined)}
          >
            <LogIn aria-hidden />
            使用 2libra 账号登录
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      {header}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <section className="rounded-2xl border border-border bg-card">
            <header className="border-b border-border px-4 py-3 sm:px-5">
              <h2 className="text-sm font-semibold">生成配置</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                以 @{user?.username} 的身份生成
                {feature.uploadEnabled && feature.repo !== null ? ` · 可上传到 ${feature.repo}` : ''}
              </p>
            </header>
            <form
              className="space-y-4 p-4 sm:p-5"
              onSubmit={(event) => {
                event.preventDefault()
                void submit(false)
              }}
            >
              <Field
                id="wall-domain"
                label="归属域名"
                hint="决定仓库目录 sponsors/<用户名>/<域名>；同一域名重复生成会覆盖同一张图，链接保持不变。"
              >
                <Input
                  id="wall-domain"
                  value={domain}
                  onChange={(event) => setDomain(event.target.value)}
                  placeholder="blog.example.com"
                  autoComplete="off"
                  required
                />
              </Field>

              <Field
                id="wall-title"
                label="图片标题"
                hint="只用于读屏与悬停提示，画面上不显示。"
              >
                <Input
                  id="wall-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="2libra 赞助者墙"
                  maxLength={80}
                  autoComplete="off"
                />
              </Field>

              <Field id="wall-link" label="左下角链接" hint="留空则不显示；一般填你的 GitHub 或博客地址。">
                <Input
                  id="wall-link"
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                  placeholder="https://github.com/your-name"
                  inputMode="url"
                  autoComplete="off"
                />
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="wall-width" label="画布宽度">
                  <select
                    id="wall-width"
                    value={width}
                    onChange={(event) => setWidth(Number(event.target.value))}
                    className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                  >
                    {WIDTH_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option} px
                      </option>
                    ))}
                  </select>
                </Field>

                <Field id="wall-max" label="展示人数">
                  <Input
                    id="wall-max"
                    type="number"
                    min={1}
                    max={feature.maxSponsors}
                    value={maxSponsors}
                    onChange={(event) => setMaxSponsors(Number(event.target.value))}
                  />
                </Field>
              </div>

              {error !== null && (
                <div
                  role="alert"
                  className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive"
                >
                  {error}
                  {unauthorized && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="ms-2 h-7 rounded-lg"
                      onClick={() => void login({ economy: true }).catch(() => undefined)}
                    >
                      重新登录
                    </Button>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    className="gap-2"
                    disabled={pending !== null || domain.trim() === ''}
                  >
                    {pending === 'preview' ? (
                      <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                    ) : (
                      <RefreshCw aria-hidden />
                    )}
                    {pending === 'preview' ? '正在生成…' : '生成预览'}
                  </Button>
                  {feature.uploadEnabled && (
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2"
                      disabled={pending !== null || domain.trim() === ''}
                      onClick={() => void submit(true)}
                    >
                      {pending === 'upload' ? (
                        <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                      ) : (
                        <UploadCloud aria-hidden />
                      )}
                      {pending === 'upload' ? '正在上传…' : '生成并上传'}
                    </Button>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {pending !== null
                    ? '扫描流水 → 内联头像 → 渲染，通常 10–30 秒。'
                    : '默认只渲染不写仓库；上传会额外提交 wall.svg 与 meta.json，并覆盖同域名旧图。'}
                </p>
              </div>
            </form>
          </section>

          {feature.uploadEnabled && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">已上传的墙</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 rounded-lg"
                  onClick={() => void loadWalls()}
                >
                  <RefreshCw aria-hidden />
                  刷新
                </Button>
              </div>
              {wallsError ? (
                <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                  读取已上传的列表失败，稍后再试。
                </p>
              ) : (
                <WallsList
                  walls={walls}
                  onSelect={(selected) => {
                    setDomain(selected.domain)
                    setWall(selected)
                    setError(null)
                  }}
                />
              )}
            </section>
          )}
        </div>

        <div
          ref={resultRef}
          className={cn('min-w-0 scroll-mt-20 space-y-4', wall === null && 'hidden lg:block')}
        >
          {wall === null ? (
            <div className="rounded-2xl border border-dashed border-border px-5 py-16 text-center">
              <Download className="mx-auto size-6 text-muted-foreground" aria-hidden />
              <p className="mt-3 text-sm font-medium">还没有生成结果</p>
              <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-muted-foreground">
                填好左侧配置后点「生成预览」，这里会显示图片、下载按钮与（上传后的）固定链接。
              </p>
            </div>
          ) : (
            <ResultPanel
              wall={wall}
              width={width}
              uploadEnabled={feature.uploadEnabled}
              uploading={pending === 'upload'}
              onUpload={() => void submit(true)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
