import { useEffect, useState } from 'react'
import { ExternalLink, ImageOff, Users } from 'lucide-react'
import { fetchGallery } from './api'
import type { GalleryData, GalleryWall } from './types'

/** 网格里最多展示几张；人数统计仍按服务端返回的 count 算。 */
const VISIBLE_WALLS = 12

function formatCount(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value)
}

/** 图上右下角时间形如 `2026-12-09 12:00`，这里只留月日做角标。 */
function shortDate(updatedAt: string): string {
  return updatedAt.slice(5, 10)
}

function WallCard({ wall }: { wall: GalleryWall }) {
  const [src, setSrc] = useState(wall.thumb ?? wall.stableUrl)
  const [failed, setFailed] = useState(false)

  return (
    <a
      href={wall.stableUrl}
      target="_blank"
      rel="noreferrer noopener"
      title={`打开 @${wall.username} 的赞助墙`}
      className="group block overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <div className="flex aspect-[5/2] items-center justify-center overflow-hidden bg-muted/40 p-1.5">
        {failed ? (
          <ImageOff className="size-5 text-muted-foreground" aria-hidden />
        ) : (
          <img
            src={src}
            alt={`${wall.username} 的赞助墙`}
            loading="lazy"
            onError={() => {
              // 缩略图挂了就退回稳定地址；稳定地址也挂了才显示占位图标
              if (src !== wall.stableUrl) setSrc(wall.stableUrl)
              else setFailed(true)
            }}
            className="h-full w-full object-contain"
          />
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border px-2.5 py-2">
        <span className="min-w-0 truncate text-xs font-medium">@{wall.username}</span>
        <span className="shrink-0 text-[10px] text-muted-foreground">
          {formatCount(wall.sponsors)} 位 · {shortDate(wall.updatedAt)}
        </span>
      </div>
    </a>
  )
}

/**
 * 「大家的墙」：页面顶部的使用人数统计 + 已上传墙的缩略图网格。
 * 公开可读，未登录也展示，让访客一眼看到有多少人在用。
 */
export default function GallerySection() {
  const [data, setData] = useState<GalleryData | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchGallery()
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch(() => {
        // 画廊是锦上添花，拿不到就当 0 人，不打扰主流程
        if (!cancelled) setData({ count: 0, walls: [] })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const shown = data?.walls.slice(0, VISIBLE_WALLS) ?? []

  return (
    <section
      aria-labelledby="gallery-heading"
      className="overflow-hidden rounded-2xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
            <Users className="size-4" aria-hidden />
          </span>
          <div>
            <h2 id="gallery-heading" className="text-sm font-semibold">
              大家的墙
            </h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">已上传到固定链接的赞助墙</p>
          </div>
        </div>
        {data !== null && data.count > 0 && (
          <span className="text-[11px] text-muted-foreground">
            共 {formatCount(data.count)} 人
          </span>
        )}
      </div>

      <div className="p-4 sm:p-5">
        {data === null ? (
          <p role="status" className="text-xs text-muted-foreground">
            正在读取…
          </p>
        ) : data.count === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-7 text-center">
            <p className="text-sm font-medium">还没有人上传赞助墙</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
              成为第一个：生成你的赞助墙，上传成固定链接后就会出现在这里。
            </p>
          </div>
        ) : (
          <>
            <p className="mb-3 text-sm">
              已有 <strong className="text-xl font-bold text-primary">{formatCount(data.count)}</strong>{' '}
              人在用赞助墙
              {data.count > shown.length && (
                <span className="ms-1 text-xs text-muted-foreground">
                  · 展示最近 {shown.length} 张
                </span>
              )}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {shown.map((wall) => (
                <WallCard key={wall.username} wall={wall} />
              ))}
            </div>
            <p className="mt-3 flex items-center gap-1 text-[11px] text-muted-foreground">
              <ExternalLink className="size-3" aria-hidden />
              点击卡片在新标签页打开完整赞助墙
            </p>
          </>
        )}
      </div>
    </section>
  )
}
