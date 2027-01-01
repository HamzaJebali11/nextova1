// Pure rules of the admin night mode (Round 22): no React, no browser storage, so they are unit tested
// (themeRules.test.js) and the same rules are written out in index.html for the first paint.
export const MODES = ['light', 'dark', 'auto', 'scheduled']
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
export const DEFAULT_PREF = { mode: 'light', from: '19:00', to: '06:00' }
export function cleanPref(v) {
  const p = v && typeof v === 'object' ? v : {}
  return {
    mode: MODES.includes(p.mode) ? p.mode : 'light',
    from: TIME.test(p.from) ? p.from : DEFAULT_PREF.from,
    to: TIME.test(p.to) ? p.to : DEFAULT_PREF.to,
  }
}

const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
/** minutes since midnight in Qatar (UTC+3, no daylight saving) */
export const qatarMinutes = (d = new Date()) => ((d.getUTCHours() + 3) % 24) * 60 + d.getUTCMinutes()
/** dark inside [from, to) Qatar time; a window that crosses midnight (19:00 -> 06:00) works too; from = to: never dark */
export function inSchedule(pref, d = new Date()) {
  const f = mins(pref.from)
  const t = mins(pref.to)
  const now = qatarMinutes(d)
  if (f === t) return false
  return f < t ? now >= f && now < t : now >= f || now < t
}
const systemDark = () => {
  try { return !!window.matchMedia?.('(prefers-color-scheme: dark)').matches } catch { return false }
}
/** 'dark' or 'light' for a choice at a moment */
export function resolveTheme(pref, d = new Date(), sysDark = systemDark()) {
  if (pref.mode === 'dark') return 'dark'
  if (pref.mode === 'auto') return sysDark ? 'dark' : 'light'
  if (pref.mode === 'scheduled') return inSchedule(pref, d) ? 'dark' : 'light'
  return 'light'
}

// the admin pages, except the printable slips (paper is always light)
export const isThemedPath = (p) => (p === '/admin' || p.startsWith('/admin/')) && !p.startsWith('/admin/print')
