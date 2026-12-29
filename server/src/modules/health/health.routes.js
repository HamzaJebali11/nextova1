import { Router } from 'express'
import Order from '../orders/order.model.js'
import Visit from '../stats/stats.model.js'
import Lead from '../leads/lead.model.js'
import Product from '../products/product.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { realCostMap, lineCost } from '../../utils/realCost.js'
import { cached, qToday as qTodayKey } from '../analytics/charts.js'
import { lineAddonsCost, lineAddonsTotal } from '../../utils/addons.js'
import { parseRange, rangeInfo, lastDays } from '../../utils/dateRange.js'
import { conversionData } from '../../utils/conversion.js'
import { profitReport } from '../../utils/reportData.js'

const router = Router()

const OFFSET = 3 * 60 * 60 * 1000 // Qatar is UTC+3
const DAY = 24 * 60 * 60 * 1000
const msToKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const addDays = (k, n) => msToKey(Date.parse(`${k}T00:00:00Z`) + n * DAY)
const r1 = (n) => Math.round(n * 10) / 10
const r2 = (n) => Math.round(n * 100) / 100
const pct = (a, b) => (b ? r1((a / b) * 100) : null)
const FAIL = ['returned', 'cancelled']

// MARGIN of a delivered order (the campaign / area rows; not the profit, which uses whole batches) = total - units x real cost per unit - add-on costs (saved on the order) - shipping cost
// (real cost per unit = base cost + product ad spend / units purchased, see utils/realCost.js; add-ons get no ads)
const orderProfit = (o, costs) =>
  (o.total || 0) - (o.items || []).reduce((sum, it) => sum + lineCost(it, costs) * (it.qty || 0) + lineAddonsCost(it), 0) - (o.shippingCost || 0)

function summarize(list, costs = new Map()) {
  const s = { placed: list.length, delivered: 0, returned: 0, cancelled: 0, open: 0, revenue: 0, profit: 0 }
  for (const o of list) {
    if (o.status === 'delivered') { s.delivered += 1; s.revenue += o.total || 0; s.profit += orderProfit(o, costs) }
    else if (o.status === 'returned') s.returned += 1
    else if (o.status === 'cancelled') s.cancelled += 1
    else s.open += 1
  }
  const closed = s.delivered + s.returned + s.cancelled
  return {
    ...s,
    revenue: r2(s.revenue),
    profit: r2(s.profit),
    deliveryRate: pct(s.delivered, closed),
    failRate: pct(s.returned + s.cancelled, closed),
  }
}

function groupBy(orders, keyOf, limit = 15, costs = new Map()) {
  const map = new Map()
  for (const o of orders) {
    const k = keyOf(o)
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(o)
  }
  return [...map]
    .map(([name, list]) => ({ name, ...summarize(list, costs) }))
    .sort((a, b) => b.placed - a.placed)
    .slice(0, limit)
}

async function uniqueVisitors(match) {
  const [r] = await Visit.aggregate([{ $match: match }, { $group: { _id: '$visitorId' } }, { $count: 'n' }])
  return r?.n || 0
}

