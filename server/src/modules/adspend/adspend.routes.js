import { Router } from 'express'
import mongoose from 'mongoose'
import AdSpend from './adspend.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { realCostMap } from '../../utils/realCost.js'
import { profitReport } from '../../utils/reportData.js'
import { parseRange, rangeInfo, lastDays } from '../../utils/dateRange.js'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import { weeklyState, weekRows, saveWeek, snooze, searchProducts, MAX_ROWS } from './weekly.js'
import costsRouter, { trashEntry, restoreEntry } from './costs.routes.js'
import { western } from './purchaseEdit.js'
import AuditLog from '../system/audit.model.js'
import { clearChartsCache } from '../analytics/charts.js'

const router = Router()
router.use(protect)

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
  const [cur, prev] = await Promise.all([byProduct(r.from, r.to, r.all), r.prev ? byProduct(r.prev.from, r.prev.to) : null])
  res.json({ days: r.days, ...cur, range: rangeInfo(r, 'ad spend by ad entry date, revenue by delivery date, stock cost by purchase date'), previous: prev })
}))

// Round 17: the money of each row is the Reports product row of the same days (utils/reportData.js profitReport), so
// this table, Reports, Product costs, Insights and the Dashboard show the same profit:
//   revenue = delivered orders (by delivery date), base cost = the whole batch when it was bought in the range
//   (unit cost x units purchased, on the purchase date), ad spend = entries dated in the range.
// Before Round 17: revenue of orders PLACED in the range, profit = revenue - real cost per unit x pieces delivered.
// The real cost per unit columns (base + all-time ads / units purchased) stay as information.
async function byProduct(from, today, all = false) {
  const report = await profitReport({ from, to: today, all })
  const list = report.products.filter((p) => p.id !== 'deleted' && mongoose.isValidObjectId(p.id) && (p.units > 0 || p.adSpend > 0 || p.batchCost > 0))
  const costs = await realCostMap(list.map((p) => p.id))
  const rows = list.map((p) => {
    const c = costs.get(p.id)
    return {
      id: p.id,
      name: p.name || 'Deleted product',
      spend: p.adSpend,                        // ad spend in the chosen period
      adSpendTotal: c ? c.adSpendTotal : null, // all-time ad spend used for the real cost
      unitsPurchased: c ? c.unitsPurchased : null,
      unitsPurchasedIsDefault: c ? c.unitsPurchasedIsDefault : null,
      baseCost: c ? c.baseCost : null,         // unit cost (information)
      adPerUnit: c ? c.adPerUnit : null,
      realCost: c ? c.realCost : 0,
      needsUnits: c ? c.needsUnits : false,
      units: p.units,
      orders: p.deliveredOrders,
      revenue: p.revenue,
      batchCost: p.batchCost,                  // base cost of a batch bought in the period (whole batch)
      hasPurchase: p.hasPurchase,
      adPerOrder: p.deliveredOrders ? r2(p.adSpend / p.deliveredOrders) : null,
      profit: p.profit,
      profitPerUnit: p.units ? r2(p.profit / p.units) : null,
    }
  }).sort((a, b) => b.spend - a.spend || b.revenue - a.revenue)
  return { rows, unassigned: report.totals.adUnassigned }
}

router.post('/', asyncHandler(async (req, res) => {
  const { startDate, days = 7, amount, platform, note, product, countsInCost } = req.body
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) throw httpError(400, 'Choose a start date')
  // Round 19: "Real ad spend" (default: no field) or "Test only" (false)
  if (countsInCost !== undefined && typeof countsInCost !== 'boolean') throw httpError(400, 'countsInCost must be true or false')
  const amt = Number(amount)
  const d = Math.round(Number(days))
  if (!Number.isFinite(amt) || amt < 0) throw httpError(400, 'Enter a valid amount')
  if (!Number.isFinite(d) || d < 1 || d > 366) throw httpError(400, 'Days must be between 1 and 366')
  if (product && !mongoose.isValidObjectId(product)) throw httpError(400, 'Invalid product')

  const doc = await AdSpend.create({
    startDate: new Date(`${startDate}T00:00:00+03:00`), // Qatar midnight
    days: d, amount: amt, platform, note, product: product || undefined,
    ...(countsInCost === false ? { countsInCost: false } : {}),
  })
  // Round 16: every ad spend change is logged (who, when, the values)
  await AuditLog.create({ action: 'adspend.create', by: String(req.admin?.name || req.admin?.email || 'admin').slice(0, 120), product: doc.product, details: { new: { date: startDate, days: d, amount: amt, platform: doc.platform, countsInCost: countsInCost !== false } } })
  clearChartsCache()
  res.status(201).json(doc)
}))

