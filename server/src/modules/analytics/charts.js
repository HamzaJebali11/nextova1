// Dashboard extras (Task 5c / 5d): best seller of a period and the chart data. Everything uses the delivered-only
// definitions of utils/batch.js and utils/reportData.js (the same numbers as the tables and the Excel files).
// Database aggregations only (no loop over every order in JS), Qatar time, cached 45 seconds.
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import { batchReport } from '../../utils/batch.js'
import { profitReport } from '../../utils/reportData.js'
import { rangeInfo, rangeText } from '../../utils/dateRange.js'
import { conversionData } from '../../utils/conversion.js'
import { archivedLabels } from '../../utils/visibility.js'

const TZ = 'Asia/Qatar'
const DAY = 86400000
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const keyToMs = (k) => Date.parse(`${k}T00:00:00Z`)
const msToKey = (ms) => new Date(ms).toISOString().slice(0, 10)
export const qToday = (now = Date.now()) => msToKey(now + 3 * 3600000)
export const addDays = (k, n) => msToKey(keyToMs(k) + n * DAY)
export const startOf = (k) => new Date(`${k}T00:00:00+03:00`) // Qatar midnight
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

// tiny cache: same key within 45 s = same answer (the admin polls; 5,000 orders stay fast)
const cache = new Map()
export async function cached(key, fn, ms = 45000) {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ms) return hit.value
  const value = await fn()
  cache.set(key, { at: Date.now(), value })
  if (cache.size > 200) cache.delete(cache.keys().next().value)
  return value
}
export const clearChartsCache = () => cache.clear()

// delivered in [from, to): when delivered (older orders without deliveredAt: their last update)
const deliveredIn = (from, to) => ({ status: 'delivered', $or: [{ deliveredAt: { $gte: from, $lt: to } }, { deliveredAt: null, updatedAt: { $gte: from, $lt: to } }] })

// ---------- 5c: best seller of a period ----------
// period: 'month' (this calendar month, Qatar), 'last' (last calendar month), '30d' (last 30 days, today included)
export function bestSellerRange(period, today = qToday()) {
  const [y, m] = today.split('-').map(Number)
  const first = (yy, mm) => msToKey(Date.UTC(yy, mm - 1, 1))
  if (period === 'last') {
    const from = first(y, m - 1)
    return { from, to: first(y, m), prevFrom: first(y, m - 2), prevTo: from, label: 'last month', prevLabel: 'the month before' }
  }
  if (period === '30d') {
    const from = addDays(today, -29)
    return { from, to: addDays(today, 1), prevFrom: addDays(from, -30), prevTo: from, label: 'the last 30 days', prevLabel: 'the 30 days before' }
  }
  const from = first(y, m)
  return { from, to: addDays(today, 1), prevFrom: first(y, m - 1), prevTo: from, label: 'this month', prevLabel: 'last month' }
}

async function salesBy(from, to) {
  return Order.aggregate([
    { $match: deliveredIn(startOf(from), startOf(to)) },
    { $unwind: '$items' },
    { $match: { 'items.price': { $gt: 0 }, 'items.product': { $ne: null } } },
    {
      $group: {
        _id: '$items.product',
        units: { $sum: '$items.qty' }, // pack units: a 2-pack is saved as 2 units
        revenue: { $sum: { $multiply: ['$items.price', '$items.qty'] } },
        addonRevenue: { $sum: { $reduce: { input: { $ifNull: ['$items.addons', []] }, initialValue: 0, in: { $add: ['$$value', { $multiply: ['$$this.price', '$$this.qty'] }] } } } },
      },
    },
  ])
}

export async function bestSellers(period = 'month') {
  const p = ['month', 'last', '30d'].includes(period) ? period : 'month'
  return cached(`best:${p}:${qToday()}`, () => bestCore(p, bestSellerRange(p)))
}

// Part 1: the best seller of any range (r from utils/dateRange.js parseRange). R.to / R.prevTo are the day AFTER the
// range (the [from, to) form used by salesBy); without compare the previous numbers are not asked for (null).
export async function bestSellersRange(r) {
  return cached(`best:r:${r.from}:${r.to}:${r.compare}:${r.all ? 1 : 0}:${qToday()}`, async () => {
    const R = { all: !!r.all, from: r.from, to: addDays(r.to, 1), prevFrom: r.prev?.from || null, prevTo: r.prev ? addDays(r.prev.to, 1) : null, label: rangeText(r.from, r.to, false), prevLabel: r.prev ? rangeText(r.prev.from, r.prev.to, false) : null }
    const out = await bestCore('range', R)
    return { ...out, range: { ...rangeInfo(r, 'delivered'), fullLabel: rangeInfo(r, 'delivered').label, label: R.label, prevLabel: R.prevLabel }, compare: r.compare }
  })
}

