// ONE date range for every admin screen (Part 1). The same rules as server/src/utils/dateRange.js:
// Qatar calendar days (UTC+3), From 00:00:00 to To 23:59:59.999, both days included, at most 366 days, never in the future.
const DAY = 86400000
export const MAX_DAYS = 366
const keyToMs = (k) => Date.parse(`${k}T00:00:00Z`)
const msToKey = (ms) => new Date(ms).toISOString().slice(0, 10)
export const qToday = () => msToKey(Date.now() + 3 * 3600000)
export const addDays = (k, n) => msToKey(keyToMs(k) + n * DAY)
export const daysIn = (from, to) => Math.round((keyToMs(to) - keyToMs(from)) / DAY) + 1
export const isDayKey = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(keyToMs(s)) && msToKey(keyToMs(s)) === s
// the store's week starts on SATURDAY (as in Reports)
export const weekStart = (k) => addDays(k, -((new Date(keyToMs(k)).getUTCDay() + 1) % 7))
export function addMonths(k, n) {
  const [y, m, d] = k.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return msToKey(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last)))
}
export function compareRange(from, to, mode) {
  if (mode === 'previous') { const n = daysIn(from, to); return { from: addDays(from, -n), to: addDays(from, -1) } }
  if (mode === 'lastMonth') return { from: addMonths(from, -1), to: addMonths(to, -1) }
  return null
}
// chart step (Round 16, the same as the server): up to 62 days daily, up to ~2 years weekly, longer monthly
export const granularity = (days) => (days <= 62 ? 'day' : days <= 730 ? 'week' : 'month')

// [key, label, short label for the quick buttons]
export const PRESETS = [
  ['today', 'Today', 'Day'], ['yesterday', 'Yesterday'], ['week', 'This week', 'Week'], ['month', 'This month', 'Month'],
  ['lastMonth', 'Last month'], ['last7', 'Last 7 days'], ['last30', 'Last 30 days'], ['lastN', 'Last N days'],
  ['restock', 'Since last restock'], ['custom', 'Custom'],
]
export const COMPARES = [['previous', 'Previous period'], ['lastMonth', 'Same period last month']]

// a valid restock date: a real day, not in the future, not empty
export const restockOk = (d, today = qToday()) => isDayKey(d) && d <= today

// the dates of a preset (today = Qatar today). null = the preset cannot be used (for example no restock date)
export function presetRange(preset, { n = 10, restock = '', custom = null, today = qToday() } = {}) {
  switch (preset) {
    case 'today': return { from: today, to: today }
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y } }
    case 'week': return { from: weekStart(today), to: today }
    case 'month': return { from: `${today.slice(0, 7)}-01`, to: today }
    case 'lastMonth': { const f = addMonths(`${today.slice(0, 7)}-01`, -1); return { from: f, to: addDays(`${today.slice(0, 7)}-01`, -1) } }
    case 'last7': return { from: addDays(today, -6), to: today }
    case 'last30': return { from: addDays(today, -29), to: today }
    case 'lastN': { const k = clampN(n); return { from: addDays(today, -(k - 1)), to: today } }
    case 'restock': {
      if (!restockOk(restock, today)) return null
      // a restock longer ago than 366 days: the last 366 days (the most a range can hold)
      return { from: daysIn(restock, today) > MAX_DAYS ? addDays(today, -(MAX_DAYS - 1)) : restock, to: today }
    }
    case 'custom': return custom
    default: return null
  }
}
export const clampN = (n) => Math.min(MAX_DAYS, Math.max(1, Math.round(Number(n)) || 10))

// a clear message, or '' when the range is fine
export function rangeProblem(from, to, today = qToday()) {
  if (!isDayKey(from) || !isDayKey(to)) return 'Choose both dates.'
  if (from > to) return 'From must not be after To.'
  if (to > today) return 'To cannot be in the future.'
  if (daysIn(from, to) > MAX_DAYS) return `Choose at most ${MAX_DAYS} days (this range has ${daysIn(from, to)}).`
  return ''
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const fmtDay = (k, year = true) => { const [y, m, d] = k.split('-').map(Number); return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ''}` }
// "10 Nov - 2 Dec 2026 (23 days)"
export function rangeText(from, to, withDays = true) {
  const same = from.slice(0, 4) === to.slice(0, 4)
  const body = from === to ? fmtDay(from) : `${fmtDay(from, !same)} - ${fmtDay(to)}`
  const n = daysIn(from, to)
  return withDays ? `${body} (${n} ${n === 1 ? 'day' : 'days'})` : body
}

// change in % ; null = n/a (nothing to compare with: never infinity or a fake 100%)
export const pctChange = (now, before) => {
  const a = Number(now), b = Number(before)
  if (before === null || before === undefined || !Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null
  return Math.round(((a - b) / Math.abs(b)) * 1000) / 10
}

// ---- chart buckets ----
// index of a day inside the range: day = days from the start, week = 7-day blocks from the start (the previous period
// gets the same blocks from ITS start, so both line up by day number), month = calendar months from the start month
function bucketIndex(day, from, g) {
  if (g === 'day') return daysIn(from, day) - 1
  if (g === 'week') return Math.floor((daysIn(from, day) - 1) / 7)
  const [y, m] = day.split('-').map(Number), [fy, fm] = from.split('-').map(Number)
  return (y * 12 + m) - (fy * 12 + fm)
}
function bucketStart(i, from, g) {
  if (g === 'day') return addDays(from, i)
  if (g === 'week') return addDays(from, i * 7)
  return i === 0 ? from : addMonths(`${from.slice(0, 7)}-01`, i)
}
const r2 = (n) => Math.round(n * 100) / 100
// rows: daily rows { day, ...numbers }; keys: the numbers to add up. prevRows (optional): the comparison period,
// added as prev_<key> on the bucket with the same index. Totals of the buckets = totals of the rows.
export function bucketize(rows, from, to, keys, { g = granularity(daysIn(from, to)), prevRows = null, prevFrom = null } = {}) {
  const n = bucketIndex(to, from, g) + 1
  const out = Array.from({ length: n }, (_, i) => {
    const start = bucketStart(i, from, g)
    const end = i === n - 1 ? to : addDays(bucketStart(i + 1, from, g), -1)
    const name = g === 'month' ? `${MONTHS[Number(start.slice(5, 7)) - 1]} ${start.slice(2, 4)}` : fmtDay(start, false)
    const full = g === 'day' ? fmtDay(start) : `${fmtDay(start, start.slice(0, 4) !== end.slice(0, 4))} - ${fmtDay(end)}`
    return { key: start, name, full, ...Object.fromEntries(keys.map((k) => [k, 0])) }
  })
  for (const r of rows) {
    if (r.day < from || r.day > to) continue
    const b = out[bucketIndex(r.day, from, g)]
    for (const k of keys) b[k] += Number(r[k]) || 0
  }
  if (prevRows && prevFrom) {
    for (const b of out) for (const k of keys) b[`prev_${k}`] = 0
    for (const r of prevRows) {
      const i = bucketIndex(r.day, prevFrom, g)
      if (i < 0 || i >= n) continue
      for (const k of keys) out[i][`prev_${k}`] += Number(r[k]) || 0
    }
  }
  for (const b of out) for (const k of Object.keys(b)) if (typeof b[k] === 'number') b[k] = r2(b[k])
  return out
}
export const STEP_LABEL = { day: 'daily', week: 'weekly (7-day blocks from the first day)', month: 'monthly' }