// Part 1: a range of Qatar days [fromKey, toKey]: everything here is by ORDER date (orders placed in the range and
// what happened to them); visitors by visit day. The "runs out soon" list is always right now.
async function healthData(fromKey, toKey, all = false) {
  const days = Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY) + 1
  const from = new Date(`${fromKey}T00:00:00+03:00`)
  const end = new Date(`${addDays(toKey, 1)}T00:00:00+03:00`)

  const orders = await Order.find({ createdAt: { $gte: from, $lt: end } })
    .select('status source utm attribution customer.area customer.phone total shippingCost items.product items.variantName items.qty items.cost items.addons createdAt deliveredAt')
    .limit(20000).lean()
  const costs = await realCostMap(orders.flatMap((o) => (o.items || []).map((i) => i.product)).filter(Boolean))

  const [conv, viewers, unfinished, money] = await Promise.all([
    conversionData(fromKey, toKey), // THE conversion rate (utils/conversion.js): delivered orders of every source ÷ unique visitors
    uniqueVisitors({ day: { $gte: fromKey, $lte: toKey }, 'products.0': { $exists: true } }),
    Lead.countDocuments({ status: { $in: ['new', 'contacted'] }, updatedAt: { $gte: from, $lt: end } }),
    profitReport({ from: fromKey, to: toKey, all }),
  ])

  const visitors = conv.visitors
  // website orders placed (not cancelled), and the delivered ones (the website part of the conversion rate)
  const websiteOrders = conv.placedBySource.website
  const websiteDelivered = conv.bySource.website

  // customers who had ordered before this period
  const phones = [...new Set(orders.map((o) => o.customer?.phone).filter((p) => p && p !== 'N/A'))]
  const earlier = phones.length
    ? await Order.distinct('customer.phone', { createdAt: { $lt: from }, 'customer.phone': { $in: phones } })
    : []

  const valid = orders.filter((o) => !FAIL.includes(o.status))
  const aov = valid.length ? r2(valid.reduce((s, o) => s + (o.total || 0), 0) / valid.length) : 0

  const hours = orders
    .filter((o) => o.status === 'delivered' && o.deliveredAt)
    .map((o) => (new Date(o.deliveredAt) - new Date(o.createdAt)) / 36e5)
  const avgDeliveryHours = hours.length ? r1(hours.reduce((a, b) => a + b, 0) / hours.length) : null

  const byHour = Array(24).fill(0)
  const byWeekday = Array(7).fill(0)
  for (const o of orders) {
    const d = new Date(new Date(o.createdAt).getTime() + OFFSET)
    byHour[d.getUTCHours()] += 1
    byWeekday[d.getUTCDay()] += 1
  }

  const campaignOf = (o) =>
    o.attribution?.campaign || o.utm?.campaign ||
    (o.source === 'website'
      ? o.utm?.source ? `${o.utm.source} (no campaign)` : 'Website (no ad)'
      : `Manual: ${o.source}`)

  // products that will run out soon, at their speed of the last 14 days
  const [soldRows, products] = await Promise.all([
    Order.aggregate([
      { $match: { createdAt: { $gte: new Date(Date.now() - 14 * DAY) }, status: { $nin: FAIL } } },
      { $unwind: '$items' },
      { $match: { 'items.price': { $gt: 0 } } },
      { $group: { _id: '$items.product', units: { $sum: '$items.qty' } } },
    ]),
    Product.find({ isActive: true }).select('name stock').lean(),
  ])
  const sold = Object.fromEntries(soldRows.map((s) => [String(s._id), s.units]))
  const stockRisk = products
    .map((p) => {
      const perDay = (sold[String(p._id)] || 0) / 14
      return { name: p.name?.en, stock: p.stock, perDay: r2(perDay), daysLeft: perDay > 0 ? Math.floor(p.stock / perDay) : null }
    })
    .filter((p) => p.stock <= 0 || (p.daysLeft !== null && p.daysLeft <= 10))
    .sort((a, b) => (a.stock <= 0 ? -1 : a.daysLeft) - (b.stock <= 0 ? -1 : b.daysLeft))

  return ({
    days,
    // manualOrders / recoveredOrders = DELIVERED (counted in the conversion rate)
    funnel: { visitors, viewers, websiteOrders, websiteDelivered, manualOrders: conv.breakdown.manual, recoveredOrders: conv.breakdown.recovered, unfinished },
    conversion: { rate: conv.allRate, websiteRate: conv.websiteRate, visitors: conv.visitors, all: conv.all, breakdown: conv.breakdown, notDelivered: conv.notDeliveredAll, name: conv.name, label: conv.label },
    // Round 17: the profit of the card is the Reports profit of the same days (whole batches bought in the range,
    // all ad spend, delivery costs), so it matches every other page. The campaign / area rows keep their margin.
    pipeline: { ...summarize(orders, costs), profit: money.totals.net,
      // Round 19: for the card's one line when nothing was delivered (the profit is then only the costs of the period)
      profitRevenue: money.totals.revenue, profitCosts: Math.round((money.totals.baseCost + money.totals.deliveryCost + money.totals.adSpend) * 100) / 100 },
    aov,
    avgDeliveryHours,
    returning: { customers: phones.length, returning: earlier.length, rate: pct(earlier.length, phones.length) },
    byCampaign: groupBy(orders, campaignOf, 15, costs),
    byArea: groupBy(orders, (o) => o.customer?.area || 'Unknown', 12, costs),
    byHour,
    byWeekday,
    stockRisk,
  })
}

// cached 45 s (same answer for the same request within 45 s: polling and coming back stay fast with many orders)
// from / to / compare (Part 1, strict) or the old days=N (7 to 180)
router.get('/', protect, asyncHandler(async (req, res) => {
  const r = parseRange(req.query, { fallback: lastDays(req.query.days, 30, 180, 7) })
  const key = `health:${r.from}:${r.to}:${r.all ? 1 : 0}:${qTodayKey()}`
  const current = await cached(key, () => healthData(r.from, r.to, r.all))
  const previous = r.prev ? await cached(`health:${r.prev.from}:${r.prev.to}:${qTodayKey()}`, () => healthData(r.prev.from, r.prev.to)) : null
  res.json({ ...current, range: rangeInfo(r, 'by order date (orders placed in the range and what happened to them)'), previous })
}))


export default router