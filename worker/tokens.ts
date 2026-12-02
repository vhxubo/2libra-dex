import type { TokenData } from './oauth'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** 会话中保存的令牌快照：签发时间用于判断是否已过期。 */
export interface SealedTokens extends TokenData {
  /** 换到令牌的 Unix 毫秒时间戳。 */
  obtained_at: number
}

const base64url = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromBase64url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

async function aesKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret))
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
}

/** 把令牌加密后放进签名会话 cookie；cookie 即使被读到也只有密文。 */
export async function sealTokens(tokens: TokenData, secret: string): Promise<string> {
  const snapshot: SealedTokens = { ...tokens, obtained_at: Date.now() }
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await aesKey(secret),
    encoder.encode(JSON.stringify(snapshot)),
  )
  return `${base64url(iv)}.${base64url(new Uint8Array(ciphertext))}`
}

/** 解密会话中的令牌；篡改、密钥不符或旧格式一律返回 null。 */
export async function openTokens(sealed: string, secret: string): Promise<SealedTokens | null> {
  const [ivPart, cipherPart, ...rest] = sealed.split('.')
  if (ivPart === undefined || cipherPart === undefined || rest.length > 0) return null
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(fromBase64url(ivPart)) },
      await aesKey(secret),
      new Uint8Array(fromBase64url(cipherPart)),
    )
    const parsed = JSON.parse(decoder.decode(plaintext)) as Partial<SealedTokens>
    if (
      typeof parsed.access_token !== 'string' ||
      parsed.access_token === '' ||
      typeof parsed.token_type !== 'string' ||
      typeof parsed.expires_in !== 'number' ||
      typeof parsed.obtained_at !== 'number'
    ) {
      return null
    }
    return parsed as SealedTokens
  } catch {
    return null
  }
}

/** access_token 过期（提前 30 秒留余量）时返回 true。 */
export function isAccessTokenExpired(tokens: SealedTokens): boolean {
  return tokens.obtained_at + tokens.expires_in * 1000 - 30_000 <= Date.now()
}
