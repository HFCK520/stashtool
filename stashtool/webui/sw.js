// Service Worker（照 MP 的规矩：静态资源可缓存、数据一律 NetworkOnly）
// 版本号变化时清掉旧 cache；不预缓存任何东西，避免旧前端跟新后端打架。
const VERSION = 'v1'
const SHELL = `stashtool-shell-${VERSION}`
const ASSETS = `stashtool-assets-${VERSION}`

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(k => !k.endsWith(VERSION)).map(k => caches.delete(k)))
    await self.clients.claim()
    const clients = await self.clients.matchAll({ includeUncontrolled: true })
    clients.forEach(c => c.postMessage({ type: 'SW_UPDATED' }))
  })())
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  // 数据面与 Emby 协议面：永不进缓存
  if (url.pathname.startsWith('/admin/api/') || !url.pathname.startsWith('/admin')) return

  // 页面导航：network-first，离线回退到缓存的 index.html
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const resp = await fetch(req)
        const cache = await caches.open(SHELL)
        cache.put('/admin/index.html', resp.clone())
        return resp
      } catch {
        const cache = await caches.open(SHELL)
        const hit = await cache.match('/admin/index.html')
        return hit || Response.error()
      }
    })())
    return
  }

  // 带 hash 的静态资源：cache-first（文件名变了就是新文件）
  if (url.pathname.startsWith('/admin/assets/') || url.pathname.startsWith('/admin/icon-')) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSETS)
      const hit = await cache.match(req)
      if (hit) return hit
      const resp = await fetch(req)
      if (resp.ok) cache.put(req, resp.clone())
      return resp
    })())
  }
})
