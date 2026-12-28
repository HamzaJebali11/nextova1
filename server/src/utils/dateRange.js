// ONE date range for every admin screen (Part 1). Qatar time (UTC+3 all year, no daylight saving).
// A range is two Qatar calendar days, both included: from 00:00:00.000 of `from` to 23:59:59.999 of `to`.
// In the database we query [startOf(from), startOf(to + 1 day)), which is exactly the same set of instants.
import { httpError } from './httpError.js'

const DAY = 86400000
const OFFSET = 3 * 3600000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export const MAX_DAYS = 366
// 'All time' (Round 16, all=1): from the page's first record to today. No 366-day limit then, but still a sane cap.
export const MAX_ALL_DAYS = 36600
export const COMPARE = ['none', 'previous', 'lastMonth']

const keyToMs = (k) => Date.parse(`${k}T00:00:00Z`)
const msToKey = (ms) => new Date(ms).toISOString().slice(0, 10)
export const qToday = (now = Date.now()) => msToKey(now + OFFSET)
export const qDayOf = (date) => msToKey(new Date(date).getTime() + OFFSET)
export const addDays = (k, n) => msToKey(keyToMs(k) + n * DAY)
export const startOf = (k) => new Date(`${k}T00:00:00+03:00`)            // 00:00:00.000 Qatar
export const endOf = (k) => new Date(startOf(k).getTime() + DAY - 1)      // 23:59:59.999 Qatar
export const isDayKey = (s) => typeof s === 'string' && DAY_RE.test(s) && !Number.isNaN(keyToMs(s)) && msToKey(keyToMs(s)) === s
export const daysIn = (from, to) => Math.round((keyToMs(to) - keyToMs(from)) / DAY) + 1

// the same day n calendar months away; a shorter month uses its last day (31 Mar - 1 month = 28 Feb / 29 Feb)
export function addMonths(k, n) {
  const [y, m, d] = k.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return msToKey(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last)))
}

// the period to compare with: 'previous' = the same number of days just before; 'lastMonth' = the same dates one month earlier
export function compareRange(from, to, mode) {
  if (mode === 'previous') { const n = daysIn(from, to); return { from: addDays(from, -n), to: addDays(from, -1) } }
  if (mode === 'lastMonth') return { from: addMonths(from, -1), to: addMonths(to, -1) }
  return null
}

// chart step (Round 16): up to 62 days daily, up to about 2 years (730 days) weekly, longer monthly
// (at most ~105 weekly points; monthly keeps even many years to a few hundred points)
export const granularity = (days) => (days <= 62 ? 'day' : days <= 730 ? 'week' : 'month')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmt = (k, year = true) => { const [y, m, d] = k.split('-').map(Number); return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ''}` }
// "10 Nov - 2 Dec 2026 (23 days)"; the year is written once when both days are in the same year
export function rangeText(from, to, withDays = true) {
  const same = from.slice(0, 4) === to.slice(0, 4)
  const body = from === to ? fmt(from) : `${fmt(from, !same)} - ${fmt(to)}`
  const n = daysIn(from, to)
  return withDays ? `${body} (${n} ${n === 1 ? 'day' : 'days'})` : body
}
export const BASIS = { delivered: 'by delivery date', placed: 'by order date', mixed: 'revenue by delivery date, orders by order date', ads: 'by ad entry date' }
export function rangeLabel(r, basis) {
  const parts = [r.all ? `All time (since ${fmt(r.from)})` : rangeText(r.from, r.to)]
  if (basis) parts.push(BASIS[basis] || basis)
  if (r.prev) parts.push(`compared with ${rangeText(r.prev.from, r.prev.to, false)}`)
  return parts.join(' | ')
}

const bad = (msg) => httpError(400, msg)

// Reads from / to / compare from a request query. STRICT: anything that is not a plain string in the right form is
// refused (arrays, objects, numbers, "2026-02-30", injection-style values...). Old parameters keep working: when
// neither from nor to is given, `fallback(today)` gives the range (or null = "use the old parameters").
export function parseRange(query = {}, { fallback = null, maxDays = MAX_DAYS, now = Date.now() } = {}) {
  const { from: f, to: t, compare: c, all: a } = query
  for (const [name, v] of [['from', f], ['to', t], ['compare', c], ['all', a]]) {
    if (v !== undefined && typeof v !== 'string') throw bad(`${name} must be a single value`)
  }
  if (c !== undefined && c !== '' && !COMPARE.includes(c)) throw bad('compare must be none, previous or lastMonth')
  if (a !== undefined && a !== '' && a !== '1' && a !== '0') throw bad('all must be 1 or 0')
  const all = a === '1' && f !== undefined
  const today = qToday(now)
  let from, to
  if (f === undefined && t === undefined) {
    const d = fallback ? fallback(today) : null
    if (!d) return null
    ;({ from, to } = d)
  } else {
    if (f === undefined || t === undefined) throw bad('Give both from and to (YYYY-MM-DD)')
    if (!isDayKey(f)) throw bad('from must be a real date written YYYY-MM-DD')
    if (!isDayKey(t)) throw bad('to must be a real date written YYYY-MM-DD')
    from = f; to = t
  }
  if (from > to) throw bad('From must not be after To')
  if (to > today) throw bad('To cannot be in the future')
  const days = daysIn(from, to)
  if (days > (all ? MAX_ALL_DAYS : maxDays)) throw bad(`Choose at most ${all ? MAX_ALL_DAYS : maxDays} days`)
  // All time has no earlier period: compare is always off
  const compare = !all && c && c !== 'none' ? c : 'none'
  const prev = compareRange(from, to, compare)
  return { from, to, days, start: startOf(from), end: startOf(addDays(to, 1)), compare, prev, granularity: granularity(days), all }
}

// the old "days=N" parameter (the last N days, today included) as a fallback range
export const lastDays = (raw, def = 30, max = 365, min = 1) => (t) => {
  const n = Math.min(max, Math.max(min, Number(raw) || def))
  return { from: addDays(t, -(n - 1)), to: t }
}

// the public part of a range for the JSON answers (the client shows it and checks it matches what it asked for)
export const rangeInfo = (r, basis) => ({ from: r.from, to: r.to, days: r.days, compare: r.compare, prev: r.prev, granularity: r.granularity, all: !!r.all, basis: basis || null, label: rangeLabel(r, basis) })

// runs fn(from, to) for the range and, when compare is on, for the comparison period
export async function withCompare(r, fn) {
  const [current, previous] = await Promise.all([fn(r.from, r.to), r.prev ? fn(r.prev.from, r.prev.to) : null])
  return { current, previous }
}

// change in % (null = "n/a": nothing to compare with, never infinity or a fake 100%)
export const pctChange = (now, before) => {
  const a = Number(now), b = Number(before)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null
  return Math.round(((a - b) / Math.abs(b)) * 1000) / 10
}
