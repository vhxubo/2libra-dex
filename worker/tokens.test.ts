// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { isAccessTokenExpired, openTokens, sealTokens, type SealedTokens } from './tokens'

const secret = 'session-secret'
const tokens = {
  access_token: 'at-1',
  refresh_token: 'rt-1',
  token_type: 'Bearer',
  expires_in: 3600,
  scope: 'profile',
}

describe('sealTokens / openTokens', () => {
  it('加密后可解密，且密文中不含明文令牌', async () => {
    const sealed = await sealTokens(tokens, secret)
    expect(sealed).toContain('.')
    expect(sealed).not.toContain('at-1')
    expect(sealed).not.toContain('rt-1')

    const opened = await openTokens(sealed, secret)
    expect(opened?.access_token).toBe('at-1')
    expect(opened?.refresh_token).toBe('rt-1')
    expect(typeof opened?.obtained_at).toBe('number')
  })

  it('密钥错误或密文篡改返回 null', async () => {
    const sealed = await sealTokens(tokens, secret)
    expect(await openTokens(sealed, 'other-secret')).toBeNull()

    const [iv, ciphertext] = sealed.split('.')
    const tampered = `${iv}.${ciphertext === undefined ? '' : `${ciphertext.slice(0, -2)}AA`}`
    expect(await openTokens(tampered, secret)).toBeNull()
    expect(await openTokens('not-a-token', secret)).toBeNull()
  })

  it('缺少关键字段的合法密文返回 null', async () => {
    const sealed = await sealTokens(
      { ...tokens, access_token: '' },
      secret,
    )
    expect(await openTokens(sealed, secret)).toBeNull()
  })
})

describe('isAccessTokenExpired', () => {
  it('到期前 30 秒视为过期', () => {
    const snapshot: SealedTokens = { ...tokens, obtained_at: Date.now() - 3590_000 }
    expect(isAccessTokenExpired(snapshot)).toBe(true)
    const fresh: SealedTokens = { ...tokens, obtained_at: Date.now() }
    expect(isAccessTokenExpired(fresh)).toBe(false)
  })

  it('使用固定时间验证边界', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-02T12:00:00.000Z'))
      const snapshot: SealedTokens = {
        ...tokens,
        obtained_at: Date.parse('2026-12-02T11:00:31.000Z'),
      }
      expect(isAccessTokenExpired(snapshot)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
