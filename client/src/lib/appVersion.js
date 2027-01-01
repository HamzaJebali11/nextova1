// Which build of the site is running, and is a newer one live? (Round 22, B2 + B4)
// BUILD_ID comes from vite.config.js (define); the build also writes /version.json with the same id. The page checks
// that file every 5 minutes and when the tab is shown again (never from the cache). A newer id means "a deploy
// happened while this page was open": the admin shows a slim "New version" bar, the storefront reloads quietly on
// the next page change. Nothing ever reloads while someone is typing (isBusy).
import { session } from './safeStorage.js'

/* global __BUILD_ID__ */
export const BUILD_ID = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev'

// ---- "is someone typing?" ----
// Any typing in a form field marks the page as busy until the visitor moves to another page (or sends the form,
// which also changes the page). A focused text field is busy too.
let typedPath = null
const EDITABLE = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]), textarea, select, [contenteditable="true"]'
if (typeof document !== 'undefined') {
  document.addEventListener('input', (e) => {
    const el = e.target
    if (!el?.matches?.(EDITABLE) || el.closest?.('[data-search], [role=search]')) return // a search box is not a form
    typedPath = window.location.pathname
  }, true)
}
export function isBusy() {
  try {
    const a = document.activeElement
    if (a && a.matches?.(EDITABLE) && !a.closest?.('[data-search], [role=search]') && a.value) return true
    if (typedPath && typedPath === window.location.pathname) return true
  } catch { /* never block on an error */ }
  return false
}
/** the page was left (or the form sent): typing no longer counts */
export const clearBusy = () => { typedPath = null }

// ---- one guarded reload (never a loop) ----
// At most one automatic reload per minute per tab. When the tab storage does not work, no automatic reload at all
// (the guard could not survive the reload, so it could loop): the friendly screen or the bar shows instead.
const GUARD = 'nx_reload_at'
export function reloadOnce(reason = 'chunk') {
  try {
    if (isBusy()) { markNewVersion(); return false }
    const last = Number(session.get(GUARD) || 0)
    if (last && Date.now() - last < 60_000) return false
    if (!session.set(GUARD, String(Date.now()))) return false
    session.set('nx_reload_why', reason)
    window.location.reload()
    return true
  } catch {
    return false
  }
}

// ---- a chunk error taken care of by lazyWithRetry (so the Vite event does not reload on top of it) ----
let handledAt = 0
export const markChunkHandled = () => { handledAt = Date.now() }

// ---- new version ----
let newer = false
const listeners = new Set()
export function markNewVersion() {
  if (newer) return
  newer = true
  listeners.forEach((fn) => { try { fn(true) } catch { /* a listener never breaks the check */ } })
}
export const hasNewVersion = () => newer
export function onNewVersion(fn) {
  listeners.add(fn)
  if (newer) fn(true)
  return () => listeners.delete(fn)
}

export async function checkVersion() {
  if (BUILD_ID === 'dev' || typeof fetch === 'undefined') return false
  try {
    const r = await fetch('/version.json', { cache: 'no-store', credentials: 'omit' })
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return false
    const d = await r.json()
    if (d?.id && d.id !== BUILD_ID) { markNewVersion(); return true }
  } catch { /* offline or blocked: try again later */ }
  return false
}

let started = false
export function startVersionWatch() {
  if (started || typeof window === 'undefined') return
  started = true
  setInterval(checkVersion, 5 * 60 * 1000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion() })
  // Vite's own signal that a chunk of the old build is gone: the same guarded reload (the error goes on to
  // lazyWithRetry when no reload happens, so the visitor still sees the friendly screen, never a blank page)
  // Vite fires it for every failed dynamic import. A lazy page handles its own failure (retry, then one reload), so
  // the reload here only happens when nothing else took the error within 1.5 s (an import outside lazyWithRetry).
  window.addEventListener('vite:preloadError', () => {
    markNewVersion()
    const at = Date.now()
    setTimeout(() => { if (handledAt < at) reloadOnce('preload') }, 1500)
  })
}

/** storefront, on a page change: load the new version now when nobody is typing (once per new version) */
const hasDraft = () => {
  const d = session.getJSON('nx_order_draft', null) // what a customer typed in the order form (OrderForm.jsx)
  return !!d && typeof d === 'object' && Object.values(d).some((v) => typeof v === 'string' ? v.trim() : v && typeof v === 'object' && Object.keys(v).length)
}
export function applyOnNavigation() {
  if (!newer || isBusy() || hasDraft()) return false
  if (session.get('nx_applied_for') === BUILD_ID) return false // already tried from this build: no second reload
  if (!session.set('nx_applied_for', BUILD_ID)) return false
  window.location.reload()
  return true
}
