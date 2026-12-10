import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildAuthorizeUrl,
  consumeOAuthReturnTo,
  consumeOAuthState,
  consumeOAuthVerifier,
  generatePkce,
  generateState,
  OAUTH_AUTHORIZE_URL,
  parseCallbackParams,
  stashOAuthState,
} from './oauth'

beforeEach(() => {
  sessionStorage.clear()
})

describe('buildAuthorizeUrl', () => {
  it('包含全部授权参数', () => {
    const url = new URL(
      buildAuthorizeUrl({ client_id: 'cid', redirect_uri: 'https://app/cb' }, 'st-1', 'chal-1'),
    )
    expect(`${url.origin}${url.pathname}`).toBe(OAUTH_AUTHORIZE_URL)
    expect(url.searchParams.get('client_id')).toBe('cid')
    expect(url.searchParams.get('redirect_uri')).toBe('https://app/cb')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('read profile')
    expect(url.searchParams.get('state')).toBe('st-1')
    expect(url.searchParams.get('code_challenge')).toBe('chal-1')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  })

  it('按需申请 read:economy / read:me / upload，普通登录只申请 read profile', () => {
    const config = { client_id: 'cid', redirect_uri: 'https://app/cb' }
    const economy = new URL(buildAuthorizeUrl(config, 'st-1', 'chal-1', { economy: true }))
    expect(economy.searchParams.get('scope')).toBe('read profile read:economy')

    const notifications = new URL(
      buildAuthorizeUrl(config, 'st-1', 'chal-1', { notifications: true }),
    )
    expect(notifications.searchParams.get('scope')).toBe('read profile read:me')

    const both = new URL(
      buildAuthorizeUrl(config, 'st-1', 'chal-1', { economy: true, notifications: true }),
    )
    expect(both.searchParams.get('scope')).toBe('read profile read:economy read:me')

    // 赞助墙：读通知 + 上传图片
    const wall = new URL(
      buildAuthorizeUrl(config, 'st-1', 'chal-1', { notifications: true, upload: true }),
    )
    expect(wall.searchParams.get('scope')).toBe('read profile read:me upload')

    const plain = new URL(buildAuthorizeUrl(config, 'st-1', 'chal-1', { economy: false }))
    expect(plain.searchParams.get('scope')).toBe('read profile')
  })
})

describe('generatePkce', () => {
  it('生成 43 字符以上的 verifier 与 43 字符的 S256 challenge', async () => {
    const { verifier, challenge } = await generatePkce()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})

describe('generateState', () => {
  it('生成 64 位十六进制且不重复', () => {
    const first = generateState()
    const second = generateState()
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(second).toMatch(/^[0-9a-f]{64}$/)
    expect(first).not.toBe(second)
  })
})

describe('parseCallbackParams', () => {
  it('code 与 state 齐全时判定成功并原样保留', () => {
    expect(parseCallbackParams(new URLSearchParams('code=abc&state=xyz'))).toEqual({
      status: 'ok',
      code: 'abc',
      state: 'xyz',
    })
  })

  it('error 参数优先于其他参数', () => {
    expect(
      parseCallbackParams(new URLSearchParams('error=access_denied&error_description=用户拒绝&code=x')),
    ).toEqual({ status: 'error', error: 'access_denied', errorDescription: '用户拒绝' })
  })

  it('errorDescription 缺省为 null', () => {
    expect(parseCallbackParams(new URLSearchParams('error=server_error'))).toEqual({
      status: 'error',
      error: 'server_error',
      errorDescription: null,
    })
  })

  it('缺少或为空的 code / state 判定非法', () => {
    expect(parseCallbackParams(new URLSearchParams('')).status).toBe('invalid')
    expect(parseCallbackParams(new URLSearchParams('code=x')).status).toBe('invalid')
    expect(parseCallbackParams(new URLSearchParams('state=y')).status).toBe('invalid')
    expect(parseCallbackParams(new URLSearchParams('code=&state=y')).status).toBe('invalid')
    expect(parseCallbackParams(new URLSearchParams('code=x&state=')).status).toBe('invalid')
  })
})

describe('state 与 verifier 存取', () => {
  it('stash 后分别 consume 取回并清除', () => {
    stashOAuthState('s1', 'v1')
    expect(consumeOAuthState()).toBe('s1')
    expect(consumeOAuthVerifier()).toBe('v1')
    expect(consumeOAuthState()).toBeNull()
    expect(consumeOAuthVerifier()).toBeNull()
  })

  it('未存过时返回 null', () => {
    expect(consumeOAuthState()).toBeNull()
    expect(consumeOAuthVerifier()).toBeNull()
  })

  it('记录授权前页面，回跳后取回并清除；只接受站内路径', () => {
    stashOAuthState('s1', 'v1', '/badges?badge=open_handed')
    expect(consumeOAuthReturnTo()).toBe('/badges?badge=open_handed')
    expect(consumeOAuthReturnTo()).toBeNull()

    stashOAuthState('s2', 'v2', 'https://evil.example.com/phish')
    expect(consumeOAuthReturnTo()).toBeNull()

    stashOAuthState('s3', 'v3', '//evil.example.com')
    expect(consumeOAuthReturnTo()).toBeNull()

    stashOAuthState('s4', 'v4')
    expect(consumeOAuthReturnTo()).toBeNull()
  })
})
