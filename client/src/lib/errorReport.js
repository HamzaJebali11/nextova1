// Sends browser errors (ErrorBoundary, window errors, unhandled promise rejections) to the server's
// System status page. Small, de-duplicated and limited to a few per minute per visitor. No form data,
// no customer details: only the error message (query strings, e-mails and long numbers removed), the page path and
// the build id (Round 22, B7: an error from an old build is obvious).
// Android in-app browser noise ("Java object is gone" from the WebView's own navigation_performance_logger_android) is
// not ours: it is never stored, only counted (one number per day, Round 22, B1).
import { BUILD_ID } from './appVersion'

const BASE = `${import.meta.env.VITE_API_URL || ''}/api/v1`
const sent = new Set()
let times = []

const NOISE = [/Java object is gone/i, /navigation_performance_logger_android/i, /Error invoking postMessage/i]
/** the WebView noise, or "Script error." without any stack (a script of another site) */
export function isNoise(message, stack) {
  const m = String(message || '')
  const s = String(stack || '')
  if (NOISE.some((r) => r.test(m) || r.test(s))) return true
  return m.trim() === 'Script error.' && !s.trim()
}

// no personal data: no query strings (they can hold phone numbers), no e-mails, no long digit runs
export function clean(text, max = 300) {
  return String(text || '')
    .replace(/\?[^\s)'"]*/g, '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]')
    .slice(0, max)
}

function post(body) {
  try {
    fetch(`${BASE}/system/client-errors`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true, credentials: 'omit' }).catch(() => {})
  } catch { /* never let error reporting cause an error */ }
}

let noiseSent = false
/** one WebView-noise count per page load (a number only, no details) */
export function countNoise() {
  if (noiseSent) return
  noiseSent = true
  post({ kind: 'noise', message: '' })
}

export function reportError(kind, message, stack) {
  try {
    if (isNoise(message, stack)) return countNoise()
    const msg = clean(message || 'Unknown error')
    const key = `${kind}|${msg}`
    if (sent.has(key)) return // the same error only once per page load
    const now = Date.now()
    times = times.filter((t) => now - t < 60000)
    if (times.length >= 3) return // at most 3 per minute
    sent.add(key)
    times.push(now)
    post({ kind, message: msg, page: window.location.pathname.slice(0, 200), build: BUILD_ID })
  } catch {
    // never let error reporting cause an error
  }
}

export function startErrorReporting() {
  window.addEventListener('error', (e) => {
    const stack = e.error?.stack || ''
    if (isNoise(e.message, stack) || isNoise(e.filename)) { countNoise(); e.preventDefault?.(); return }
    // errors from other sites' scripts (browser extensions, ad scripts) carry no message: skip them
    if (!e.message || e.message === 'Script error.') return
    reportError('error', `${e.message}${e.filename ? ` @ ${e.filename.split('/').pop()}:${e.lineno}` : ''}`, stack)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason
    if (isNoise(r?.message || r, r?.stack)) { countNoise(); e.preventDefault?.(); return }
    // network problems are already shown to the visitor as friendly messages
    if (r?.network || r?.status) return
    reportError('rejection', r?.message || String(r), r?.stack)
  })
}