// edit an entry (the real cost per unit follows automatically: it is calculated on every request)
router.put('/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(400, 'Invalid entry')
  const { startDate, days, platform, note, product, countsInCost, version } = req.body
  const amount = typeof req.body.amount === 'string' ? western(req.body.amount) : req.body.amount
  const update = {}
  if (countsInCost !== undefined && typeof countsInCost !== 'boolean') throw httpError(400, 'countsInCost must be true or false')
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
    if (amt > 1000000) throw httpError(400, 'Amount: at most 1,000,000')
    update.amount = Math.round(amt * 100) / 100
  }
  if (platform !== undefined) update.platform = String(platform).slice(0, 40)
  if (note !== undefined) update.note = String(note).slice(0, 200)
  const unset = {}
  if (countsInCost === false) update.countsInCost = false
  if (countsInCost === true) unset.countsInCost = 1 // real again: exactly as an entry without the flag
  if (product !== undefined) {
    if (product && !mongoose.isValidObjectId(product)) throw httpError(400, 'Invalid product')
    if (product) update.product = product
    else unset.product = 1
  }
  const before = await AdSpend.findById(req.params.id).lean()
  if (!before) return res.status(404).json({ message: 'Entry not found (it may have been deleted: reload)' })
  if (before.source === 'manual-total') throw httpError(400, 'A manual total is edited on the product costs page')
  // Round 21: the version the page showed (updatedAt): an entry saved meanwhile (another tab) is not overwritten
  if (version !== undefined && (typeof version !== 'string' || new Date(before.updatedAt).toISOString() !== version)) {
    throw Object.assign(httpError(409, 'This entry was changed, reload. (It was saved meanwhile, for example in another tab.)'), { payload: { code: 'conflict' } })
  }
  const doc = await AdSpend.findOneAndUpdate(
    { _id: req.params.id, updatedAt: before.updatedAt },
    { $set: update, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { returnDocument: 'after', runValidators: true },
  ).populate('product', 'name')
  if (!doc) throw Object.assign(httpError(409, 'This entry was changed, reload.'), { payload: { code: 'conflict' } })
  const pick = (a) => ({ date: a.startDate, days: a.days, amount: a.amount, platform: a.platform || '', note: a.note || '', product: a.product?._id || a.product || null, countsInCost: a.countsInCost !== false })
  await AuditLog.create({ action: 'adspend.edit', by: String(req.admin?.name || req.admin?.email || 'admin').slice(0, 120), product: doc.product?._id || doc.product, details: { ref: req.params.id, entry: req.params.id, old: before ? pick(before) : null, new: pick(doc) } })
  clearChartsCache()
  res.json(doc)
}))

// Round 16: delete = moved to the trash (restorable for 30 days on the product's costs page) and logged
router.delete('/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(400, 'Invalid entry')
  await trashEntry(req, null, String(req.params.id), '')
  res.json({ message: 'Deleted' })
}))
// Round 21: Undo of a delete on this page (general entries too): the same entry, same _id, once
router.post('/:id/restore', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(400, 'Invalid entry')
  await restoreEntry(req, null, String(req.params.id))
  res.json({ ok: true })
}))
// Round 21: the last changes of one entry (History): who, when, old and new values
router.get('/:id/history', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(400, 'Invalid entry')
  const id = String(req.params.id)
  const rows = await AuditLog.find({ action: { $in: ['adspend.create', 'adspend.edit', 'adspend.delete', 'adspend.restore', 'cost.countsInCost', 'adspend.manualTotal'] }, $or: [{ 'details.ref': id }, { 'details.entry': id }, { 'details.changes.id': id }] })
    .sort({ at: -1 }).limit(20).lean()
  res.set('Cache-Control', 'no-store')
  res.json({ items: rows.map((l) => ({ id: String(l._id), action: l.action, by: l.by || '', at: l.at, details: l.details || {} })) })
}))

export default router