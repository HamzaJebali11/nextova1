import { Router } from 'express'
import mongoose from 'mongoose'
import AdSpend from './adspend.model.js'
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { realCostMap, lineCost } from '../../utils/realCost.js'
import { lineAddonsCost, lineAddonsTotal } from '../../utils/addons.js'
import { parseRange, rangeInfo, startOf, lastDays } from '../../utils/dateRange.js'
import { archivedLabels } from '../../utils/visibility.js'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import { weeklyState, weekRows, saveWeek, snooze, searchProducts, MAX_ROWS } from './weekly.js'
import costsRouter, { trashEntry } from './costs.routes.js'
import AuditLog from '../system/audit.model.js'
import { clearChartsCache } from '../analytics/charts.js'

const router = Router()
router.use(protect)

const OFFSET = 3 * 60 * 60 * 1000 // Qatar is UTC+3
const DAY = 24 * 60 * 60 * 1000
const keyToMs = (k) => Date.parse(`${k}T00:00:00Z`)
const msToKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const addDays = (k, n) => msToKey(keyToMs(k) + n * DAY)
const r2 = (n) => Math.round(n * 100) / 100

// ---------------------------------------------------------------- WEEKLY REMINDER (modules/adspend/weekly.js)
// Strict: unknown fields, arrays or objects where a text is expected are refused (400).
const weeklyLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests, wait a moment' } })
const WEEK_KEY = /^\d{4}-\d{2}-\d{2}$/
const strictQuery = (schema, req) => {
  const r = schema.safeParse({ ...req.query })
  if (!r.success) throw httpError(400, 'Invalid request')
  return r.data
}
router.get('/weekly', weeklyLimiter, asyncHandler(async (req, res) => {
  const q = strictQuery(z.object({ week: z.string().regex(WEEK_KEY).optional() }).strict(), req)
  res.set('Cache-Control', 'no-store')
  const state = await weeklyState()
  const key = q.week || state.pending[0]?.key || state.lastWeek.key
  res.json({ state, ...(await weekRows(key)) })
}))
router.get('/weekly/products', weeklyLimiter, asyncHandler(async (req, res) => {
  const q = strictQuery(z.object({ q: z.string().max(100).optional() }).strict(), req)
  res.set('Cache-Control', 'no-store')
  res.json({ items: await searchProducts(q.q) })
}))
const saveBody = z.object({
  week: z.string().regex(WEEK_KEY),
  rows: z.array(z.object({ product: z.string().regex(/^[a-f0-9]{24}$/i), amount: z.string().max(12) }).strict()).max(MAX_ROWS).default([]),
  noAds: z.literal(true).optional(),
  confirmManual: z.literal(true).optional(),
}).strict()
router.post('/weekly', weeklyLimiter, asyncHandler(async (req, res) => {
  const r = saveBody.safeParse(req.body)
  if (!r.success) throw httpError(400, 'Invalid request')
  res.json(await saveWeek(r.data.week, r.data, req.admin))
}))
router.post('/weekly/snooze', weeklyLimiter, asyncHandler(async (req, res) => {
  if (req.body && Object.keys(req.body).length) throw httpError(400, 'Invalid request')
  res.json({ state: await snooze() })
}))

// Round 16: one product's costs page (purchase, ad spend entries, manual totals, tracker): modules/adspend/costs.routes.js
router.use('/product/:pid', costsRouter)

router.get('/', asyncHandler(async (req, res) => {
  res.json(await AdSpend.find().sort({ startDate: -1 }).limit(200).populate('product', 'name').lean())
}))

// ad cost and results per product, for the last N days
// Part 1: from / to / compare (strict), or the old days=N (the last N days)
router.get('/by-product', asyncHandler(async (req, res) => {
  const r = parseRange(req.query, { fallback: lastDays(req.query.days) })
  const [cur, prev] = await Promise.all([byProduct(r.from, r.to), r.prev ? byProduct(r.prev.from, r.prev.to) : null])
  res.json({ days: r.days, ...cur, range: rangeInfo(r, 'ad spend by ad entry date, units and revenue by order date (orders placed in the range, delivered)'), previous: prev })
}))

