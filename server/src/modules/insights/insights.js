// INSIGHTS (Task 6): numbers for the Today panel and the Insights page. Delivered-only revenue (utils/batch.js),
// Qatar time, database aggregations with indexes, cached 45 s (modules/analytics/charts.js cache).
// Older orders without status-history times or costs: "not enough data", never wrong numbers.
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import Lead from '../leads/lead.model.js'
import Visit from '../stats/stats.model.js'
import Settings from '../settings/settings.model.js'
import { batchReport } from '../../utils/batch.js'
import { profitReport } from '../../utils/reportData.js'
import { OVERDUE_MS } from '../../utils/deliveryRoute.js'
import { conversionData, MANUAL_SOURCES } from '../../utils/conversion.js'
import { cached, cleanRange, qToday, addDays, startOf } from '../analytics/charts.js'
import { isDayKey, daysIn, compareRange, MAX_DAYS } from '../../utils/dateRange.js'

const r1 = (n) => Math.round(n * 10) / 10
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const pct = (a, b) => (b ? r1((a / b) * 100) : null)
const OPEN = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
const HOUR = 3600000

const settingsOf = async () => (await Settings.findOne({ key: 'main' }).select('insights deliveryCostPerOrder').lean()) || {}

// ---------- low stock (setting: under N days left or under N units) ----------
// average daily units = units of orders (not cancelled / failed) of the last 14 days ÷ 14; none -> the last 30 days ÷ 30
export async function stockRows() {
  const today = qToday()
  const since30 = startOf(addDays(today, -29))
  const since14 = startOf(addDays(today, -13))
  const [products, sold, batch, pace] = await Promise.all([
    Product.find({ isActive: true }).select('name stock images lowStockAlert').lean(),
    Order.aggregate([
      { $match: { createdAt: { $gte: since30 }, status: { $nin: ['cancelled', 'returned'] } } },
      { $unwind: '$items' },
      { $match: { 'items.price': { $gt: 0 } } },
      { $group: { _id: '$items.product', u30: { $sum: '$items.qty' }, u14: { $sum: { $cond: [{ $gte: ['$createdAt', since14] }, '$items.qty', 0] } } } },
    ]),
    batchReport(),
    // delivered revenue of the last 30 days per product (the pace of the batch recovery)
    Order.aggregate([
      { $match: { status: 'delivered', $or: [{ deliveredAt: { $gte: since30 } }, { deliveredAt: null, updatedAt: { $gte: since30 } }] } },
      { $unwind: '$items' },
      { $match: { 'items.price': { $gt: 0 } } },
      { $group: { _id: '$items.product', revenue: { $sum: { $multiply: ['$items.price', '$items.qty'] } } } },
    ]),
  ])
  const soldOf = new Map(sold.map((x) => [String(x._id), x]))
  const batchOf = new Map(batch.rows.map((r) => [r.id, r]))
  const paceOf = new Map(pace.map((x) => [String(x._id), x.revenue / 30]))
  return products.map((p) => {
    const id = String(p._id)
    const s = soldOf.get(id)
    const perDay = s?.u14 ? s.u14 / 14 : s?.u30 ? s.u30 / 30 : 0
    const b = batchOf.get(id)
    // Round 16: the batch tracker's Recovered % (utils/batch.js trackerOf: R / C x 100, null when C = 0)
    const recovery = b?.tracker ? b.tracker.recoveredPct : null
    const perDayRevenue = paceOf.get(id) || 0
    const left = b ? b.fullCost - b.revenue : 0
    const daysToRecover = b && left > 0 && perDayRevenue > 0 ? Math.ceil(left / perDayRevenue) : null
    return {
      id, name: p.name?.en || '', image: p.images?.[0]?.url || '', stock: p.stock || 0,
      perDay: perDay ? r2(perDay) : 0,
      daysLeft: perDay ? Math.floor((p.stock || 0) / perDay) : null, // null = not enough data (no sales)
      basis: s?.u14 ? '14 days' : s?.u30 ? '30 days' : null,
      recovery, revenue: b?.revenue || 0, fullCost: b?.fullCost || 0,
      // estimated recovery date at the pace of the last 30 days (hidden without enough data)
      recoveredBy: daysToRecover !== null && daysToRecover < 3650 ? addDays(today, daysToRecover) : null,
    }
  })
}
const isLow = (r, ins = {}) => r.stock <= 0 || r.stock < (ins.lowStockUnits ?? 5) || (r.daysLeft !== null && r.daysLeft < (ins.lowStockDays ?? 7))

