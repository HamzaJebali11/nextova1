// WEEKLY TEST PRODUCTS: the week, the slots and the rules of the weekly card (pure functions, unit tested).
// Qatar time is UTC+3 all year (no summer time), so a Qatar date is the UTC date of (time + 3 hours).
// A week runs from the "Week starts on" day 00:00 to the day before it 23:59:59.999 Qatar time (default Sunday to
// Saturday). testWeekStart is saved as the exact moment the week starts (Qatar midnight = 21:00 UTC the day before).

export const QATAR_MS = 3 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000
export const SLOTS = 3
export const DEFAULTS = { weekStartsOn: 0, blueDotDay: 4, reminderDays: 5, restoreDays: 7 }
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const intIn = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d)

// the four settings, always valid (missing or broken = the default; the settings document is never rewritten)
export function testSettings(s = {}) {
  return {
    weekStartsOn: intIn(s?.testWeekStartsOn, 0, 6, DEFAULTS.weekStartsOn),
    blueDotDay: intIn(s?.testBlueDotDay, 0, 6, DEFAULTS.blueDotDay),
    reminderDays: intIn(s?.testResultReminderDays, 1, 60, DEFAULTS.reminderDays),
    restoreDays: intIn(s?.testRestoreDays, 1, 30, DEFAULTS.restoreDays),
  }
}

// the Qatar calendar day of a moment: { y, m (0-11), d, wd (0 = Sunday) }
export function qatarDay(ms) {
  const q = new Date(ms + QATAR_MS)
  return { y: q.getUTCFullYear(), m: q.getUTCMonth(), d: q.getUTCDate(), wd: q.getUTCDay() }
}

// the moment the week containing `ms` starts (a Date), for a week that starts on `startsOn` (0 = Sunday)
export function weekStartOf(ms, startsOn = 0) {
  const { y, m, d, wd } = qatarDay(ms)
  const back = (wd - startsOn + 7) % 7
  return new Date(Date.UTC(y, m, d - back) - QATAR_MS)
}

// { start, end (last moment), next (start of the next week) } of the week containing `ms`
export function weekOf(ms, startsOn = 0) {
  const start = weekStartOf(ms, startsOn)
  const next = new Date(start.getTime() + 7 * DAY)
  return { start, end: new Date(next.getTime() - 1), next }
}

// "Week of 20 to 26 December", "Week of 27 December to 2 January" (Qatar dates)
export function weekLabel(start) {
  const a = qatarDay(start.getTime())
  const b = qatarDay(start.getTime() + 6 * DAY)
  return a.m === b.m
    ? `Week of ${a.d} to ${b.d} ${MONTHS[b.m]}`
    : `Week of ${a.d} ${MONTHS[a.m]} to ${b.d} ${MONTHS[b.m]}`
}

// the ad link's week code YYYY-WW: the ISO week (and its year) of the 5th day of the week (Thursday when the week starts
// on Sunday), so a week that crosses the new year has one code
export function weekCode(start) {
  const t = qatarDay(start.getTime() + 4 * DAY)
  const date = new Date(Date.UTC(t.y, t.m, t.d))
  const wd = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - wd) // the Thursday of that ISO week
  const year = date.getUTCFullYear()
  const week = Math.ceil(((date - Date.UTC(year, 0, 1)) / DAY + 1) / 7)
  return `${year}-${String(week).padStart(2, '0')}`
}

// days since the week started (0 = the first day), Qatar calendar days
export const dayOfWeek = (ms, startsOn = 0) => (qatarDay(ms).wd - startsOn + 7) % 7

// the dot on the "Tests" pill: blue from the "Blue dot starts on" day to the end of the week while fewer than 3 run
export function blueDot(ms, running, { weekStartsOn = 0, blueDotDay = 4 } = {}) {
  if (running >= SLOTS) return false
  return dayOfWeek(ms, weekStartsOn) >= (blueDotDay - weekStartsOn + 7) % 7
}

// the product's visibility as the admin sees it (one of 'visible', 'ads', 'hidden', 'pending', 'archived')
export function visibilityOf(p) {
  if (p?.lifecycle === 'archived') return 'archived'
  if (p?.lifecycle === 'pending_delete' || p?.lifecycle === 'deleting') return 'pending'
  if (p?.isActive === false) return 'hidden'
  return p?.adsOnly === true ? 'ads' : 'visible'
}
// the flags that give a visibility back (restore / undo): only the three a person can choose
export function flagsFor(v) {
  if (v === 'hidden') return { isActive: false }
  if (v === 'ads') return { isActive: true, adsOnly: true }
  return { isActive: true }
}

// the slots of a week: the products of THIS week, oldest first; the first 3 fill the slots, the rest are extras
export function slotsOf(list) {
  const sorted = [...list].sort((a, b) => (new Date(a.testAddedAt || a.createdAt || 0) - new Date(b.testAddedAt || b.createdAt || 0))
    || String(a._id).localeCompare(String(b._id)))
  const slots = Array.from({ length: SLOTS }, (_, i) => sorted[i] || null)
  return { slots, extras: sorted.slice(SLOTS) }
}

// what each action may do (the server checks it again inside the database update, so two clicks cannot clash)
export function canDelete(p, now = Date.now()) {
  return !!p && p.isTest === true && p.testResult === 'lose'
    && (p.lifecycle === 'pending_delete' || p.lifecycle === 'deleting')
    && p.deleteAfter instanceof Date && p.deleteAfter.getTime() <= now
}

// archived (kept, hidden for ever) when anything refers to it; deleted for good only with no history at all
export function deleteOrArchive(counts) {
  return Object.values(counts || {}).some((n) => Number(n) > 0) ? 'archive' : 'delete'
}

// history: weeks (before this one) in which 3 products had ads running. weeks: Map(weekStartMs -> running count)
export function historyLine(weeks, currentStart, n = 12) {
  let full = 0
  for (let i = 1; i <= n; i++) {
    const start = currentStart.getTime() - i * 7 * DAY
    if ((weeks.get(start) || 0) >= SLOTS) full++
  }
  return { full, of: n }
}
