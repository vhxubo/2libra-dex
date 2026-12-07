/**
 * 2Libra 图鉴 Service Worker：PWA 离线外壳 + 徽章图标本地缓存。
 *
 * - 应用外壳：install 预缓存；导航 network-first，离线回退 index.html；静态资源 cache-first；
 *   缓存名带最近更新日期，当天有更新时整体失效并清理旧缓存。
 * - 徽章图标：cache-first，永久缓存（图标只增不改，不回源校验）。
 * - API 与非同源请求一律放行，避免缓存会话等动态数据。
 */
/**
 * 最近更新日期由注册地址 /sw.js?updated=<YYYY-MM-DD> 传入。
 * 日期变化时脚本地址随之变化，浏览器会安装新 SW；外壳缓存名带日期，
 * 避免更新后的页面仍命中旧版 assets。无日期的旧注册沿用 legacy 缓存名。
 */
const SW_UPDATED_AT =
  new URL(self.location.href ?? `${self.location.origin}/sw.js`).searchParams.get('updated') ||
  'legacy'
const ICON_CACHE = 'badge-icons-v1'
const SHELL_CACHE = `2libra-shell-${SW_UPDATED_AT}`
const LEGACY_SHELL_CACHE = '2libra-shell-v1'
const CACHE_PREFIXES = ['badge-icons-', '2libra-shell-']
const SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
]

/** 图标上游：2libra 的 R2 桶；同源 /api/badge-icon 是 CORS 兜底代理。 */
const ICON_HOST = 'r2.2libra.com'
const ICON_PATH_PREFIX = '/badge/'
const ICON_PROXY_PATH = '/api/badge-icon'

/** 判断是否属于徽章图标请求。 */
function isBadgeIconRequest(url) {
  if (url.pathname === ICON_PROXY_PATH) return true
  return url.hostname === ICON_HOST && url.pathname.startsWith(ICON_PATH_PREFIX)
}

/** 命中即返回；未命中则回源并写入缓存。失败响应不缓存，便于新增图标后重试。 */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName)
  const hit = await cache.match(request)
  if (hit !== undefined) return hit
  const response = await fetch(request)
  if (response.ok || response.type === 'opaque') {
    await cache.put(request, response.clone())
  }
  return response
}

/** 导航优先走网络保证页面最新；离线时用缓存的 SPA 外壳响应任意路由。 */
async function networkFirstDocument(request) {
  const cache = await caches.open(SHELL_CACHE)
  try {
    const response = await fetch(request)
    if (response.ok) await cache.put('/index.html', response.clone())
    return response
  } catch {
    const cached = (await cache.match('/index.html')) ?? (await cache.match('/'))
    if (cached !== undefined) return cached
    return new Response('离线不可用', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE)
      // 单个资源失败不阻断安装；其余资源仍可离线使用
      await Promise.all(
        SHELL_URLS.map(async (url) => {
          try {
            await cache.add(url)
          } catch {
            // 忽略：离线外壳是增强项
          }
        }),
      )
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter(
            (name) =>
              CACHE_PREFIXES.some((prefix) => name.startsWith(prefix)) &&
              name !== ICON_CACHE &&
              name !== SHELL_CACHE &&
              name !== LEGACY_SHELL_CACHE,
          )
          .map((name) => caches.delete(name)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  let url
  try {
    url = new URL(request.url)
  } catch {
    return
  }

  // 图标：永久缓存，优先级高于同源判断（上游为跨源 R2）
  if (isBadgeIconRequest(url)) {
    event.respondWith(cacheFirst(request, ICON_CACHE))
    return
  }

  // 只接管同源静态资源；API、会话与非同源请求直接放行
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(networkFirstDocument(request))
    return
  }

  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(cacheFirst(request, SHELL_CACHE))
  }
})
