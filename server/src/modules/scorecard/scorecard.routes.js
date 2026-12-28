// Admin: Product scorecard (Round 18). Advice only: these routes never change anything (GET only).
//   GET /scorecard                 the table: rows of one page + counts per verdict
//   GET /scorecard/export.xlsx     the current view (every page) as an Excel file
//   GET /scorecard/summary         the Dashboard "Next actions" widget: counts per verdict, last 30 days
//   GET /scorecard/product/:id     the badge on the Product costs page (the same row as the table)
import { Router } from 'express'
import mongoose from 'mongoose'
import ExcelJS from 'exceljs'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { parseRange, rangeInfo, lastDays } from '../../utils/dateRange.js'
import { VERDICTS, VERDICT_LABEL } from '../../utils/scorecard.js'
import { RECENT_DAYS, SORTS, TYPES, scorecardAll, viewOf } from './scorecard.js'

const router = Router()
router.use(protect)
const bad = (msg) => httpError(400, msg)
const BASIS = 'batch numbers: whole current batch (all time); return rate, conversion and ad cost: the range; days left: last 14 days'
const ALLOWED = new Set(['from', 'to', 'all', 'compare', 'verdict', 'type', 'q', 'archived', 'sort', 'dir', 'page', 'limit'])

// STRICT: an unknown parameter, a repeated one or a value out of its list is a clear 400
const one = (q, k) => {
  const v = q[k]
  if (v !== undefined && typeof v !== 'string') throw bad(`${k} must be a single value`)
  return v
}
const list = (raw, allowed, name) => {
  if (raw === undefined || raw === '' || raw === 'all') return []
  const items = [...new Set(raw.split(',').map((x) => x.trim()))]
  const wrong = items.filter((x) => !allowed.includes(x))
  if (wrong.length) throw bad(`${name} must be a comma list of: ${allowed.join(', ')}`)
  return items
}
const int = (raw, def, min, max, name) => {
  if (raw === undefined || raw === '') return def
  if (!/^\d{1,6}$/.test(raw) || +raw < min || +raw > max) throw bad(`${name} must be a whole number from ${min} to ${max}`)
  return +raw
}
export function parseQuery(query = {}) {
  const unknown = Object.keys(query).filter((k) => !ALLOWED.has(k))
  if (unknown.length) throw bad(`Unknown parameter: ${unknown.join(', ')}`)
  for (const k of ALLOWED) one(query, k)
  const r = parseRange(query, { fallback: lastDays(30) }) // default: the last 30 days
  const q = query.q ?? ''
  if (q.length > 100) throw bad('q must be at most 100 characters')
  const archived = query.archived ?? '0'
  if (!['0', '1'].includes(archived)) throw bad('archived must be 1 or 0')
  const sort = query.sort || 'verdict'
  if (!(sort in SORTS)) throw bad(`sort must be one of: ${Object.keys(SORTS).join(', ')}`)
  const dir = query.dir || 'asc'
  if (!['asc', 'desc'].includes(dir)) throw bad('dir must be asc or desc')
  return {
    r,
    view: { verdicts: list(query.verdict, VERDICTS, 'verdict'), types: list(query.type, TYPES, 'type'), q, archived: archived === '1', sort, dir },
    page: int(query.page, 1, 1, 10000, 'page'),
    limit: int(query.limit, 50, 1, 500, 'limit'),
  }
}

router.get('/', asyncHandler(async (req, res) => {
  const { r, view, page, limit } = parseQuery(req.query)
  const { rows, rules } = await scorecardAll(r)
  const v = viewOf(rows, view)
  const pages = Math.max(1, Math.ceil(v.list.length / limit))
  res.set('Cache-Control', 'no-store')
  res.json({
    range: rangeInfo(r, BASIS), rules, recentDays: RECENT_DAYS,
    counts: v.counts, total: v.total, filtered: v.list.length, page, pages, limit,
    rows: v.list.slice((page - 1) * limit, page * limit),
  })
}))

