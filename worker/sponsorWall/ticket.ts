/**
 * 上传凭据。
 *
 * 生成时签一张短票据，上传时必须带上：图床上的内容是浏览器栅格化出来的，
 * Worker 看不到像素，只能靠票据证明「这个人刚刚真的生成过一次」。
 * 票据里的用户名/时间/人数由服务端签名，上传端无法自己编，
 * 于是「随便传一张图当赞助墙」需要先登录、再走一遍生成，成本被抬起来了。
 */
import { encodeBase64 } from './base64'

/** 票据有效期：生成到上传之间的合理窗口，够慢网络折腾。 */
const TICKET_TTL_MS = 10 * 60 * 1000

export interface WallTicket {
  username: string
  updatedAt: string
  sponsors: number
}

/** 签名进票据的字段，键名压短以省几个字节。 */
interface TicketPayload {
  /** 用户名。 */
  u: string
  /** 生成时间。 */
  t: string
  /** 展示人数。 */
  s: number
  /** 过期时间戳（毫秒）。 */
  exp: number
}

function base64Url(bytes: Uint8Array): string {
  return encodeBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

async function signature(secret: string, body: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', await importKey(secret), new TextEncoder().encode(body))
  return base64Url(new Uint8Array(mac))
}

/** 生成票据：`<base64url(payload)>.<base64url(hmac)>`。 */
export async function signTicket(secret: string, ticket: WallTicket): Promise<string> {
  const payload: TicketPayload = {
    u: ticket.username,
    t: ticket.updatedAt,
    s: ticket.sponsors,
    exp: Date.now() + TICKET_TTL_MS,
  }
  const body = base64Url(new TextEncoder().encode(JSON.stringify(payload)))
  return `${body}.${await signature(secret, body)}`
}

/** 校验票据；签名不对、过期或字段缺失都返回 null。 */
export async function verifyTicket(secret: string, raw: string): Promise<WallTicket | null> {
  const dot = raw.indexOf('.')
  if (dot <= 0 || dot === raw.length - 1) return null
  const body = raw.slice(0, dot)
  const mac = raw.slice(dot + 1)
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(mac)) return null

  let valid: boolean
  try {
    const expected = await signature(secret, body)
    // 长度不同直接判失败，避免把长短不一的字符串塞进 verify 的时序分支
    valid = expected.length === mac.length && expected === mac
  } catch {
    return null
  }
  if (!valid) return null

  let parsed: unknown
  try {
    const padded = body.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), '='))
    parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))))
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const payload = parsed as Partial<TicketPayload>
  if (typeof payload.u !== 'string' || payload.u === '') return null
  if (typeof payload.t !== 'string') return null
  if (typeof payload.s !== 'number' || !Number.isFinite(payload.s)) return null
  if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null
  return { username: payload.u, updatedAt: payload.t, sponsors: payload.s }
}