async function bestCore(p, R) {
  {
    const [now, before] = await Promise.all([salesBy(R.from, R.to), R.prevFrom ? salesBy(R.prevFrom, R.prevTo) : []])
    const totalRevenue = now.reduce((s, x) => s + x.revenue, 0)
    const top = now.sort((a, b) => b.units - a.units || b.revenue - a.revenue).slice(0, 3)
    const ids = top.map((x) => x._id)
    const [products, batch, cash] = await Promise.all([
      Product.find({ _id: { $in: ids } }).select('name images slug lifecycle').lean().then(archivedLabels),
      ids.length ? batchReport(ids) : { rows: [] },
      // Round 17: the profit of the period is the Reports one (base cost = batches bought in the period, whole)
      ids.length ? profitReport({ from: R.from, to: addDays(R.to, -1), all: !!R.all }) : { products: [] },
    ])
    const cashOf = new Map(cash.products.map((x) => [x.id, x]))
    const prevOf = new Map(before.map((x) => [String(x._id), x]))
    // Part 2: the delivered pieces of the top products split by the option SAVED on the order ("Red 12, Blue 8")
    const split = ids.length ? await Order.aggregate([
      { $match: deliveredIn(startOf(R.from), startOf(R.to)) },
      { $unwind: '$items' },
      { $match: { 'items.price': { $gt: 0 }, 'items.product': { $in: ids } } },
      { $group: { _id: { p: '$items.product', v: { $ifNull: ['$items.variantName', ''] } }, units: { $sum: '$items.qty' } } },
    ]) : []
    const variantsOf = (id) => split.filter((x) => String(x._id.p) === id && x.units > 0)
      .map((x) => ({ name: x._id.v || 'No option', units: x.units })).sort((a, b) => b.units - a.units)
    const rows = top.map((x, i) => {
      const id = String(x._id)
      const prod = products.find((q) => String(q._id) === id)
      const unitCost = batch.rows.find((r) => r.id === id)?.unitCost ?? 0 // real cost per unit, ads per unit included
      const prev = prevOf.get(id)
      return {
        rank: i + 1, id, name: prod?.name || { en: 'Deleted product' }, image: prod?.images?.[0]?.url || '', slug: prod?.slug,
        units: x.units, revenue: r2(x.revenue), addonRevenue: r2(x.addonRevenue), unitCost, variants: variantsOf(id),
        // the product's profit in the period, as Reports: delivered revenue - base cost of a batch bought in the
        // period (whole batch) - its ad spend in the period. Not unit cost x pieces sold (before Round 17).
        profit: cashOf.get(id)?.profit ?? 0,
        boughtInPeriod: !!cashOf.get(id)?.hasPurchase,
        share: totalRevenue ? Math.round((x.revenue / totalRevenue) * 1000) / 10 : 0,
        prevRevenue: r2(prev?.revenue || 0), prevUnits: prev?.units || 0,
        change: prev?.revenue ? Math.round(((x.revenue - prev.revenue) / prev.revenue) * 1000) / 10 : null,
      }
    })
    return { period: p, range: R, totalRevenue: r2(totalRevenue), rows }
  }
}

// ---------- 5d: chart data for a date range (Qatar days, both included, at most 366 days) ----------
export function cleanRange(from, to) {
  const today = qToday()
  // a real calendar day only (2026-99-99 or 2026-02-30 would pass the pattern and break the date maths: fall back)
  const isDay = (s) => DAY_RE.test(s) && !Number.isNaN(keyToMs(s)) && msToKey(keyToMs(s)) === s
  let f = isDay(String(from)) ? String(from) : addDays(today, -29)
  let t = isDay(String(to)) ? String(to) : today
  if (t < f) [f, t] = [t, f]
  if ((keyToMs(t) - keyToMs(f)) / DAY > 365) f = addDays(t, -365)
  return { from: f, to: t }
}