router.get('/summary', asyncHandler(async (req, res) => {
  if (Object.keys(req.query).length) throw bad('summary takes no parameters (always the last 30 days)')
  const r = parseRange({}, { fallback: lastDays(30) })
  const { rows } = await scorecardAll(r)
  res.set('Cache-Control', 'no-store')
  res.json({ range: rangeInfo(r, BASIS), counts: viewOf(rows, {}).counts })
}))

router.get('/product/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw bad('Not a valid product id')
  const unknown = Object.keys(req.query).filter((k) => !['from', 'to', 'all', 'compare'].includes(k))
  if (unknown.length) throw bad(`Unknown parameter: ${unknown.join(', ')}`)
  const r = parseRange(req.query, { fallback: lastDays(30) })
  const { rows, rules } = await scorecardAll(r)
  const row = rows.find((x) => x.id === req.params.id)
  if (!row) throw httpError(404, 'Product not found')
  res.set('Cache-Control', 'no-store')
  res.json({ range: rangeInfo(r, BASIS), rules, row })
}))

const TYPE_LABEL = { test: 'Test', ads: 'Hidden (ads only)', bundle: 'Bundle-only', normal: 'Normal' }
router.get('/export.xlsx', asyncHandler(async (req, res) => {
  const { r, view } = parseQuery(req.query)
  const { rows } = await scorecardAll(r)
  const { list: out } = viewOf(rows, view)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Scorecard')
  ws.columns = [
    { header: 'Product', key: 'name', width: 32 }, { header: 'Type', key: 'type', width: 16 },
    { header: 'Verdict', key: 'verdict', width: 16 }, { header: 'Reason', key: 'reason', width: 60 },
    { header: 'Profit per piece purchased (QAR)', key: 'profitPerPiece', width: 16 }, { header: 'Cost recovered (%)', key: 'recoveredPct', width: 12 },
    { header: 'Return rate (%)', key: 'returnRate', width: 12 }, { header: 'Conversion (%)', key: 'conversion', width: 12 },
    { header: 'Ad cost per delivered order (QAR)', key: 'adPerOrder', width: 16 }, { header: 'Ad spend in range (QAR)', key: 'adSpend', width: 14 },
    { header: 'Stock left (pcs)', key: 'stock', width: 10 }, { header: 'Days of stock left', key: 'daysLeft', width: 10 },
    { header: 'Delivered orders', key: 'deliveredOrders', width: 10 }, { header: 'Delivered pieces', key: 'pieces', width: 10 },
    { header: 'Delivered revenue (QAR)', key: 'revenue', width: 14 }, { header: 'Batch profit (QAR)', key: 'batchProfit', width: 14 },
    { header: 'Units purchased', key: 'unitsPurchased', width: 10 },
  ]
  const na = (v) => (v === null || v === undefined ? 'n/a' : v)
  for (const x of out) {
    ws.addRow({
      ...x, name: `${x.name}${x.archived ? ' (archived)' : ''}`, type: TYPE_LABEL[x.type], verdict: VERDICT_LABEL[x.verdict].en, reason: x.reason.en,
      profitPerPiece: na(x.profitPerPiece), recoveredPct: na(x.recoveredPct), returnRate: na(x.returnRate), conversion: na(x.conversion),
      adPerOrder: na(x.adPerOrder), daysLeft: x.daysLeft === null ? 'no recent sales' : x.daysLeft, batchProfit: na(x.batchProfit),
    })
  }
  ws.addRow({})
  ws.addRow({ name: 'Profit per piece purchased = batch profit / units purchased; cost recovered = delivered revenue / full cost (whole current batch, the Batch tracker). Return rate = failed / returned orders / (delivered + failed / returned) in the range. Conversion = delivered orders created in the range / unique visitors of the product page. Days left = stock / delivered pieces per day over the last 14 days. Verdicts are advice only.' })
  ws.spliceRows(1, 0, [`Product scorecard | ${rangeInfo(r, BASIS).label}`])
  ws.getRow(1).font = { bold: true, color: { argb: 'FF1E3A8A' } }
  ws.getRow(2).font = { bold: true }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="product-scorecard-${r.from}-to-${r.to}.xlsx"`)
  await wb.xlsx.write(res)
  res.end()
}))

export default router
