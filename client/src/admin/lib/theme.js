// Admin night mode "Graphite" (Round 22, Part 1). ONLY the admin (/admin/...): the storefront never gets it.
// Modes: light (default for everyone until chosen), dark, auto (follows the phone / computer), scheduled (dark between
// two Qatar times, 19:00 -> 06:00 by default). The choice is kept on THIS device (lib/safeStorage.js, key nx_admin_theme);
// each device has its own. index.html runs the same rule before the first paint (no white flash); this module keeps it
// up to date while the admin is open, and takes it away when an admin page is left.
import { useSyncExternalStore } from 'react'
import { local } from '../../lib/safeStorage.js'
import { MODES, DEFAULT_PREF, cleanPref, inSchedule, qatarMinutes, resolveTheme, isThemedPath } from './themeRules'
export { MODES, DEFAULT_PREF, cleanPref, inSchedule, qatarMinutes, resolveTheme, isThemedPath }
export const THEME_KEY = 'nx_admin_theme'
// reduce motion: the system setting or the admin "Reduce animations" switch (same key as lib/motion.js; read here so
// the storefront bundle never loads the admin motion module)
const reduced = () => {
  if (local.get('nx_reduce_motion') === '1') return true
  try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches } catch { return false }
}
const META_DARK = '#262A33'
const META_LIGHT = '#ffffff' // index.html's value
export const readPref = () => cleanPref(local.getJSON(THEME_KEY, null))

function setMeta(theme) {
  try {
    let m = document.querySelector('meta[name="theme-color"]')
    if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m) }
    m.content = theme === 'dark' ? META_DARK : META_LIGHT
  } catch { /* optional */ }
}
/** put the theme on <html> (or take it away with null: storefront) */
export function paint(theme) {
  const root = document.documentElement
  if (theme === 'dark') {
    root.setAttribute('data-admin-theme', 'dark')
    root.style.colorScheme = 'dark'
  } else {
    root.removeAttribute('data-admin-theme')
    root.style.colorScheme = ''
    document.getElementById('nx-theme-first')?.remove() // index.html's first-paint colours
  }
  setMeta(theme)
}
export const painted = () => (document.documentElement.getAttribute('data-admin-theme') === 'dark' ? 'dark' : 'light')

// ---- store ----
let pref = readPref()
let active = false // an admin page is open
const listeners = new Set()
const notify = () => listeners.forEach((f) => f())
const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f) }
export const usePref = () => useSyncExternalStore(subscribe, () => pref, () => pref)
export const useResolved = () => useSyncExternalStore(subscribe, () => (active ? painted() : 'light'), () => 'light')

const fadeMs = 800
function blend(apply) {
  // no View Transitions: an 800 ms colour blend on the admin only
  const root = document.documentElement
  root.classList.add('nx-theme-fade')
  apply()
  clearTimeout(blend.t)
  blend.t = setTimeout(() => root.classList.remove('nx-theme-fade'), fadeMs + 60)
}

/**
 * Switch to a theme. origin: the tapped element (the circle starts at its centre); without it (auto / schedule
 * changes) a soft blend. Reduced motion (system or the admin switch): instant.
 */
function show(next, origin) {
  if (next === painted()) { notify(); return }
  const apply = () => { paint(next); notify() }
  if (reduced()) { apply(); return }
  const root = document.documentElement
  if (!origin || typeof document.startViewTransition !== 'function') { blend(apply); return }
  const r = origin.getBoundingClientRect?.()
  const x = r ? r.left + r.width / 2 : window.innerWidth / 2
  const y = r ? r.top + r.height / 2 : 0
  const far = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  root.style.setProperty('--nx-vt-x', `${x}px`)
  root.style.setProperty('--nx-vt-y', `${y}px`)
  root.style.setProperty('--nx-vt-r', `${Math.ceil(far)}px`)
  // the knob slides and the track cross-fades on their own layers (names only during the switch: no duplicates)
  const knob = origin.querySelector?.('.nx-theme-knob')
  const track = origin.querySelector?.('.nx-theme-track')
  if (knob) knob.style.viewTransitionName = 'nx-theme-knob'
  if (track) track.style.viewTransitionName = 'nx-theme-track'
  root.classList.add('nx-theme-vt')
  const done = () => {
    root.classList.remove('nx-theme-vt')
    for (const k of ['--nx-vt-x', '--nx-vt-y', '--nx-vt-r']) root.style.removeProperty(k)
    if (knob) knob.style.viewTransitionName = ''
    if (track) track.style.viewTransitionName = ''
  }
  try {
    const vt = document.startViewTransition(() => {
      paint(next)
      // the switch's own state follows at once inside the new picture
      origin.setAttribute?.('aria-checked', next === 'dark' ? 'true' : 'false')
    })
    vt.finished.then(done, done)
    vt.updateCallbackDone.then(notify, notify)
  } catch {
    done()
    apply()
  }
}

/** save a new choice (this device) and show it */
export function setPref(next, origin) {
  pref = cleanPref({ ...pref, ...next })
  local.setJSON(THEME_KEY, pref)
  if (active) show(resolveTheme(pref), origin)
  else notify()
}

// ---- follow the device (auto), the clock (scheduled) and the other tabs ----
let timer = 0
let mq = null
const recheck = () => { if (active) show(resolveTheme(pref)) }
const onStorage = (e) => {
  if (e.key !== THEME_KEY) return
  pref = readPref()
  recheck()
}
/** called when the route changes: on an admin page the theme is on, elsewhere it is removed */
export function setAdminActive(on) {
  if (on === active) return
  active = on
  if (on) {
    pref = readPref()
    paint(resolveTheme(pref)) // no reveal on the first load (index.html already painted it)
    document.getElementById('nx-theme-first')?.remove() // the stylesheet has the same colours now
    try { mq = window.matchMedia?.('(prefers-color-scheme: dark)'); mq?.addEventListener?.('change', recheck) } catch { mq = null }
    timer = setInterval(recheck, 30_000) // the 19:00 / 06:00 change within 30 seconds
    window.addEventListener('storage', onStorage)
  } else {
    paint(null)
    mq?.removeEventListener?.('change', recheck)
    clearInterval(timer)
    window.removeEventListener('storage', onStorage)
  }
  notify()
}