export async function chartData(fromKey, toKey, { all = false } = {}) {
  const { from, to } = cleanRange(fromKey, toKey)
  return cached(`charts:${from}:${to}:${all ? 1 : 0}`, async () => {
    const start = startOf(from), end = startOf(addDays(to, 1))
    const placedIn = { createdAt: { $gte: start, $lt: end } }
    const [cash, byStatus, funnel, heat, zones, conv, angles, campaigns] = await Promise.all([
      profitReport({ from, to, all }),
      Order.aggregate([{ $match: placedIn }, { $group: { _id: '$status', count: { $sum: 1 }, value: { $sum: '$total' } } }]),
      Order.aggregate([
        { $match: placedIn },
        { $project: { status: 1, h: { $ifNull: ['$statusHistory.status', []] } } },
        {
          $group: {
            _id: null,
            placed: { $sum: 1 },
            confirmed: { $sum: { $cond: [{ $gt: [{ $size: { $setIntersection: ['$h', ['confirmed', 'processing', 'out_for_delivery', 'delivered']] } }, 0] }, 1, 0] } },
            shipped: { $sum: { $cond: [{ $gt: [{ $size: { $setIntersection: ['$h', ['out_for_delivery', 'delivered']] } }, 0] }, 1, 0] } },
            delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'returned'] }, 1, 0] } },
            cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
          },
        },
      ]),
      Order.aggregate([
        { $match: placedIn },
        { $group: { _id: { d: { $dayOfWeek: { date: '$createdAt', timezone: TZ } }, h: { $hour: { date: '$createdAt', timezone: TZ } } }, n: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: placedIn },
        { $group: { _id: { $ifNull: ['$customer.zone', '?'] }, orders: { $sum: 1 }, delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, failed: { $sum: { $cond: [{ $eq: ['$status', 'returned'] }, 1, 0] } } } },
        { $sort: { orders: -1 } }, { $limit: 15 },
      ]),
      // delivered orders (by order date) and visitors per day: THE conversion definition (utils/conversion.js)
      conversionData(from, to),
      Order.aggregate([
        { $match: { ...placedIn, source: 'website' } },
        { $group: { _id: { $ifNull: ['$angle.slug', '(no angle)'] }, orders: { $sum: 1 }, revenue: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$total', 0] } } } },
        { $sort: { revenue: -1 } }, { $limit: 10 },
      ]),
      Order.aggregate([
        { $match: { ...placedIn, source: 'website' } },
        { $group: { _id: { $ifNull: ['$attribution.campaign', { $ifNull: ['$utm.campaign', '(no campaign)'] }] }, orders: { $sum: 1 }, revenue: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$total', 0] } } } },
        { $sort: { revenue: -1 } }, { $limit: 10 },
      ]),
    ])
    // per day: orders = DELIVERED, every source (by order date), websiteOrders = delivered website only, visitors = unique that day
    const days = conv.days.map((d) => ({ day: d.day, orders: d.all, websiteOrders: d.website, visitors: d.visitors, conversion: d.rate, websiteConversion: d.websiteRate }))
    const cashDays = new Map(cash.days.map((d) => [d.day, d]))
    const f = funnel[0] || { placed: 0, confirmed: 0, shipped: 0, delivered: 0, failed: 0, cancelled: 0 }
    const drop = (a, b) => (a ? Math.round((1 - b / a) * 1000) / 10 : null)
    // ROAS per product: delivered revenue of the product in the range / ad spend linked to it in the range
    const roasProducts = cash.products.filter((p) => p.adSpend > 0).map((p) => ({ name: p.name, spend: p.adSpend, revenue: p.revenue, roas: p.adSpend ? Math.round((p.revenue / p.adSpend) * 100) / 100 : null }))
    return {
      range: { from, to },
      // revenue (delivered, by delivery day) and profit (cash view, same as Reports), per day
      daily: days.map((d) => ({ ...d, revenue: cashDays.get(d.day)?.revenue || 0, profit: cashDays.get(d.day)?.profit || 0 })),
      byStatus: byStatus.map((s) => ({ status: s._id, count: s.count, value: r2(s.value) })),
      funnel: [
        { step: 'Placed', n: f.placed, drop: null },
        { step: 'Confirmed', n: f.confirmed, drop: drop(f.placed, f.confirmed) },
        { step: 'Shipped', n: f.shipped, drop: drop(f.confirmed, f.shipped) },
        { step: 'Delivered', n: f.delivered, drop: drop(f.shipped, f.delivered) },
      ],
      lost: { failed: f.failed, cancelled: f.cancelled },
      // waterfall of the range (cash view): revenue - product cost - delivery costs - ads = profit
      waterfall: { revenue: cash.totals.revenue, productCost: cash.totals.baseCost, deliveryCost: cash.totals.deliveryCost, ads: cash.totals.adSpend, profit: cash.totals.net },
      topRevenue: [...cash.products].sort((a, b) => b.revenue - a.revenue).slice(0, 8).map((p) => ({ name: p.name, value: p.revenue })),
      topProfit: [...cash.products].sort((a, b) => b.profit - a.profit).slice(0, 8).map((p) => ({ name: p.name, value: p.profit })),
      heatmap: heat.map((x) => ({ weekday: x._id.d, hour: x._id.h, n: x.n })), // weekday: 1 Sunday ... 7 Saturday
      zones: zones.map((z) => ({ zone: String(z._id), orders: z.orders, delivered: z.delivered, failed: z.failed })),
      angles: angles.map((a) => ({ name: a._id, orders: a.orders, revenue: r2(a.revenue) })),
      campaigns: campaigns.map((c) => ({ name: c._id, orders: c.orders, revenue: r2(c.revenue) })),
      roasProducts,
      // the whole range (unique visitors over the range, not added up per day): the same number as every screen
      conversion: { rate: conv.allRate, websiteRate: conv.websiteRate, visitors: conv.visitors, breakdown: conv.breakdown, notDelivered: conv.notDeliveredAll, name: conv.name, label: conv.label },
    }
  })
}
