// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { signTicket, verifyTicket } from './ticket'

const SECRET = 'session-secret'
const ticket = { username: 'vhxubo', updatedAt: '2026-12-09 12:00', sponsors: 3 }

describe('signTicket / verifyTicket', () => {
  it('签名后能解出原始字段', async () => {
    const raw = await signTicket(SECRET, ticket)
    expect(await verifyTicket(SECRET, raw)).toEqual(ticket)
  })

  it('换密钥或改内容都验不过', async () => {
    const raw = await signTicket(SECRET, ticket)
    expect(await verifyTicket('another-secret', raw)).toBeNull()

    const [body, mac] = raw.split('.') as [string, string]
    const tampered = `${body}.${mac.slice(0, -2)}${mac.slice(-2) === 'AA' ? 'BB' : 'AA'}`
    expect(await verifyTicket(SECRET, tampered)).toBeNull()
  })

  it('格式不对直接拒绝', async () => {
    expect(await verifyTicket(SECRET, '')).toBeNull()
    expect(await verifyTicket(SECRET, 'nodot')).toBeNull()
    expect(await verifyTicket(SECRET, '.onlymac')).toBeNull()
    expect(await verifyTicket(SECRET, 'onlybody.')).toBeNull()
  })

  it('改用户名会被签名挡住', async () => {
    const raw = await signTicket(SECRET, ticket)
    const [body, mac] = raw.split('.') as [string, string]
    const forged = btoa(JSON.stringify({ u: 'alice', t: ticket.updatedAt, s: 99, exp: 9e12 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    expect(await verifyTicket(SECRET, `${forged}.${mac}`)).toBeNull()
    expect(body).not.toBe(forged)
  })
})
