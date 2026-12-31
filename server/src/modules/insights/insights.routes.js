import { Router } from 'express'
import mongoose from 'mongoose'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { httpError } from '../../utils/httpError.js'
import { addDays } from '../analytics/charts.js'
import { today, delivery, funnel, customers, stock, soldInRange } from './insights.js'
import { parseRange, rangeInfo } from '../../utils/dateRange.js'
import InsightAlert from './insightAlert.model.js'
import rateLimit from 'express-rate-limit'
import ExcelJS from 'exceljs'
import { piecesByVariant, addPiecesSheet } from './variants.js'
import { conversionData, parseSources } from '../../utils/conversion.js'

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

// PIECES SOLD BY VARIANT (Part 2): strict from / to / compare (the last 30 days when none), optional product id.
// Heavier than the other tabs: its own limit (60 a minute per address) on top of the global /api limit, 30 s cache.
const piecesLimit = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests, wait a moment' } })
const PIECES_BASIS = 'delivered pieces by delivery date, pending by order date, returned by failure date'
function piecesQuery(q) {
  for (const k of Object.keys(q)) if (!['from', 'to', 'compare', 'all', 'product'].includes(k)) throw httpError(400, `Unknown parameter ${String(k).slice(0, 20)}`)
  const r = parseRange(q, { fallback: last30 })
  const p = q.product
  if (p !== undefined && (typeof p !== 'string' || !mongoose.isValidObjectId(p) || !/^[a-f0-9]{24}$/i.test(p))) throw httpError(400, 'product must be a product id')
  return { r, product: p || null }
}
router.get('/pieces-by-variant', piecesLimit, asyncHandler(async (req, res) => {
  const { r, product } = piecesQuery(req.query)
  const data = await piecesByVariant(r, { product })
  res.json({ ...data, range: rangeInfo(r, PIECES_BASIS) })
}))
router.get('/pieces-by-variant.xlsx', piecesLimit, asyncHandler(async (req, res) => {
  const { r, product } = piecesQuery(req.query)
  const data = await piecesByVariant(r, { product })
  const wb = new ExcelJS.Workbook()
  addPiecesSheet(wb, data, rangeInfo(r, PIECES_BASIS).label)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="pieces-by-variant-${r.from}_to_${r.to}${r.prev ? `-vs-${r.prev.from}_to_${r.prev.to}` : ''}.xlsx"`)
  await wb.xlsx.write(res)
  res.end()
}))

// CONVERSION RATE (utils/conversion.js, the ONE definition): strict from / to / compare (the last 30 days when none)
// and sources (the "Include manual (WhatsApp) orders" switch). The previous period uses the same rule.
router.get('/conversion', asyncHandler(async (req, res) => {
  for (const k of Object.keys(req.query)) if (!['from', 'to', 'compare', 'all', 'sources'].includes(k)) throw httpError(400, `Unknown parameter ${String(k).slice(0, 20)}`)
  const r = parseRange(req.query, { fallback: last30 })
  const sources = parseSources(req.query.sources)
  const [current, previous] = await Promise.all([conversionData(r.from, r.to, { sources }), r.prev ? conversionData(r.prev.from, r.prev.to, { sources }) : null])
  res.json({ ...current, previous, range: rangeInfo(r, 'orders by order date, visitors by visit day') })
}))

router.get('/alerts', asyncHandler(async (req, res) => {
  // Round 19: the badge counts every unseen alert (the list shows the last 30); the bell shows "99+" above 99
  const [list, unseen] = await Promise.all([InsightAlert.find().sort({ createdAt: -1 }).limit(30).lean(), InsightAlert.countDocuments({ seen: false })])
  res.json({ unseen, items: list.map((a) => ({ id: a._id, kind: a.kind, text: a.text, ...(a.ar ? { ar: a.ar } : {}), link: a.link, seen: a.seen, at: a.createdAt })) })
}))
router.patch('/alerts/seen', asyncHandler(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((x) => mongoose.isValidObjectId(x)).slice(0, 100)
  const r = await InsightAlert.updateMany(ids.length ? { _id: { $in: ids } } : { seen: false }, { seen: true })
  res.json({ updated: r.modifiedCount })
}))

export default router
