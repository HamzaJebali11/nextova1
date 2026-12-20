// ADMIN WEB PUSH on this device (Settings › "Notifications on this phone") and the Home Screen icon badge.
// - The service worker /admin-sw.js is registered with scope /admin only (never for the shop) and has no fetch handler.
// - Permission is only asked inside a tap (iPhone rule). Nothing here throws into the page: every call is wrapped.
import { api } from '../../lib/api'

const SW_URL = '/admin-sw.js'
const SCOPE = '/admin'

const ua = () => { try { return navigator.userAgent || '' } catch { return '' } }
export const isIOS = () => /iPhone|iPad|iPod/.test(ua()) || (/Macintosh/.test(ua()) && typeof document !== 'undefined' && 'ontouchend' in document)
// iOS version from the user agent ("OS 16_3" / "Version/16.3"), or null
export function iosVersion() {
  const m = /OS (\d+)[_.](\d+)/.exec(ua()) || /Version\/(\d+)\.(\d+)/.exec(ua())
  return m ? Number(m[1]) + Number(m[2]) / 100 : null
}
export function isStandalone() {
  try { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true } catch { return false }
}
const supported = () => {
  try { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window } catch { return false }
}

// what this device can do: { state, message }
//   unsupported | old-ios | not-installed | blocked | ready (can ask) | enabled
export async function deviceState() {
  try {
    if (isIOS()) {
      const v = iosVersion()
      if (v !== null && v < 16.04) return { state: 'old-ios', message: `This iPhone runs iOS ${Math.floor(v)}.${Math.round((v % 1) * 100)}. Notifications for web apps need iOS 16.4 or newer (Settings › General › Software Update).` }
      if (!isStandalone()) return { state: 'not-installed', message: 'Add to Home Screen first: open the admin in Safari, tap Share, then "Add to Home Screen", and open Nextova Admin from its icon.' }
    }
    if (!supported()) return { state: 'unsupported', message: 'This browser cannot receive notifications from the admin.' }
    if (Notification.permission === 'denied') {
      return { state: 'blocked', message: isIOS() ? 'Notifications are blocked: open iPhone Settings › Notifications › Nextova Admin and allow them.' : 'Notifications are blocked for this site: allow them in the browser’s site settings (the lock icon next to the address).' }
    }
    const sub = await currentSubscription()
    if (sub && Notification.permission === 'granted') return { state: 'enabled', message: 'Notifications are on for this device.' }
    return { state: 'ready', message: 'Notifications are off on this device.' }
  } catch {
    return { state: 'unsupported', message: 'This browser cannot receive notifications from the admin.' }
  }
}

async function registration() {
  if (!('serviceWorker' in navigator)) return null
  const existing = await navigator.serviceWorker.getRegistration(SCOPE)
  if (existing) return existing
  return navigator.serviceWorker.register(SW_URL, { scope: SCOPE })
}
async function currentSubscription() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration(SCOPE)
    return reg ? await reg.pushManager.getSubscription() : null
  } catch {
    return null
  }
}

const keyBytes = (b64) => {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(s + '='.repeat((4 - (s.length % 4)) % 4))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}
const subBody = (sub) => {
  const j = sub.toJSON()
  return { endpoint: j.endpoint, keys: { p256dh: j.keys?.p256dh, auth: j.keys?.auth } }
}

// MUST be called from a tap (the permission prompt). Returns { ok, message }
export async function enablePush(publicKey) {
  try {
    if (!publicKey) return { ok: false, message: 'Notifications are not set up on the server yet.' }
    // only synchronous checks before the prompt: iPhone Safari shows it only straight from the tap
    if (isIOS() && iosVersion() !== null && iosVersion() < 16.04) return { ok: false, message: 'Notifications for web apps need iOS 16.4 or newer.' }
    if (isIOS() && !isStandalone()) return { ok: false, message: 'Add to Home Screen first, then open Nextova Admin from its icon.' }
    if (!supported()) return { ok: false, message: 'This browser cannot receive notifications from the admin.' }
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') return { ok: false, message: permission === 'denied' ? (await deviceState()).message : 'Permission was not given.' }
    const reg = await registration()
    await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
    await api('/push/subscribe', { method: 'POST', body: subBody(sub) })
    return { ok: true, message: 'Notifications are on for this device.' }
  } catch (e) {
    return { ok: false, message: e?.message ? `Could not switch notifications on: ${e.message}` : 'Could not switch notifications on.' }
  }
}

export async function disablePush() {
  try {
    const sub = await currentSubscription()
    if (sub) {
      const { endpoint } = sub.toJSON()
      await sub.unsubscribe().catch(() => {})
      await api('/push/unsubscribe', { method: 'POST', body: { endpoint } }).catch(() => {})
    }
    return { ok: true, message: 'Notifications are off on this device.' }
  } catch {
    return { ok: false, message: 'Could not switch notifications off.' }
  }
}

export async function testPush() {
  const sub = await currentSubscription()
  if (!sub) throw new Error('This device is not subscribed yet.')
  return api('/push/test', { method: 'POST', body: { endpoint: sub.toJSON().endpoint } })
}

// on every admin start: a subscription the browser renewed by itself is sent to the server again (upsert)
export async function refreshPush() {
  try {
    if (!supported() || Notification.permission !== 'granted') return
    const sub = await currentSubscription()
    if (sub) await api('/push/subscribe', { method: 'POST', body: subBody(sub) })
  } catch { /* the Settings card shows the state */ }
}
// the device has push switched on (used to stay quiet when the page is hidden: the push covers it)
export async function pushOnHere() {
  try { return supported() && Notification.permission === 'granted' && !!(await currentSubscription()) } catch { return false }
}

// THE red number on the Home Screen icon = the red circle on Orders (same server count). 0 clears it.
export function setIconBadge(count) {
  try {
    const n = Number(count)
    if (!Number.isInteger(n) || n < 0) return
    if (n > 0 && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {})
    else if (n === 0 && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {})
  } catch { /* badges are optional */ }
}
