import { Router } from 'express'
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import AdSpend from '../adspend/adspend.model.js'
import Visit from '../stats/stats.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { batchReport, batchBases } from '../../utils/batch.js'
import { profitReport } from '../../utils/reportData.js'
import { bestSellers, bestSellersRange, chartData } from './charts.js'
import { cached, qToday as qTodayKey } from './charts.js'
import { parseRange, rangeInfo } from '../../utils/dateRange.js'

const router = Router()

const TZ = 'Asia/Qatar' // Qatar is UTC+3 all year
const OFFSET = 3 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000

const keyToMs = (k) => Date.parse(`${k}T00:00:00Z`)
const msToKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const dayKey = (date) => msToKey(new Date(date).getTime() + OFFSET)
const todayKey = () => dayKey(Date.now())
const addDays = (k, n) => msToKey(keyToMs(k) + n * DAY)
// weeks start on SATURDAY (Saturday to Friday), the same rule as the Reports (utils/reportData.js)
const weekStart = (k) => addDays(k, -((new Date(keyToMs(k)).getUTCDay() + 1) % 7))
const monthStart = (k) => `${k.slice(0, 7)}-01`
const r2 = (n) => Math.round(n * 100) / 100

// Round 17: every money number here comes from the Reports profit (utils/reportData.js profitReport), cut by day:
// cogs     = base cost of the batches PURCHASED that day (unit cost x units purchased) + delivered add-on costs
// ads      = all ad spend dated that day (product and general)
// shipping = delivery costs (Settings: per delivered order, per failed delivery)
// adCost   = 0 (kept for the screens: ads are no longer spread per unit)
// profit   = revenue - cogs - shipping - ads   (= the Reports net profit of the same days)
const blank = () => ({ placed: 0, delivered: 0, revenue: 0, cogs: 0, adCost: 0, shipping: 0, ads: 0, purchases: 0 })
const finish = (o) => ({
  placed: o.placed,
  delivered: o.delivered,
  revenue: r2(o.revenue),
  cogs: r2(o.cogs),
  adCost: r2(o.adCost),
  shipping: r2(o.shipping),
  ads: r2(o.ads),
  purchases: o.purchases, // batches bought in these days (their whole cost is inside cogs)
  profit: r2(o.revenue - o.cogs - o.adCost - o.shipping - o.ads),
})

function bucketKeys(period, today) {
  const keys = []
  if (period === 'week') {
    const w = weekStart(today)
    for (let i = 11; i >= 0; i--) keys.push(addDays(w, -7 * i))
  } else if (period === 'month') {
    const [y, m] = today.split('-').map(Number)
    for (let i = 11; i >= 0; i--) keys.push(msToKey(Date.UTC(y, m - 1 - i, 1)))
  } else {
    for (let i = 29; i >= 0; i--) keys.push(addDays(today, -i))
  }
  return keys
}

// first day of the previous period of the same length (for the +/- % comparison)
function previousStart(period, firstKey) {
  if (period === 'week') return addDays(firstKey, -84)
  if (period === 'month') {
    const [y, m] = firstKey.split('-').map(Number)
    return msToKey(Date.UTC(y, m - 1 - 12, 1))
  }
  return addDays(firstKey, -30)
}

// the current period so far and the previous period of the same number of days ([from, to) day keys)
export function periodSpan(period, today) {
  const n = (from) => Math.round((keyToMs(today) - keyToMs(from)) / DAY) + 1 // days so far, today included
  if (period === 'week') {
    const from = weekStart(today)
    const prevFrom = addDays(from, -7)
    return { from, to: addDays(today, 1), prevFrom, prevTo: addDays(prevFrom, n(from)), label: 'this week (Saturday to today)', prevLabel: 'the same days last week' }
  }
  if (period === 'month') {
    const from = monthStart(today)
    const [y, m] = today.split('-').map(Number)
    const prevFrom = msToKey(Date.UTC(y, m - 2, 1))
    const prevEnd = msToKey(Date.UTC(y, m - 1, 1)) // the previous month never runs into this one
    const prevTo = [addDays(prevFrom, n(from)), prevEnd].sort()[0]
    return { from, to: addDays(today, 1), prevFrom, prevTo, label: 'this month so far', prevLabel: 'the same days last month' }
  }
  return { from: today, to: addDays(today, 1), prevFrom: addDays(today, -1), prevTo: today, label: 'today (from 00:00 Qatar time)', prevLabel: 'yesterday' }
}

const keyFnFor = (period) => (period === 'week' ? weekStart : period === 'month' ? monthStart : (k) => k)