// ---------- 6a: Today ----------
export async function today() {
  return cached(`ins:today:${qToday()}`, async () => {
    const t = qToday()
    const start = startOf(t)
    const [byStatus, overdue, failed, leads, s, stock] = await Promise.all([
      Order.aggregate([{ $match: { status: { $in: OPEN } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      Order.countDocuments({ status: { $in: ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery'] }, createdAt: { $lt: new Date(Date.now() - OVERDUE_MS) } }),
      Order.countDocuments({ status: 'returned', 'failure.at': { $gte: start } }),
      Lead.countDocuments({ status: { $in: ['new', 'contacted'] }, createdAt: { $gte: start } }),
      settingsOf(),
      stockRows(),
    ])
    const n = (st) => byStatus.filter((x) => st.includes(x._id)).reduce((a, x) => a + x.n, 0)
    return {
      day: t,
      toConfirm: n(['new', 'on_hold']),
      toShip: n(['confirmed', 'processing']),
      overdue,
      failedToday: failed,
      leadsToday: leads,
      lowStock: stock.filter((r) => isLow(r, s.insights)).length,
    }
  }, 20000)
}

// ---------- 6b: Delivery tab ----------
export async function delivery(fromKey, toKey) {
  const { from, to } = cleanRange(fromKey, toKey)
  return cached(`ins:delivery:${from}:${to}`, async () => {
    const start = startOf(from), end = startOf(addDays(to, 1))
    const placedIn = { createdAt: { $gte: start, $lt: end } }
    const [reached, times, zones, reasons, cash, money, s] = await Promise.all([
      // orders placed in the range that reached shipping (on the way at some point, or delivered / failed)
      Order.aggregate([
        { $match: { ...placedIn, $or: [{ 'statusHistory.status': 'out_for_delivery' }, { status: { $in: ['delivered', 'returned'] } }] } },
        { $group: { _id: null, n: { $sum: 1 }, delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, failed: { $sum: { $cond: [{ $eq: ['$status', 'returned'] }, 1, 0] } } } },
      ]),
      // delivered in the range: confirmed -> delivered (status history times) and placed -> delivered
      Order.aggregate([
        { $match: { status: 'delivered', deliveredAt: { $gte: start, $lt: end } } },
        { $project: { createdAt: 1, deliveredAt: 1, confirmedAt: { $min: { $map: { input: { $filter: { input: { $ifNull: ['$statusHistory', []] }, cond: { $eq: ['$$this.status', 'confirmed'] } } }, in: '$$this.at' } } } } },
        { $project: { h: { $cond: [{ $and: ['$confirmedAt', { $gt: ['$deliveredAt', '$confirmedAt'] }] }, { $divide: [{ $subtract: ['$deliveredAt', '$confirmedAt'] }, HOUR] }, null] }, placedH: { $divide: [{ $subtract: ['$deliveredAt', '$createdAt'] }, HOUR] } } },
      ]),
      Order.aggregate([
        { $match: { ...placedIn, status: { $in: ['delivered', 'returned'] } } },
        { $group: { _id: { $ifNull: ['$customer.zone', '?'] }, delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, failed: { $sum: { $cond: [{ $eq: ['$status', 'returned'] }, 1, 0] } } } },
      ]),
      Order.aggregate([{ $match: { ...placedIn, status: 'returned', 'failure.reason': { $exists: true } } }, { $group: { _id: '$failure.reason', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
      // cash to collect: shipped (on the way) and not delivered yet, right now
      Order.aggregate([{ $match: { status: 'out_for_delivery' } }, { $group: { _id: null, value: { $sum: '$total' }, n: { $sum: 1 } } }]),
      profitReport({ from, to }),
      settingsOf(),
    ])
    void s
    const R = reached[0] || { n: 0, delivered: 0, failed: 0 }
    const hours = times.map((x) => x.h).filter((h) => h !== null).sort((a, b) => a - b)
    const median = hours.length ? (hours.length % 2 ? hours[(hours.length - 1) / 2] : (hours[hours.length / 2 - 1] + hours[hours.length / 2]) / 2) : null
    const within = times.filter((x) => x.placedH <= OVERDUE_MS / HOUR).length
    const deliveredN = money.totals.delivered
    return {
      range: { from, to },
      reachedShipping: R.n,
      successRate: pct(R.delivered, R.delivered + R.failed),
      delivered: R.delivered, failed: R.failed,
      avgHours: hours.length ? r1(hours.reduce((a, h) => a + h, 0) / hours.length) : null,
      medianHours: median === null ? null : r1(median),
      timedOrders: hours.length, // delivered orders with a confirmed time (older orders without it are left out)
      withinPromise: pct(within, times.length), // promise: delivered within 48 hours of the order (as the delivery sheet)
      zones: zones.map((z) => ({ zone: String(z._id), delivered: z.delivered, failed: z.failed, failRate: pct(z.failed, z.delivered + z.failed) }))
        .sort((a, b) => (b.failRate ?? -1) - (a.failRate ?? -1) || b.failed - a.failed).slice(0, 15),
      reasons: reasons.map((r) => ({ reason: r._id, n: r.n })),
      cashToCollect: { value: r2(cash[0]?.value || 0), orders: cash[0]?.n || 0 },
      costPerDelivered: deliveredN ? r2(money.totals.adSpend / deliveredN) : null,
      roas: money.totals.adSpend ? r2(money.totals.revenue / money.totals.adSpend) : null,
      adSpend: money.totals.adSpend, revenue: money.totals.revenue,
    }
  })
}

// ---------- 6b: Funnel tab (only data the store already collects; nothing new is tracked) ----------
export async function funnel(fromKey, toKey) {
  const { from, to } = cleanRange(fromKey, toKey)
  return cached(`ins:funnel:${from}:${to}`, async () => {
    const start = startOf(from), end = startOf(addDays(to, 1))
    const [visits, leads, orders, recovered, conv, uniqueViewers] = await Promise.all([
      Visit.aggregate([
        { $match: { day: { $gte: from, $lte: to } } },
        { $project: { device: { $ifNull: ['$device', 'unknown'] }, viewed: { $gt: [{ $size: { $ifNull: ['$products', []] } }, 0] }, capture: { $regexFind: { input: { $ifNull: ['$landing', ''] }, regex: '[?&](?:angle|a)=([a-z0-9-]+)' } } } },
        { $group: { _id: { device: '$device', angle: { $ifNull: [{ $arrayElemAt: ['$capture.captures', 0] }, '(none)'] } }, visitors: { $sum: 1 }, viewers: { $sum: { $cond: ['$viewed', 1, 0] } } } },
      ]),
      Lead.countDocuments({ createdAt: { $gte: start, $lt: end } }),
      Order.aggregate([
        // website orders placed, not cancelled (the same orders as the website figure of the conversion rate)
        { $match: { createdAt: { $gte: start, $lt: end }, source: 'website', status: { $ne: 'cancelled' } } },
        { $lookup: { from: 'visits', let: { v: '$visitorId' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$visitorId', '$$v'] }, { $gte: ['$day', from] }, { $lte: ['$day', to] }] } } }, { $limit: 1 }, { $project: { device: 1 } }], as: 'visit' } },
        { $group: { _id: { device: { $ifNull: [{ $arrayElemAt: ['$visit.device', 0] }, 'unknown'] }, angle: { $ifNull: ['$angle.slug', '(none)'] } }, placed: { $sum: 1 }, delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } } } },
      ]),
      // unfinished checkouts converted to orders by hand ("Convert to order"), placed in the range;
      // revenue = the delivered ones only (same rule as everywhere)
      Order.aggregate([
        { $match: { 'recovered.at': { $exists: true }, createdAt: { $gte: start, $lt: end } } },
        { $group: { _id: null, orders: { $sum: 1 }, delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, revenue: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$total', 0] } } } },
      ]),
      // THE conversion rate and its orders by source (utils/conversion.js): unique visitors, every source
      conversionData(from, to),
      // unique visitors who opened a product page in the range
      Visit.aggregate([{ $match: { day: { $gte: from, $lte: to }, 'products.0': { $exists: true } } }, { $group: { _id: '$visitorId' } }, { $count: 'n' }]),
    ])
    const sum = (list, k) => list.reduce((a, x) => a + (x[k] || 0), 0)
    const steps = (v, pv, co, pl, de) => {
      const list = [['Visitors', v], ['Product views', pv], ['Add to cart', null], ['Checkout started', co], ['Orders placed', pl], ['Delivered', de]]
      return list.map(([step, n], i) => {
        const prev = list.slice(0, i).reverse().find((x) => x[1] !== null)?.[1]
        return { step, n, drop: n === null || prev === undefined || !prev ? null : r1((1 - n / prev) * 100) }
      })
    }
    const by = (key) => {
      const keys = [...new Set([...visits.map((x) => x._id[key]), ...orders.map((x) => x._id[key])])]
      return keys.map((k) => {
        const v = visits.filter((x) => x._id[key] === k), o = orders.filter((x) => x._id[key] === k)
        // conversion (delivered) = delivered website orders ÷ visitors (utils/conversion.js rule)
        return { [key]: k, visitors: sum(v, 'visitors'), viewers: sum(v, 'viewers'), placed: sum(o, 'placed'), delivered: sum(o, 'delivered'), conversion: pct(sum(o, 'delivered'), sum(v, 'visitors')) }
      }).sort((a, b) => b.visitors - a.visitors)
    }
    return {
      range: { from, to },
      // the website funnel, unique visitors over the range (the same visitors as the conversion rate)
      steps: steps(conv.visitors, uniqueViewers[0]?.n || 0, leads, sum(orders, 'placed'), sum(orders, 'delivered')),
      // the orders that did not come through the website checkout: their own branch, next to the website funnel.
      // n = DELIVERED (the orders counted in the conversion rate), placed = placed, not cancelled
      branch: [
        { step: 'WhatsApp / manual orders delivered', n: conv.breakdown.manual, placed: conv.placedBreakdown.manual, pct: pct(conv.breakdown.manual, conv.visitors), sources: Object.fromEntries(MANUAL_SOURCES.map((k) => [k, conv.bySource[k]])) },
        { step: 'Recovered checkouts delivered', n: conv.breakdown.recovered, placed: conv.placedBreakdown.recovered, pct: pct(conv.breakdown.recovered, conv.visitors) },
      ],
      conversion: { rate: conv.allRate, websiteRate: conv.websiteRate, visitors: conv.visitors, all: conv.all, breakdown: conv.breakdown, notDelivered: conv.notDeliveredAll, name: conv.name, label: conv.label },
      byDevice: by('device'),
      byAngle: by('angle'),
      recovery: {
        unfinished: leads, // unfinished checkouts captured in the range (= "Checkout started")
        recovered: recovered[0]?.orders || 0,
        rate: pct(recovered[0]?.orders || 0, leads), // converted / all unfinished (null when there were none)
        delivered: recovered[0]?.delivered || 0,
        revenue: r2(recovered[0]?.revenue || 0),
      },
      notes: ['Add to cart is not stored by the store (only sent to the Meta Pixel), so it is left out.',
        'Checkout started = unfinished-order captures (a valid phone typed in the order form).',
        'Device of an order = the device of its visitor that day (orders without a visitor id: "unknown").',
        'Visitors and product views = unique visitors over the range. By device / by angle: visitors per day added up (a visitor on two days counts twice there). Orders placed = not cancelled. Conversion (delivered) = delivered orders ÷ visitors.',
        'WhatsApp / manual orders and recovered checkouts are their own branch: they did not go through the website checkout, but their delivered orders count in the conversion rate (delivered).',
        'Recovered orders = unfinished checkouts you converted to an order (Unfinished orders › Convert to order), counted on the day you converted them. Recovered revenue = the delivered ones only. Unfinished checkouts delete themselves after 30 days without activity.'],
    }
  })
}

// ---------- 6b: Customers tab (delivered orders; customer = phone number) ----------
export async function customers(fromKey, toKey) {
  const { from, to } = cleanRange(fromKey, toKey)
  return cached(`ins:customers:${from}:${to}`, async () => {
    const start = startOf(from), end = startOf(addDays(to, 1))
    const [all, refusers] = await Promise.all([
      Order.aggregate([
        { $match: { status: 'delivered' } },
        { $group: { _id: '$customer.phone', name: { $last: '$customer.name' }, orders: { $sum: 1 }, revenue: { $sum: '$total' }, first: { $min: { $ifNull: ['$deliveredAt', '$updatedAt'] } }, inRange: { $sum: { $cond: [{ $and: [{ $gte: [{ $ifNull: ['$deliveredAt', '$updatedAt'] }, start] }, { $lt: [{ $ifNull: ['$deliveredAt', '$updatedAt'] }, end] }] }, 1, 0] } }, rangeRevenue: { $sum: { $cond: [{ $and: [{ $gte: [{ $ifNull: ['$deliveredAt', '$updatedAt'] }, start] }, { $lt: [{ $ifNull: ['$deliveredAt', '$updatedAt'] }, end] }] }, '$total', 0] } } } },
      ]),
      Order.aggregate([{ $match: { status: 'returned' } }, { $group: { _id: '$customer.phone', n: { $sum: 1 } } }, { $match: { n: { $gte: 2 } } }, { $count: 'n' }]),
    ])
    const withOne = all.length
    const repeat = all.filter((c) => c.orders >= 2).length
    const active = all.filter((c) => c.inRange > 0)
    const rangeOrders = active.reduce((a, c) => a + c.inRange, 0)
    const rangeRevenue = active.reduce((a, c) => a + c.rangeRevenue, 0)
    const isNew = (c) => c.first >= start
    return {
      range: { from, to },
      customers: withOne,
      repeatRate: pct(repeat, withOne), // all time: customers with 2+ delivered orders / customers with 1+
      repeatCustomers: repeat,
      aov: rangeOrders ? r2(rangeRevenue / rangeOrders) : null, // delivered orders of the range
      ordersPerCustomer: active.length ? r2(rangeOrders / active.length) : null,
      newCustomers: active.filter(isNew).length,
      returningCustomers: active.filter((c) => !isNew(c)).length,
      top: [...all].sort((a, b) => b.revenue - a.revenue).slice(0, 10).map((c) => ({ phone: c._id, name: c.name, orders: c.orders, revenue: r2(c.revenue) })),
      repeatRefusers: refusers[0]?.n || 0, // phones with 2 or more failed deliveries
    }
  })
}

// ---------- 6b: Stock and batches tab ----------
export async function stock() {
  return cached(`ins:stock:${qToday()}`, async () => {
    const s = await settingsOf()
    const rows = await stockRows()
    return {
      settings: { lowStockDays: s.insights?.lowStockDays ?? 7, lowStockUnits: s.insights?.lowStockUnits ?? 5 },
      rows: rows.map((r) => ({ ...r, low: isLow(r, s.insights) })).sort((a, b) => Number(b.low) - Number(a.low) || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9)),
    }
  })
}

// ---------- Part 1: units and revenue DELIVERED in a range, per product (Stock and batches tab) ----------
// perProduct: "since last restock" in a product view = each product from its own "Batch purchased on" date when it has
// a valid one (not in the future), else from the range start (the global "Last restock date"). Only selects dates:
// the batch recovery % above keeps its full (all-time) definition.
export async function soldInRange(r, perProduct = false) {
  const today = qToday()
  const products = perProduct ? await Product.find({ batchPurchasedOn: { $type: 'string', $ne: '' } }).select('batchPurchasedOn').lean() : []
  const fromOf = new Map(products.filter((p) => isDayKey(p.batchPurchasedOn) && p.batchPurchasedOn <= today && daysIn(p.batchPurchasedOn, r.to) <= MAX_DAYS).map((p) => [String(p._id), p.batchPurchasedOn]))
  const rangeFor = (id) => {
    const from = fromOf.get(id) || r.from
    return { from, prev: compareRange(from, r.to, r.compare) }
  }
  const starts = [r.from, ...fromOf.values()].flatMap((f) => [f, compareRange(f, r.to, r.compare)?.from].filter(Boolean)).sort()
  const since = startOf(starts[0])
  const end = startOf(addDays(r.to, 1))
  const rows = await Order.aggregate([
    { $match: { status: 'delivered', $or: [{ deliveredAt: { $gte: since, $lt: end } }, { deliveredAt: null, updatedAt: { $gte: since, $lt: end } }] } },
    { $unwind: '$items' },
    { $match: { 'items.price': { $gt: 0 }, 'items.product': { $ne: null } } },
    { $group: { _id: { p: '$items.product', d: { $dateToString: { format: '%Y-%m-%d', date: { $ifNull: ['$deliveredAt', '$updatedAt'] }, timezone: 'Asia/Qatar' } } }, units: { $sum: '$items.qty' }, revenue: { $sum: { $multiply: ['$items.price', '$items.qty'] } } } },
  ])
  const out = new Map()
  for (const x of rows) {
    const id = String(x._id.p)
    const R = rangeFor(id)
    const o = out.get(id) || { soldUnits: 0, soldRevenue: 0, prevUnits: R.prev ? 0 : null, prevRevenue: R.prev ? 0 : null, from: R.from }
    if (x._id.d >= R.from && x._id.d <= r.to) { o.soldUnits += x.units; o.soldRevenue += x.revenue }
    if (R.prev && x._id.d >= R.prev.from && x._id.d <= R.prev.to) { o.prevUnits += x.units; o.prevRevenue += x.revenue }
    out.set(id, o)
  }
  for (const [id, from] of fromOf) if (!out.has(id)) out.set(id, { soldUnits: 0, soldRevenue: 0, prevUnits: r.prev ? 0 : null, prevRevenue: r.prev ? 0 : null, from })
  for (const o of out.values()) { o.soldRevenue = r2(o.soldRevenue); if (o.prevRevenue !== null) o.prevRevenue = r2(o.prevRevenue) }
  return out
}

export { stockRows as _stockRows, isLow }
