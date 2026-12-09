import { useMemo, useState } from 'react'
import { IDENTICON_BACKDROP, identiconSvg } from '@/lib/identicon'
import { cn } from '@/lib/utils'

/** 2Libra 官方 Pro 徽标原图：黑色圆底 + 黄绿四叶标记。 */
export const PRO_BADGE_SRC = 'https://r2.2libra.com/site/pro.png'

export interface AvatarProps {
  /** 上游头像地址；空或加载失败时用 identicon 默认头像。 */
  src: string | null | undefined
  /** 生成默认头像的种子，通常传用户名，保证同一个人图案稳定。 */
  seed: string | null | undefined
  /** 尺寸与描边等，作用在圆形外框上。 */
  className?: string
  alt?: string
  title?: string
  /** 2Libra Pro：按官方样式在头像右下角叠加徽标。 */
  pro?: boolean
}

/**
 * 圆形头像：有图显示图，没图（或图挂了）显示 jdenticon 默认头像。
 * 外框负责尺寸，图片/图案一律撑满；调用方只需关心 `className="size-8"`。
 * Pro 徽标挂在外框右下角，约 1/3 大小、带同底色描边，与 2Libra 官方一致。
 */
export function Avatar({ src, seed, className, alt = '', title, pro = false }: AvatarProps) {
  // 记住「哪张图挂了」而不是布尔：换人（src 变）时自动重试，不需要外部 key 帮忙重置
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const markup = useMemo(() => identiconSvg(seed), [seed])
  const showImage = src !== null && src !== undefined && src !== '' && failedSrc !== src

  return (
    <span
      className={cn('relative inline-flex shrink-0 rounded-full bg-muted', className)}
      title={title}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src)}
          className="size-full overflow-hidden rounded-full object-cover"
        />
      ) : (
        <span
          aria-hidden
          className="size-full overflow-hidden rounded-full [&>svg]:block [&>svg]:size-full"
          style={{ backgroundColor: IDENTICON_BACKDROP }}
          dangerouslySetInnerHTML={{ __html: markup }}
        />
      )}
      {pro && (
        <span
          aria-label="2Libra Pro"
          title="2Libra Pro"
          className="group absolute -right-[0.1rem] -bottom-[0.1rem] z-10 size-1/3 overflow-hidden rounded-full border-[0.1rem] border-background bg-background transition-transform duration-1500 hover:rotate-360"
        >
          <img
            src={PRO_BADGE_SRC}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-full object-cover"
          />
        </span>
      )}
    </span>
  )
}