async function byProduct(from, today) {
  const end = startOf(addDays(today, 1))

  // each ad entry is spread evenly over the days it covers
  const entries = await AdSpend.find().lean()
  const spend = {}
  let unassigned = 0
  for (const a of entries) {
    const start = msToKey(new Date(a.startDate).getTime() + OFFSET)
    const per = a.amount / a.days
    for (let i = 0; i < a.days; i++) {
      const k = addDays(start, i)
      if (k < from || k > today) continue
      if (a.product) spend[String(a.product)] = (spend[String(a.product)] || 0) + per
      else unassigned += per
    }
  }

  // paid units DELIVERED from orders placed in the period (revenue = delivered orders only; free gifts not counted)
  const sales = await Order.aggregate([
    { $match: { createdAt: { $gte: startOf(from), $lt: end }, status: 'delivered' } },
    { $unwind: '$items' },
    { $match: { 'items.price': { $gt: 0 } } },
    {
      $group: {
        _id: { p: '$items.product', v: '$items.variantName' },
        units: { $sum: '$items.qty' },
        revenue: { $sum: { $multiply: ['$items.price', '$items.qty'] } },
        cogs: { $sum: { $multiply: [{ $ifNull: ['$items.cost', 0] }, '$items.qty'] } },
        orderIds: { $addToSet: '$_id' },
      },
    },
  ])

  // paid add-ons sold with each product in the period: their price and saved cost (ads are never spread on them)
  const extras = await Order.aggregate([
    { $match: { createdAt: { $gte: startOf(from), $lt: end }, status: 'delivered', 'items.addons.0': { $exists: true } } },
    { $unwind: '$items' },
    { $unwind: '$items.addons' },
    { $group: { _id: '$items.product', revenue: { $sum: { $multiply: ['$items.addons.price', '$items.addons.qty'] } }, cost: { $sum: { $multiply: [{ $ifNull: ['$items.addons.cost', 0] }, '$items.addons.qty'] } } } },
  ])
  const extraOf = Object.fromEntries(extras.map((x) => [String(x._id), x]))

  // one row per product (its variants together); the cost of each variant is kept apart so variants with their
  // own cost per unit are costed with it (products without variant costs: the same numbers as before)
  const byProduct = {}
  for (const s of sales) {
    const id = String(s._id.p)
    const b = (byProduct[id] ||= { units: 0, revenue: 0, cogs: 0, orderIds: new Set(), parts: [] })
    b.units += s.units
    b.revenue += s.revenue
    b.cogs += s.cogs
    for (const o of s.orderIds) b.orderIds.add(String(o))
    b.parts.push({ variantName: s._id.v, units: s.units, cogs: s.cogs })
  }
  const ids = [...new Set([...Object.keys(spend), ...Object.keys(byProduct)])].filter((id) => mongoose.isValidObjectId(id))
  const [names, costs] = await Promise.all([
    Product.find({ _id: { $in: ids } }).select('name lifecycle').lean().then(archivedLabels),
    realCostMap(ids),
  ])
  const nameOf = Object.fromEntries(names.map((p) => [String(p._id), p.name?.en]))

  const rows = ids.map((id) => {
    const s = byProduct[id]
    const ad = spend[id] || 0
    const units = s?.units || 0
    const orders = s?.orderIds?.size || 0
    const revenue = (s?.revenue || 0) + (extraOf[id]?.revenue || 0) // + paid add-ons
    const c = costs.get(id) // today's real cost (deleted product: the cost saved on its orders)
    const realCost = c ? c.realCost : units ? (s?.cogs || 0) / units : 0
    // ads are inside the real cost, so they are not taken off again
    const hasOwn = s && c && Object.keys(c.variantCosts || {}).length > 0
    const cost = hasOwn
      ? s.parts.reduce((sum, x) => sum + lineCost({ product: id, variantName: x.variantName, cost: x.units ? x.cogs / x.units : 0 }, costs) * x.units, 0)
      : realCost * units
    const profit = revenue - cost - (extraOf[id]?.cost || 0)
    return {
      id,
      name: nameOf[id] || 'Deleted product',
      spend: r2(ad),                          // ad spend in the chosen period
      adSpendTotal: c ? c.adSpendTotal : null, // all-time ad spend used for the real cost
      unitsPurchased: c ? c.unitsPurchased : null,
      unitsPurchasedIsDefault: c ? c.unitsPurchasedIsDefault : null,
      baseCost: c ? c.baseCost : null,
      adPerUnit: c ? c.adPerUnit : null,
      realCost: r2(realCost),
      needsUnits: c ? c.needsUnits : false,
      units,
      orders,
      revenue: r2(revenue),
      adPerOrder: orders ? r2(ad / orders) : null,
      profit: r2(profit),
      profitPerUnit: units ? r2(profit / units) : null,
    }
  }).sort((a, b) => b.spend - a.spend || b.revenue - a.revenue)

  return { rows, unassigned: r2(unassigned) }
}