async function dashboardData(req) {
  const period = ['day', 'week', 'month'].includes(req.query.period) ? req.query.period : 'day'
  const today = todayKey()
  const keys = bucketKeys(period, today)
  const keyFn = keyFnFor(period)

  const monthStartKey = monthStart(today)
  const prevKey = previousStart(period, keys[0])
  // the period buttons (Task 5e): Day = TODAY from 00:00 Qatar, Week = THIS week (Saturday start),
  // Month = THIS calendar month, each compared with the same number of days of the period just before
  // (yesterday; the same days of last week; the first days of last month). The chart keeps its trend range.
  const span = periodSpan(period, today)
  const sinceKey = [prevKey, monthStartKey, span.prevFrom].sort()[0]

  const [{ daily, topProducts }, inProg, missingCost] = await Promise.all([
    collect(sinceKey, today, keys[0], today),
    inProgress(),
    missingCostCount(),
  ])

  const rolled = new Map()
  for (const [k, v] of daily) {
    const b = keyFn(k)
    const t = rolled.get(b) || blank()
    for (const f of Object.keys(t)) t[f] += v[f]
    rolled.set(b, t)
  }
  const buckets = keys.map((key) => ({ key, ...finish(rolled.get(key) || blank()) }))
  const sumFrom = (fromKey, beforeKey = '9999-12-31') => sumDays(daily, fromKey, beforeKey)

  return ({
    period,
    buckets,
    // totals of the chart range and of the period of the same length just before it
    current: sumFrom(span.from),
    previous: sumFrom(span.prevFrom, span.prevTo),
    span,
    trend: { current: sumFrom(keys[0]), previous: sumFrom(prevKey, keys[0]) },
    kpis: { today: sumFrom(today), week: sumFrom(weekStart(today)), month: sumFrom(monthStartKey) },
    inProgress: inProg,
    missingCost,
    products: shapeProducts(topProducts),
  })
}

const inProgress = async () => {
  const r = await Order.aggregate([
    { $match: { status: { $in: ['new', 'confirmed', 'processing', 'out_for_delivery'] } } },
    { $group: { _id: null, count: { $sum: 1 }, value: { $sum: '$total' } } },
  ])
  return r[0] ? { count: r[0].count, value: r[0].value } : { count: 0, value: 0 }
}
const missingCostCount = () => Product.countDocuments({ isActive: true, $or: [{ costPrice: { $exists: false } }, { costPrice: { $lte: 0 } }] })
const shapeProducts = (list) => list.map((p) => ({
  id: p.id, name: p.name, units: p.units, revenue: r2(p.revenue), cogs: r2(p.cogs), adCost: r2(p.adCost),
  profit: r2(p.revenue - p.cogs - p.adCost),
}))
function sumDays(daily, fromKey, beforeKey = '9999-12-31') {
  const t = blank()
  for (const [k, v] of daily) if (k >= fromKey && k < beforeKey) for (const f of Object.keys(t)) t[f] += v[f]
  return finish(t)
}

// Every Qatar day from sinceKey to untilKey (both included): orders placed (order date), delivered orders, revenue
// and costs (delivery date, real cost per unit), general ads spread over their days. Best products: delivered in
// [topStart, topEnd) (topEnd null = no end). The SAME definitions for the old Day/Week/Month buttons and for a range.
// topFrom / topTo: the days of the best products list; all: All time (every batch bought up to untilKey)
async function collect(sinceKey, untilKey, topFrom, topTo, all = false) {
  const since = new Date(keyToMs(sinceKey) - OFFSET)
  const until = new Date(keyToMs(addDays(untilKey, 1)) - OFFSET)
  const sameTop = topFrom === sinceKey && topTo === untilKey
  const [placed, cash, topCash] = await Promise.all([
    Order.aggregate([
      { $match: { createdAt: { $gte: since, $lt: until } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TZ } }, orders: { $sum: 1 } } },
    ]),
    profitReport({ from: sinceKey, to: untilKey, all }),
    sameTop ? null : profitReport({ from: topFrom, to: topTo, all }),
  ])
  const daily = new Map()
  for (let k = sinceKey; k <= untilKey; k = addDays(k, 1)) daily.set(k, blank())
  placed.forEach((p) => { const d = daily.get(p._id); if (d) d.placed += p.orders })
  for (const c of cash.days) {
    const d = daily.get(c.day)
    const x = c.raw || c // Round 19: the unrounded amounts (rounded once, in finish): the Reports cents exactly
    if (d) { d.delivered += c.delivered; d.revenue += x.revenue; d.cogs += x.baseCost; d.shipping += x.delivery; d.ads += x.adSpend; d.purchases += c.purchases }
  }
  // best products of the list's days: the Reports product rows (profit = revenue - base cost of a batch bought then - ads)
  const topProducts = (topCash || cash).products.filter((p) => p.units > 0)
    .sort((a, b) => b.revenue - a.revenue).slice(0, 10)
    .map((p) => ({ id: p.id, name: p.name, units: p.units, revenue: p.revenue, cogs: p.baseCost, adCost: p.adSpend }))
  return { daily, topProducts }
}

