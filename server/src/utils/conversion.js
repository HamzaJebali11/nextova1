// CONVERSION RATE: ONE definition for every admin screen (Dashboard, Insights, Visitors, Reports, Business health and
// the Excel files). Nothing else computes it.
//   conversion = orders placed in the period ÷ unique visitors in the same period
//   orders  = every order CREATED in the period (Qatar days, by the day it was received): website orders, the orders you
//             register yourself (WhatsApp, Messenger, Instagram, phone, other) and the recovered unfinished checkouts.
//             Cancelled orders are not counted. Returned / failed deliveries are counted (they were real orders).
//   visitors = distinct visitor ids seen on the site in the period (bots and admin pages are never counted).
// `sources` chooses the orders counted (the "Include manual (WhatsApp) orders" switch: website only = the old rate).
// One aggregation for the orders and one for the visitors (database, not loops); cached like the other numbers and
// emptied after every order change (routes.js), so a manual order you register counts at once.
import Order from '../modules/orders/order.model.js'
import Visit from '../modules/stats/stats.model.js'
import { cached } from '../modules/analytics/charts.js'
import { httpError } from './httpError.js'

const TZ = 'Asia/Qatar'
const DAY = 86400000
const keyToMs = (k) => Date.parse(`${k}T00:00:00Z`)
const msToKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const addDays = (k, n) => msToKey(keyToMs(k) + n * DAY)
const startOf = (k) => new Date(`${k}T00:00:00+03:00`)

// the sources an order can have. Manual orders always had one ("Order came from" on Register an order).
export const MANUAL_SOURCES = ['whatsapp', 'messenger', 'instagram', 'phone', 'other']
export const SOURCES = ['website', 'recovered', ...MANUAL_SOURCES]
export const SOURCE_LABELS = {
  website: 'Website', recovered: 'Recovered (unfinished checkout)', whatsapp: 'WhatsApp', messenger: 'Messenger',
  instagram: 'Instagram', phone: 'Phone', other: 'Other (manual)',
}
export const CONVERSION_LABEL = 'Conversion = orders placed (not cancelled) ÷ unique visitors, by order date (Qatar time), including WhatsApp / manual orders and recovered checkouts.'
export const WEBSITE_LABEL = 'Website-only conversion = website orders placed (not cancelled) ÷ unique visitors, by order date.'

// the source of a saved order: no source = a website order (the schema default); an unknown value = "other"
export const sourceKey = (s) => (s === undefined || s === null || s === '' ? 'website' : SOURCES.includes(s) ? s : 'other')

// orders ÷ visitors in %, one decimal. null = "n/a" (no visitors). Never NaN, infinity or negative. It may pass 100
// (WhatsApp customers who never opened the site): the screens show "100%+" with the real number in a tooltip.
export function rateOf(orders, visitors) {
  const o = Number(orders), v = Number(visitors)
  if (!Number.isFinite(o) || !Number.isFinite(v) || v <= 0 || o < 0) return null
  return Math.round((o / v) * 1000) / 10
}

// the "sources" parameter, STRICT: missing / "" / "all" = every source; else a comma list of known sources (at least
// one). Arrays, objects and anything unknown are refused.
export function parseSources(raw) {
  if (raw === undefined || raw === '' || raw === 'all') return [...SOURCES]
  if (typeof raw !== 'string' || raw.length > 120) throw httpError(400, 'sources must be a comma list of order sources')
  const list = [...new Set(raw.split(',').map((x) => x.trim()))]
  if (!list.length || list.some((x) => !SOURCES.includes(x))) throw httpError(400, `sources must be from: ${SOURCES.join(', ')}`)
  return SOURCES.filter((x) => list.includes(x)) // a fixed order: the cache key is the same for the same choice
}

// the numbers of one period from the database rows (pure: used by the tests too)
// orderRows: [{ _id: { day, source }, n }], visitors: number, dayVisitors: { day: n }
export function summarize(from, to, orderRows, visitors, dayVisitors, sources = SOURCES) {
  const bySource = Object.fromEntries(SOURCES.map((s) => [s, 0]))
  const days = new Map()
  for (let k = from; k <= to; k = addDays(k, 1)) days.set(k, { day: k, visitors: dayVisitors[k] || 0, orders: 0, website: 0, all: 0 })
  for (const r of orderRows) {
    const s = sourceKey(r._id.source)
    bySource[s] += r.n
    const d = days.get(r._id.day)
    if (!d) continue
    d.all += r.n
    if (s === 'website') d.website += r.n
    if (sources.includes(s)) d.orders += r.n
  }
  const all = SOURCES.reduce((a, s) => a + bySource[s], 0)
  const orders = sources.reduce((a, s) => a + bySource[s], 0)
  const manual = MANUAL_SOURCES.reduce((a, s) => a + bySource[s], 0)
  return {
    visitors,
    sources,
    bySource,
    breakdown: { website: bySource.website, manual, recovered: bySource.recovered },
    orders, // the orders counted with the chosen sources
    all, // every source
    rate: rateOf(orders, visitors), // with the chosen sources (default: every source)
    allRate: rateOf(all, visitors),
    websiteRate: rateOf(bySource.website, visitors), // the old definition (website orders only)
    days: [...days.values()].map((d) => ({ ...d, rate: rateOf(d.orders, d.visitors), websiteRate: rateOf(d.website, d.visitors) })),
    label: CONVERSION_LABEL,
    websiteLabel: WEBSITE_LABEL,
  }
}

// the conversion of the Qatar days [from, to] (both included)
export function conversionData(from, to, { sources = SOURCES } = {}) {
  return cached(`conv:${from}:${to}:${sources.join(',')}`, async () => {
    const start = startOf(from), end = startOf(addDays(to, 1))
    const [orderRows, visits] = await Promise.all([
      // index { status: 1, createdAt: -1 } / { createdAt: -1 }; source is only grouped on
      Order.aggregate([
        { $match: { createdAt: { $gte: start, $lt: end }, status: { $ne: 'cancelled' } } },
        { $group: { _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TZ } }, source: '$source' }, n: { $sum: 1 } } },
      ]),
      // index { day: 1, visitorId: 1 } (one visit document per visitor per day)
      Visit.aggregate([
        { $match: { day: { $gte: from, $lte: to } } },
        { $facet: {
          unique: [{ $group: { _id: '$visitorId' } }, { $count: 'n' }],
          days: [{ $group: { _id: '$day', n: { $sum: 1 } } }],
        } },
      ]),
    ])
    const v = visits[0] || { unique: [], days: [] }
    const dayVisitors = Object.fromEntries(v.days.map((d) => [d._id, d.n]))
    return summarize(from, to, orderRows, v.unique[0]?.n || 0, dayVisitors, sources)
  }, 30000)
}

// the rows for an Excel sheet (Reports): label, then one line per number
export function conversionSheetRows(c, prev) {
  const pct = (x) => (x === null ? 'n/a (no visitors)' : x > 100 ? `${x}% (100%+: more orders than visitors)` : `${x}%`)
  const rows = [
    ['Conversion rate (all orders)', pct(c.allRate), prev ? pct(prev.allRate) : ''],
    ['Website-only conversion', pct(c.websiteRate), prev ? pct(prev.websiteRate) : ''],
    ['Unique visitors', c.visitors, prev ? prev.visitors : ''],
    ['Orders placed (not cancelled), all sources', c.all, prev ? prev.all : ''],
  ]
  for (const s of SOURCES) rows.push([`  ${SOURCE_LABELS[s]}`, c.bySource[s], prev ? prev.bySource[s] : ''])
  return rows
}
