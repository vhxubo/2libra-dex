import { useMemo, useState } from 'react'
import { IDENTICON_BACKDROP, identiconSvg } from '@/lib/identicon'
import { cn } from '@/lib/utils'

export interface AvatarProps {
  /** 上游头像地址；空或加载失败时用 identicon 默认头像。 */
  src: string | null | undefined
  /** 生成默认头像的种子，通常传用户名，保证同一个人图案稳定。 */
  seed: string | null | undefined
  /** 尺寸与描边等，作用在圆形外框上。 */
  className?: string
  alt?: string
  title?: string
}

/**
 * 圆形头像：有图显示图，没图（或图挂了）显示 jdenticon 默认头像。
 * 外框负责裁剪与尺寸，图片/图案一律撑满，调用方只需关心 `className="size-8"`。
 */
export function Avatar({ src, seed, className, alt = '', title }: AvatarProps) {
  // 记住「哪张图挂了」而不是布尔：换人（src 变）时自动重试，不需要外部 key 帮忙重置
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const markup = useMemo(() => identiconSvg(seed), [seed])
  const showImage = src !== null && src !== undefined && src !== '' && failedSrc !== src

  return (
    <span
      className={cn('inline-flex shrink-0 overflow-hidden rounded-full bg-muted', className)}
      title={title}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src)}
          className="size-full object-cover"
        />
      ) : (
        <span
          aria-hidden
          className="size-full [&>svg]:block [&>svg]:size-full"
          style={{ backgroundColor: IDENTICON_BACKDROP }}
          dangerouslySetInnerHTML={{ __html: markup }}
        />
      )}
    </span>
  )
}
