// CONVERSION RATE: ONE definition for every admin screen (Dashboard, Insights, Visitors, Reports, Business health and
// the Excel files). Nothing else computes it.
//   conversion rate (delivered) = DELIVERED orders ÷ unique visitors in the same period
//   orders  = orders CREATED in the period (Qatar days, by the day they were received: the same days as the visitors,
//             never the delivery day) whose status is "delivered": website orders, the orders you register yourself
//             (WhatsApp, Messenger, Instagram, phone, other) and the recovered unfinished checkouts.
//             NOT counted: returned (failed delivery), cancelled, and the open statuses (new, on hold, confirmed,
//             processing, out for delivery). The open ones are shown apart: "+ N orders not delivered yet (not counted)".
//   visitors = distinct visitor ids seen on the site in the period (bots and admin pages are never counted).
// `sources` chooses the orders counted (the "Include manual (WhatsApp) orders" switch: off = website only).
// One aggregation for the orders and one for the visitors (database, not loops); cached like the other numbers and
// emptied after every order change (routes.js), so a status change counts at once.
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
// the statuses: delivered = counted; open = "not delivered yet" (the hint only); returned / cancelled = neither
export const OPEN_STATUSES = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
export const RATE_NAME = 'Conversion rate (delivered)'
export const RATE_TIP = 'Delivered orders divided by unique visitors.'
export const RATE_TIP_AR = 'الطلبات المُسلَّمة مقسومة على عدد الزوار الفريدين.'
export const CONVERSION_LABEL = 'Conversion rate (delivered) = delivered orders ÷ unique visitors. Orders by order date (Qatar time), the same days as the visitors; WhatsApp / manual orders and recovered checkouts included. Returned, failed, cancelled and not-yet-delivered orders are not counted.'
export const WEBSITE_LABEL = 'Website-only conversion (delivered) = delivered website orders ÷ unique visitors, by order date.'

// the source of a saved order: no source = a website order (the schema default); an unknown value = "other"
export const sourceKey = (s) => (s === undefined || s === null || s === '' ? 'website' : SOURCES.includes(s) ? s : 'other')

// the kind of an order status: 'delivered' (counted), 'open' (not delivered yet: the hint), 'returned' (a failed
// delivery: placed, never counted), null (cancelled or unknown: nothing)
export const statusKind = (st) => (st === 'delivered' ? 'delivered' : OPEN_STATUSES.includes(st) ? 'open' : st === 'returned' ? 'returned' : null)

// delivered orders ÷ visitors in %, one decimal. null = "n/a" (no visitors). Never NaN, infinity or negative. It may
// pass 100 (WhatsApp customers who never opened the site): the screens show "100%+" with the real number in a tooltip.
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
// orderRows: [{ _id: { day, source, status }, n }], visitors: number, dayVisitors: { day: n }
export function summarize(from, to, orderRows, visitors, dayVisitors, sources = SOURCES) {
  const zero = () => Object.fromEntries(SOURCES.map((s) => [s, 0]))
  const bySource = zero() // DELIVERED (counted in the rate)
  const openBySource = zero() // not delivered yet (the hint)
  const placedBySource = zero() // placed, not cancelled (delivered + open + returned): the "placed" funnel steps
  const days = new Map()
  for (let k = from; k <= to; k = addDays(k, 1)) days.set(k, { day: k, visitors: dayVisitors[k] || 0, orders: 0, website: 0, all: 0, open: 0 })
  for (const r of orderRows) {
    const s = sourceKey(r._id.source)
    const kind = statusKind(r._id.status)
    if (!kind) continue // cancelled / unknown status: never counted anywhere
    placedBySource[s] += r.n
    if (kind === 'returned') continue // a failed delivery: placed, not counted, not in the hint
    const d = days.get(r._id.day)
    if (kind === 'open') {
      openBySource[s] += r.n
      if (d && sources.includes(s)) d.open += r.n
      continue
    }
    bySource[s] += r.n
    if (!d) continue
    d.all += r.n
    if (s === 'website') d.website += r.n
    if (sources.includes(s)) d.orders += r.n
  }
  const total = (o, list) => list.reduce((a, s) => a + o[s], 0)
  const all = total(bySource, SOURCES)
  const orders = total(bySource, sources)
  return {
    visitors,
    sources,
    bySource,
    breakdown: { website: bySource.website, manual: total(bySource, MANUAL_SOURCES), recovered: bySource.recovered },
    orders, // the DELIVERED orders counted with the chosen sources
    all, // delivered, every source
    // orders of the same days not delivered yet (new, on hold, confirmed, processing, out for delivery), with the
    // chosen sources: the grey hint "+ N orders not delivered yet (not counted)". Returned / failed / cancelled: never.
    notDelivered: total(openBySource, sources),
    notDeliveredAll: total(openBySource, SOURCES),
    openBySource,
    placedBySource,
    placedBreakdown: { website: placedBySource.website, manual: total(placedBySource, MANUAL_SOURCES), recovered: placedBySource.recovered },
    rate: rateOf(orders, visitors), // with the chosen sources (default: every source)
    allRate: rateOf(all, visitors),
    websiteRate: rateOf(bySource.website, visitors), // delivered website orders only
    days: [...days.values()].map((d) => ({ ...d, rate: rateOf(d.orders, d.visitors), websiteRate: rateOf(d.website, d.visitors) })),
    name: RATE_NAME,
    tip: RATE_TIP,
    tipAr: RATE_TIP_AR,
    label: CONVERSION_LABEL,
    websiteLabel: WEBSITE_LABEL,
  }
}

// the conversion of the Qatar days [from, to] (both included)
export function conversionData(from, to, { sources = SOURCES } = {}) {
  return cached(`conv:${from}:${to}:${sources.join(',')}`, async () => {
    const start = startOf(from), end = startOf(addDays(to, 1))
    const [orderRows, visits] = await Promise.all([
      // by ORDER date and status (index { status: 1, createdAt: -1 } / { createdAt: -1 }); source is only grouped on
      Order.aggregate([
        { $match: { createdAt: { $gte: start, $lt: end }, status: { $ne: 'cancelled' } } },
        { $group: { _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TZ } }, source: '$source', status: '$status' }, n: { $sum: 1 } } },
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
    [`${RATE_NAME}, all sources`, pct(c.allRate), prev ? pct(prev.allRate) : ''],
    ['Website-only conversion (delivered)', pct(c.websiteRate), prev ? pct(prev.websiteRate) : ''],
    ['Unique visitors', c.visitors, prev ? prev.visitors : ''],
    ['Delivered orders, all sources', c.all, prev ? prev.all : ''],
  ]
  for (const s of SOURCES) rows.push([`  ${SOURCE_LABELS[s]}`, c.bySource[s], prev ? prev.bySource[s] : ''])
  rows.push(['Orders not delivered yet (not counted), all sources', c.notDeliveredAll, prev ? prev.notDeliveredAll : ''])
  return rows
}
