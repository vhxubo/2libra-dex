/**
 * 「用户名 → 最新一张赞助图」的映射。
 *
 * 图床每次上传都生成新的文件名，所以稳定地址不能直接指向图床上的某个文件；
 * 上传成功后把新地址写进 KV，稳定地址按用户名读这条记录再代理图片，
 * 于是同一个人重新生成后，旧链接立刻指向新图，不需要改任何引用。
 */
import type { SponsorWallKV } from './config'
import { latestKey } from './paths'

/** 记录里只放地址与展示信息，不放图片本身。 */
export interface LatestWall {
  /** 图床上的原始地址。 */
  url: string
  /** 图床给的缩略图地址（可能没有）。 */
  thumb: string | null
  /** 图床给的删除地址（可能没有）。 */
  deleteUrl: string | null
  /** 深色 PNG 的图床地址；有它才生成主题自适应 SVG。 */
  darkUrl: string | null
  /** 深色图床缩略图 / 删除地址（可能没有）。 */
  darkThumb: string | null
  darkDeleteUrl: string | null
  /** 图片自身的更新时间，与图上右下角那行一致。 */
  updatedAt: string
  /** 图上展示的人数。 */
  sponsors: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 读映射；KV 未绑定、没记录或格式坏了都返回 null。 */
export async function readLatest(
  kv: SponsorWallKV | undefined,
  username: string,
): Promise<LatestWall | null> {
  if (kv === undefined) return null
  return parseLatest(await kv.get(latestKey(username)).catch(() => null))
}

/** 从 KV 原始值解析记录；键坏了 / 值缺字段都当没有，避免一条脏数据毁掉整页。 */
export function parseLatest(raw: string | null): LatestWall | null {
  if (raw === null || raw === '') return null
  const parsed: unknown = (() => {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  })()
  if (!isRecord(parsed)) return null
  const url = parsed.url
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return null
  return {
    url,
    thumb: typeof parsed.thumb === 'string' ? parsed.thumb : null,
    deleteUrl: typeof parsed.deleteUrl === 'string' ? parsed.deleteUrl : null,
    darkUrl:
      typeof parsed.darkUrl === 'string' && /^https?:\/\//.test(parsed.darkUrl)
        ? parsed.darkUrl
        : null,
    darkThumb: typeof parsed.darkThumb === 'string' ? parsed.darkThumb : null,
    darkDeleteUrl: typeof parsed.darkDeleteUrl === 'string' ? parsed.darkDeleteUrl : null,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    sponsors: typeof parsed.sponsors === 'number' && Number.isFinite(parsed.sponsors)
      ? parsed.sponsors
      : 0,
  }
}

/** 写映射；KV 未绑定或写入失败时返回 false，让调用方降级成直连地址。 */
export async function writeLatest(
  kv: SponsorWallKV | undefined,
  username: string,
  record: LatestWall,
): Promise<boolean> {
  if (kv === undefined) return false
  try {
    await kv.put(latestKey(username), JSON.stringify(record))
    return true
  } catch {
    return false
  }
}
