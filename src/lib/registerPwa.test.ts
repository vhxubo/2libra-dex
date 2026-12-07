import { describe, expect, it, vi } from 'vitest'
import { LATEST_UPDATED_AT } from '@/features/changelog/data'
import { registerPwa } from './pwa'

describe('registerPwa', () => {
  it('注册地址携带最近更新日期，当天有更新时触发 SW 更新', () => {
    const register = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register },
    })

    registerPwa()
    if (document.readyState !== 'complete') window.dispatchEvent(new Event('load'))

    expect(register).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledWith(`/sw.js?updated=${LATEST_UPDATED_AT}`)
  })
})
