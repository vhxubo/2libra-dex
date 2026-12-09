/**
 * 默认头像（identicon）：和 worker/sponsorWall/identicon.ts 用同一套 jdenticon 配置，
 * 保证页面上的占位头像与赞助墙图里的图案一致 —— 同一个人，同一个图案。
 *
 * 生成开销很小（纯字符串拼装，无 canvas），这里仍按 seed 缓存：
 * 排名列表里同一个人会重复出现，反复调用没必要。
 */
import { toSvg, type JdenticonConfig } from 'jdenticon/browser'

const VIEW = 100
const CACHE_LIMIT = 512

/** 默认头像的底色，与 Worker 侧赞助墙保持一致。 */
export const IDENTICON_BACKDROP = '#f2f5f9'

const CONFIG: JdenticonConfig = {
  padding: 0.06,
  // 底色交给组件的外框（见 Avatar.tsx），这里只出图形，避免多一层整块背景
  lightness: { color: [0.35, 0.6], grayscale: [0.3, 0.55] },
}

const cache = new Map<string, string>()

export function identiconSvg(seed: string | null | undefined): string {
  const value = (seed ?? '').trim() || '2libra'
  const cached = cache.get(value)
  if (cached !== undefined) return cached

  const svg = toSvg(value, VIEW, CONFIG).replace(
    /width="\d+" height="\d+"/,
    'width="100%" height="100%"',
  )
  if (cache.size >= CACHE_LIMIT) cache.clear()
  cache.set(value, svg)
  return svg
}