router.post('/', asyncHandler(async (req, res) => {
  const { startDate, days = 7, amount, platform, note, product } = req.body
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) throw httpError(400, 'Choose a start date')
  const amt = Number(amount)
  const d = Math.round(Number(days))
  if (!Number.isFinite(amt) || amt < 0) throw httpError(400, 'Enter a valid amount')
  if (!Number.isFinite(d) || d < 1 || d > 366) throw httpError(400, 'Days must be between 1 and 366')
  if (product && !mongoose.isValidObjectId(product)) throw httpError(400, 'Invalid product')

  const doc = await AdSpend.create({
    startDate: new Date(`${startDate}T00:00:00+03:00`), // Qatar midnight
    days: d, amount: amt, platform, note, product: product || undefined,
  })
  // Round 16: every ad spend change is logged (who, when, the values)
  await AuditLog.create({ action: 'adspend.create', by: String(req.admin?.name || req.admin?.email || 'admin').slice(0, 120), product: doc.product, details: { new: { date: startDate, days: d, amount: amt, platform: doc.platform } } })
  clearChartsCache()
  res.status(201).json(doc)
}))

// edit an entry (the real cost per unit follows automatically: it is calculated on every request)
router.put('/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(400, 'Invalid entry')
  const { startDate, days, amount, platform, note, product } = req.body
  const update = {}
  if (startDate !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) throw httpError(400, 'Choose a start date')
    update.startDate = new Date(`${startDate}T00:00:00+03:00`)
  }
  if (days !== undefined) {
    const d = Math.round(Number(days))
    if (!Number.isFinite(d) || d < 1 || d > 366) throw httpError(400, 'Days must be between 1 and 366')
    update.days = d
  }
  if (amount !== undefined) {
    const amt = Number(amount)
    if (!Number.isFinite(amt) || amt < 0) throw httpError(400, 'Enter a valid amount')
    update.amount = amt
  }
  if (platform !== undefined) update.platform = String(platform).slice(0, 40)
  if (note !== undefined) update.note = String(note).slice(0, 200)
  const unset = {}
  if (product !== undefined) {
    if (product && !mongoose.isValidObjectId(product)) throw httpError(400, 'Invalid product')
    if (product) update.product = product
    else unset.product = 1
  }
  const before = await AdSpend.findById(req.params.id).lean()
  const doc = await AdSpend.findByIdAndUpdate(
    req.params.id,
    { $set: update, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { returnDocument: 'after', runValidators: true },
  ).populate('product', 'name')
  if (!doc) return res.status(404).json({ message: 'Entry not found' })
  const pick = (a) => ({ date: a.startDate, days: a.days, amount: a.amount, platform: a.platform || '', note: a.note || '', product: a.product?._id || a.product || null })
  await AuditLog.create({ action: 'adspend.edit', by: String(req.admin?.name || req.admin?.email || 'admin').slice(0, 120), product: doc.product?._id || doc.product, details: { entry: req.params.id, old: before ? pick(before) : null, new: pick(doc) } })
  clearChartsCache()
  res.json(doc)
}))

// Round 16: delete = moved to the trash (restorable for 30 days on the product's costs page) and logged
router.delete('/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(400, 'Invalid entry')
  await trashEntry(req, null, String(req.params.id), '')
  res.json({ message: 'Deleted' })
}))

export default router