// ---- a date range (Part 1): from / to / compare. All numbers of the screen use this one range ----
// revenue, profit, delivered: by DELIVERY date; orders placed: by ORDER date; general ads: by the days of the ad entry
async function rangeDashboard(r) {
  const today = todayKey()
  const sinceKey = r.prev && r.prev.from < r.from ? r.prev.from : r.from
  const [{ daily, topProducts }, inProg, missingCost] = await Promise.all([
    collect(sinceKey, r.to, r.from, r.to, r.all),
    inProgress(),
    missingCostCount(),
  ])
  // the Today / This week / This month snapshots need days that may be outside the range
  const snapStart = [monthStart(today), weekStart(today)].sort()[0]
  const snap = sinceKey <= snapStart && r.to === today ? daily : (await collect(snapStart, today, snapStart, today)).daily
  const rows = (from, to) => {
    const out = []
    for (let k = from; k <= to; k = addDays(k, 1)) out.push({ day: k, ...finish(daily.get(k) || blank()) })
    return out
  }
  return {
    range: rangeInfo(r, 'mixed'),
    daily: rows(r.from, r.to),
    prevDaily: r.prev ? rows(r.prev.from, r.prev.to) : null,
    current: sumDays(daily, r.from, addDays(r.to, 1)),
    previous: r.prev ? sumDays(daily, r.prev.from, addDays(r.prev.to, 1)) : null,
    kpis: { today: sumDays(snap, today), week: sumDays(snap, weekStart(today)), month: sumDays(snap, monthStart(today)) },
    inProgress: inProg,
    missingCost,
    products: shapeProducts(topProducts),
  }
}

// cached 45 s (same answer for the same request within 45 s: polling and coming back stay fast with many orders)
router.get('/', protect, asyncHandler(async (req, res) => {
  const r = parseRange(req.query) // null = no from / to: the old Day / Week / Month parameter
  if (r) return res.json(await cached(`dash:r:${r.from}:${r.to}:${r.compare}:${r.all ? 1 : 0}:${qTodayKey()}`, () => rangeDashboard(r)))
  res.json(await cached(`dash:${req.query.period}:${qTodayKey()}`, () => dashboardData(req)))
}))


// ---- best seller of a period (Task 5c) and chart data for a date range (Task 5d) ----
// from / to / compare (Part 1) or the old period=month|last|30d
router.get('/best-seller', protect, asyncHandler(async (req, res) => {
  const r = parseRange(req.query)
  if (r) return res.json(await bestSellersRange(r))
  res.json(await bestSellers(String(req.query.period || 'month')))
}))
router.get('/charts', protect, asyncHandler(async (req, res) => {
  const r = parseRange(req.query, { fallback: (t) => ({ from: addDays(t, -29), to: t }) })
  const current = await chartData(r.from, r.to, { all: r.all })
  const previous = r.prev ? await chartData(r.prev.from, r.prev.to) : null
  res.json({ ...current, range: { ...current.range, ...rangeInfo(r, 'mixed') }, previous })
}))

// ---- batch profit (all time) per product + totals + pending orders (Task 2 definitions, utils/batch.js) ----
// 'All time' (Round 16): the Qatar day of the first record of each kind, so a page can ask for
// first day -> today. null = no record yet (the page shows its empty state). Each lookup is one indexed read
// (orders: createdAt; visits: day + visitorId; ad spend: a small collection).
router.get('/first-day', protect, asyncHandler(async (req, res) => {
  const [o, v, a, b] = await Promise.all([
    Order.findOne({}, { createdAt: 1 }).sort({ createdAt: 1 }).lean(),
    Visit.findOne({}, { day: 1 }).sort({ day: 1 }).lean(),
    AdSpend.findOne({}, { startDate: 1 }).sort({ startDate: 1 }).lean(),
    batchBases(), // Round 17: the first batch purchase (its base cost belongs to that day)
  ])
  const today = todayKey()
  const cap = (k) => (k && k > today ? today : k || null) // a record dated in the future never moves 'to' past today
  const bought = b.filter((x) => x.base > 0 && x.day).map((x) => x.day).sort()[0]
  res.json({ orders: cap(o && dayKey(o.createdAt)), visits: cap(v?.day), ads: cap(a && dayKey(a.startDate)), purchases: cap(bought), today })
}))

// Round 19: the Profit card's "Details" (Dashboard, Insights, Reports): what the profit of a range is made of. The SAME
// function and call as the number on the card (profitReport), so the lines add up exactly to it.
router.get('/profit-breakdown', protect, asyncHandler(async (req, res) => {
  const r = parseRange(req.query, { fallback: (t) => ({ from: t, to: t }) })
  const out = await cached(`profitbd:${r.from}:${r.to}:${r.all ? 1 : 0}:${qTodayKey()}`, async () => {
    const rep = await profitReport({ from: r.from, to: r.to, all: !!r.all })
    return { range: { from: r.from, to: r.to, all: !!r.all }, totals: rep.totals, breakdown: rep.breakdown }
  })
  res.set('Cache-Control', 'no-store')
  res.json(out)
}))

router.get('/batch', protect, asyncHandler(async (req, res) => {
  res.json(await batchReport())
}))

export default router