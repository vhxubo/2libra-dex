import { LATEST_UPDATED_AT } from '@/features/changelog/data'

// 最近更新日期写进 SW 脚本地址：当天有更新即触发浏览器安装新 SW，配合 sw.js 中带日期的外壳缓存名刷新静态资源。
const SERVICE_WORKER_URL = `/sw.js?updated=${encodeURIComponent(LATEST_UPDATED_AT)}`

/**
 * 注册 PWA Service Worker（离线外壳 + 徽章图标缓存）。
 * 注册失败（非安全上下文、隐私模式、浏览器不支持）时静默降级，不影响页面功能。
 */
export function registerPwa(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

  const register = () => {
    navigator.serviceWorker.register(SERVICE_WORKER_URL).catch(() => {
      // 缓存是增强项，注册失败不提示用户
    })
  }

  // 放到 load 之后，避免与首屏资源竞争
  if (document.readyState === 'complete') {
    register()
  } else {
    window.addEventListener('load', register, { once: true })
  }
}
