import { Router } from 'express'
import mongoose from 'mongoose'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { httpError } from '../../utils/httpError.js'
import { addDays } from '../analytics/charts.js'
import { today, delivery, funnel, customers, stock, soldInRange } from './insights.js'
import { parseRange, rangeInfo } from '../../utils/dateRange.js'
import InsightAlert from './insightAlert.model.js'

// Admin only (login token): Today panel, the 4 Insights tabs and the alerts (bell).
const router = Router()
router.use(protect)

router.get('/today', asyncHandler(async (req, res) => res.json(await today())))
// Part 1: from / to (Qatar days, strict) and compare (none | previous | lastMonth); no range = the last 30 days
const last30 = (t) => ({ from: addDays(t, -29), to: t })
const BASIS = {
  delivery: 'success rate and zones by order date, delivery times by delivery date',
  funnel: 'by order date (visits by visit day)',
  customers: 'by delivery date',
}
const ranged = (name, fn) => router.get(`/${name}`, asyncHandler(async (req, res) => {
  const r = parseRange(req.query, { fallback: last30 })
  const [current, previous] = await Promise.all([fn(r.from, r.to), r.prev ? fn(r.prev.from, r.prev.to) : null])
  res.json({ ...current, range: { ...current.range, ...rangeInfo(r, BASIS[name]) }, previous })
}))
ranged('delivery', delivery)
ranged('funnel', funnel)
ranged('customers', customers)
// stock: right now; plus units / revenue delivered in the range (each product from its own batch date with restock=product)
router.get('/stock', asyncHandler(async (req, res) => {
  const r = parseRange(req.query)
  if (req.query.restock !== undefined && req.query.restock !== 'product') throw httpError(400, 'restock must be product')
  const base = await stock()
  if (!r) return res.json(base)
  const sold = await soldInRange(r, req.query.restock === 'product')
  res.json({ ...base, range: rangeInfo(r, 'by delivery date'), rows: base.rows.map((row) => ({ ...row, ...(sold.get(row.id) || { soldUnits: 0, soldRevenue: 0, prevUnits: r.prev ? 0 : null, prevRevenue: r.prev ? 0 : null, from: r.from }) })) })
}))

router.get('/alerts', asyncHandler(async (req, res) => {
  const list = await InsightAlert.find().sort({ createdAt: -1 }).limit(30).lean()
  res.json({ unseen: list.filter((a) => !a.seen).length, items: list.map((a) => ({ id: a._id, kind: a.kind, text: a.text, link: a.link, seen: a.seen, at: a.createdAt })) })
}))
router.patch('/alerts/seen', asyncHandler(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((x) => mongoose.isValidObjectId(x)).slice(0, 100)
  const r = await InsightAlert.updateMany(ids.length ? { _id: { $in: ids } } : { seen: false }, { seen: true })
  res.json({ updated: r.modifiedCount })
}))

export default router
