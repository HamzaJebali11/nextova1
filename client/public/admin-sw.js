/* Nextova ADMIN service worker (scope /admin only; registered by the admin, never by the shop).
   It ONLY shows push notifications and sets the Home Screen icon badge. It has no "fetch" handler: it never caches,
   intercepts or changes any request, so the shop and the admin load exactly as without it.
   iPhone rule: every push must show a notification (no silent pushes), so a notification is always shown. */
'use strict'

self.addEventListener('install', () => { self.skipWaiting() })
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })

const text = (v, max, fallback) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fallback)

function setBadge(count) {
  try {
    const nav = self.navigator
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return Promise.resolve()
    if (count > 0 && nav.setAppBadge) return nav.setAppBadge(count).catch(() => {})
    if (count === 0 && nav.clearAppBadge) return nav.clearAppBadge().catch(() => {})
  } catch (e) { /* badges are optional */ }
  return Promise.resolve()
}

self.addEventListener('push', (event) => {
  let d = {}
  try { d = event.data ? event.data.json() : {} } catch (e) { d = {} }
  const url = typeof d.url === 'string' && /^\/admin(\/|\?|$)/.test(d.url) ? d.url : '/admin/orders'
  const title = text(d.title, 80, 'Nextova admin')
  const options = {
    body: text(d.body, 160, 'Something new in the admin'),
    tag: text(d.tag, 64, 'nextova-admin'),
    icon: '/web-app-manifest-192x192.png',
    badge: '/favicon-96x96.png',
    data: { url },
    renotify: true,
  }
  event.waitUntil(Promise.all([self.registration.showNotification(title, options), setBadge(d.count)]))
})

// a tap opens the order (in the admin window that is already open, or a new one)
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data && event.notification.data.url ? event.notification.data.url : '/admin/orders', self.location.origin)
  if (target.origin !== self.location.origin || !target.pathname.startsWith('/admin')) return
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of all) {
      if (new URL(c.url).pathname.startsWith('/admin') && 'focus' in c) {
        try { await c.navigate(target.href) } catch (e) { /* not controlled yet: focus only */ }
        return c.focus()
      }
    }
    return self.clients.openWindow(target.href)
  })())
})
