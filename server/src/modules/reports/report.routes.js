import { Router } from 'express'
import ExcelJS from 'exceljs'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import Settings from '../settings/settings.model.js'
import {
  periodOf, previousPeriod, profitReport, compare, deliveryReport, realDeliveryRate, qToday, addDays,
} from '../../utils/reportData.js'
import { reportEmailHtml } from '../../utils/reportEmail.js'
import { batchReport } from '../../utils/batch.js'
import { sendEmail } from '../../utils/email.js'
import { parseRange, rangeInfo, lastDays } from '../../utils/dateRange.js'
import Order from '../orders/order.model.js'
import { AREA_BY_KEY, MUNICIPALITIES, OTHER } from '../../config/areas.js'
import { piecesByVariant, addPiecesSheet } from '../insights/variants.js'
import { conversionData, conversionSheetRows } from '../../utils/conversion.js'
import { bestPeriods, parseQuery as parseBestQuery, FORMULA as BEST_FORMULA } from '../../utils/bestPeriods.js'
import { cached } from '../analytics/charts.js'

const router = Router()
router.use(protect)

const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

// the conversion rate of the same dates (utils/conversion.js, the ONE definition): current and previous period
async function withConversion(r) {
  const prevPeriod = r.range ? r.range.prev : r.previous?.period
  const [current, previous] = await Promise.all([
    conversionData(r.period.from, r.period.to),
    prevPeriod ? conversionData(prevPeriod.from, prevPeriod.to) : null,
  ])
  return { ...r, conversion: { current, previous, label: current.label } }
}

async function profitWithCompare(kind, day, range = null) {
  // Part 1: a date range (from / to / compare). Without compare there is no previous period (null).
  if (range) {
    const period = { kind: 'custom', from: range.from, to: range.to, all: !!range.all }
    const [cur, prev, batch] = await Promise.all([
      profitReport(period),
      range.prev ? profitReport({ kind: 'custom', ...range.prev }) : null,
      batchReport(),
    ])
    return {
      ...cur,
      range: rangeInfo(range, 'by delivery date (failed: by failure date; orders placed: by order date)'),
      previous: prev ? { period: prev.period, totals: prev.totals, products: prev.products.map((p) => ({ id: p.id, profit: p.profit, revenue: p.revenue, units: p.units })), days: prev.days } : null,
      change: prev ? compare(cur.totals, prev.totals) : {},
      batch,
    }
  }
  const period = periodOf(kind === 'month' ? 'month' : 'week', isDay(day) ? day : qToday())
  const [cur, prev] = await Promise.all([profitReport(period), profitReport(previousPeriod(period))])
  // + batch profit (all time): a separate section, it does not change any number of the cash view
  const batch = await batchReport()
  return { ...cur, previous: { period: prev.period, totals: prev.totals }, change: compare(cur.totals, prev.totals), batch }
}
const profitFor = async (q) => withConversion(await profitWithCompare(q.period, q.date, parseRange(q)))

// ---- weekly / monthly profit (cash view), or any range (Part 1) ----
router.get('/profit', asyncHandler(async (req, res) => {
  res.json(await profitFor(req.query))
}))

router.get('/profit.xlsx', asyncHandler(async (req, res) => {
  const r = await profitFor(req.query)
  const label = r.range ? r.range.label : `${r.period.from} to ${r.period.to} (${r.period.kind}) | by delivery date | compared with ${r.previous.period.from} to ${r.previous.period.to}`
  const wb = new ExcelJS.Workbook()
  const sum = wb.addWorksheet('Summary')
  sum.columns = [{ header: 'Number', key: 'k', width: 34 }, { header: 'This period', key: 'a', width: 16 }, { header: 'Previous period', key: 'b', width: 16 }, { header: 'Change %', key: 'c', width: 10 }]
  const T = r.totals
  const P = r.previous?.totals || {}
  const lines = [
    ['Orders placed', 'placed'], ['Delivered', 'delivered'], ['Failed', 'failed'], ['Revenue (delivered, QAR)', 'revenue'],
    ['Base cost of stock bought in the period (QAR)', 'baseCost'], ['Delivery costs (QAR)', 'deliveryCost'], ['Ad spend (QAR)', 'adSpend'], ['Net profit (QAR)', 'net'],
  ]
  sum.addRow({ k: `Period: ${r.period.from} to ${r.period.to} (${r.period.kind})` })
  for (const [name, key] of lines) sum.addRow({ k: name, a: T[key], b: r.previous ? P[key] : '', c: r.previous ? (r.change[key] ?? 'n/a') : '' })
  sum.addRow({})
  sum.addRow({ k: 'Net profit = revenue - base cost of the stock bought in the period (unit cost x units purchased, on the purchase date; a piece still in stock was already paid) - delivery costs - ad spend' })
  // Round 19: test-only purchases and ad spend of the period: listed, NOT in any number above
  sum.addRow({ k: 'Not counted (test entries, QAR)', a: T.excluded || 0, b: r.previous ? P.excluded || 0 : '' })
  for (const x of r.breakdown?.excluded?.purchases || []) sum.addRow({ k: `  Test purchase: ${x.name}, ${x.day}, ${x.units} x ${Number(x.unitCost).toFixed(2)}`, a: Math.round(x.total * 100) / 100 })
  for (const x of r.breakdown?.excluded?.ads || []) sum.addRow({ k: `  Test ad spend: ${x.name || 'Not assigned'}, ${x.from}${x.to !== x.from ? ` to ${x.to}` : ''}`, a: Math.round(x.amount * 100) / 100 })
  // conversion rate: orders by ORDER date (not delivery date), the same number as every screen
  sum.addRow({})
  sum.addRow({ k: r.conversion.label })
  for (const [k, a, b] of conversionSheetRows(r.conversion.current, r.conversion.previous)) sum.addRow({ k, a, b })
  sum.getRow(1).font = { bold: true }
  const pr = wb.addWorksheet('Products')
  pr.columns = [
    { header: 'Product', key: 'name', width: 30 }, { header: 'Units delivered', key: 'units', width: 10 },
    { header: 'Revenue', key: 'revenue', width: 12 }, { header: 'Base cost (stock bought in the period)', key: 'baseCost', width: 14 },
    { header: 'Ad spend', key: 'adSpend', width: 12 }, { header: 'Profit', key: 'profit', width: 12 }, { header: 'Failed rate %', key: 'failedRate', width: 10 },
    { header: 'Bought on', key: 'boughtOn', width: 12 }, { header: 'Units purchased', key: 'unitsBought', width: 10 },
  ]
  for (const p of r.products) pr.addRow({ ...p, boughtOn: p.batch?.purchasedOn || '', unitsBought: p.batch ? p.batch.units : '' })
  if (T.adUnassigned) pr.addRow({ name: 'Ad spend not assigned to a product', adSpend: T.adUnassigned, profit: -T.adUnassigned })
  pr.getRow(1).font = { bold: true }
  const dd = wb.addWorksheet('By day')
  dd.columns = [{ header: 'Day', key: 'day', width: 12 }, { header: 'Delivered', key: 'delivered', width: 10 }, { header: 'Failed', key: 'failed', width: 8 },
    { header: 'Revenue', key: 'revenue', width: 12 }, { header: 'Base cost', key: 'baseCost', width: 12 }, { header: 'Delivery', key: 'delivery', width: 10 },
    { header: 'Ad spend', key: 'adSpend', width: 10 }, { header: 'Profit', key: 'profit', width: 12 }]
  for (const d of r.days) dd.addRow(d)
  dd.getRow(1).font = { bold: true }
  // batch profit (all time): same numbers as the Dashboard, Products and Reports screens (utils/batch.js)
  const bp = wb.addWorksheet('Batch profit (all time)')
  bp.columns = [{ header: 'Product', key: 'name', width: 32 }, { header: 'Units purchased', key: 'unitsPurchased', width: 10 },
    { header: 'Units delivered', key: 'unitsDelivered', width: 10 }, { header: 'Revenue (delivered)', key: 'revenue', width: 14 },
    { header: 'Full cost', key: 'fullCost', width: 12 }, { header: 'Unit cost', key: 'unitCost', width: 10 }, { header: 'Unit profit', key: 'unitProfit', width: 10 },
    { header: 'Full profit', key: 'fullProfit', width: 12 }, { header: 'In stock', key: 'stock', width: 9 }, { header: 'Estimated (variant costs)', key: 'est', width: 12 }]
  for (const row of r.batch.rows) bp.addRow({ ...row, est: row.estimated ? 'yes' : '' })
  bp.addRow({ name: 'TOTAL', ...r.batch.totals, unitCost: undefined, unitProfit: undefined })
  bp.addRow({})
  bp.addRow({ name: 'Full profit = delivered revenue - (base cost x units purchased + ad spend of the product + delivered add-on costs).' })
  bp.addRow({ name: 'Example: 10 bought at QAR 1 (cost 10), 3 delivered at QAR 2 (revenue 6): full profit = 6 - 10 = -4.' })
  bp.addRow({ name: `Pending orders value (not delivered yet, information only): QAR ${r.batch.pending.value} (${r.batch.pending.count} orders)` })
  bp.getRow(1).font = { bold: true }
  // the first row of every sheet = the date label shown on the screen (Part 1b); the column names move to row 2
  for (const ws of [sum, pr, dd, bp]) {
    ws.spliceRows(1, 0, [ws === bp ? `${label} (this sheet: all time)` : label])
    ws.getRow(1).font = { bold: true, color: { argb: 'FF1E3A8A' } }
    ws.getRow(2).font = { bold: true }
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  // Part 2: "Pieces by variant" for the same dates (its own label row is written by addPiecesSheet)
  const pv = await piecesByVariant({ from: r.period.from, to: r.period.to, prev: r.range ? r.range.prev : r.previous?.period ? { from: r.previous.period.from, to: r.previous.period.to } : null })
  addPiecesSheet(wb, pv, `${label} | pieces: delivered by delivery date, pending by order date, returned by failure date`)
  res.setHeader('Content-Disposition', `attachment; filename="${profitFileName(r)}"`)
  await wb.xlsx.write(res)
  res.end()
}))

// "Send me this report now" (to the address in Settings > Reports by email)
router.post('/profit/send', asyncHandler(async (req, res) => {
  const s = await Settings.findOne({ key: 'main' }).lean()
  const to = s?.reportEmail?.to
  if (!to) throw httpError(400, 'Enter the report e-mail address in Settings first')
  const r = await withConversion(await profitWithCompare(req.body?.period, req.body?.date, parseRange(req.body || {})))
  const result = await sendEmail({ to, subject: `${s.storeName || 'Nextova'} ${r.period.kind === 'month' ? 'monthly' : r.period.kind === 'week' ? 'weekly' : 'profit'} report ${r.period.from} to ${r.period.to}`, html: reportEmailHtml(r, s) })
  res.json(result)
}))

// ---- delivery performance (orders placed in the period) ----
// Part 1: from / to strict (Qatar days, at most 366), compare; no range = the last 30 days as before
router.get('/delivery', asyncHandler(async (req, res) => {
  const r = parseRange(req.query, { fallback: (t) => ({ from: addDays(t, -29), to: t }) })
  const [cur, prev] = await Promise.all([deliveryReport(r.from, r.to), r.prev ? deliveryReport(r.prev.from, r.prev.to) : null])
  res.json({ ...cur, range: rangeInfo(r, 'by order date'), previous: prev ? { from: prev.from, to: prev.to, totals: prev.totals, byDay: prev.byDay } : null })
}))

// real delivery rate (Planner "actual"): the last N days, or a range (from / to, Part 1)
router.get('/delivery-rate', asyncHandler(async (req, res) => {
  const r = parseRange(req.query)
  if (r) return res.json({ ...(await realDeliveryRate(r.days, r.to)), range: rangeInfo(r, 'by order date') })
  res.json(await realDeliveryRate(Math.min(365, Math.max(7, Number(req.query.days) || 30))))
}))

// "profit-2026-11-10_to_2026-12-02-vs-2026-10-18_to_2026-11-09.xlsx" (old week / month: as before)
function profitFileName(r) {
  if (!r.range) return `profit-${r.period.kind}-${r.period.from}.xlsx`
  return `profit-${r.range.from}_to_${r.range.to}${r.range.prev ? `-vs-${r.range.prev.from}_to_${r.range.prev.to}` : ''}.xlsx`
}


// ---- ORDERS BY AREA (Reports): orders PLACED in the range, grouped by delivery area or by municipality ----
// orders, delivered rate (delivered / not cancelled), delivered revenue (order totals of the delivered ones, as every
// report counts revenue) and the average time from order to delivery (only orders with a delivery time).
// Older orders without an area are one row "Not set"; areas not in the list one row "Other (not in the list)".
const r1 = (n) => Math.round(n * 10) / 10
router.get('/by-area', asyncHandler(async (req, res) => {
  const { group = 'area', ...rest } = req.query
  if (!['area', 'municipality'].includes(group)) throw httpError(400, 'group must be area or municipality')
  if (Object.keys(rest).some((k) => !['from', 'to', 'compare', 'all'].includes(k))) throw httpError(400, 'Invalid request') // all=1: All time (utils/dateRange.js)
  const range = parseRange(rest, { fallback: lastDays(undefined, 30) })
  const rows = await Order.aggregate([
    { $match: { createdAt: { $gte: range.start, $lt: range.end } } },
    { $group: {
      _id: { $ifNull: ['$customer.areaKey', 'none'] },
      muni: { $first: '$customer.municipalityKey' },
      orders: { $sum: 1 },
      notCancelled: { $sum: { $cond: [{ $ne: ['$status', 'cancelled'] }, 1, 0] } },
      delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
      revenue: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, { $ifNull: ['$total', 0] }, 0] } },
      timed: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'delivered'] }, { $gt: ['$deliveredAt', null] }] }, 1, 0] } },
      hours: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'delivered'] }, { $gt: ['$deliveredAt', null] }] }, { $divide: [{ $subtract: ['$deliveredAt', '$createdAt'] }, 3600000] }, 0] } },
    } },
  ])
  const muniOf = (r) => (r._id === 'none' ? 'none' : r._id === OTHER ? OTHER : r.muni || AREA_BY_KEY.get(r._id)?.municipalityKey || 'none')
  const labelOf = (key, kind) => {
    if (key === 'none') return { en: 'Not set', ar: 'غير محدد' }
    if (key === OTHER) return { en: 'Other (not in the list)', ar: 'أخرى (غير موجودة في القائمة)' }
    const x = kind === 'municipality' ? MUNICIPALITIES.find((m) => m.key === key) : AREA_BY_KEY.get(key)
    return x ? { en: x.nameEn, ar: x.nameAr } : { en: key, ar: key }
  }
  const buckets = new Map()
  for (const r of rows) {
    const key = group === 'municipality' ? muniOf(r) : r._id
    const b = buckets.get(key) || { key, municipality: group === 'area' ? muniOf(r) : key, orders: 0, notCancelled: 0, delivered: 0, revenue: 0, timed: 0, hours: 0 }
    for (const k of ['orders', 'notCancelled', 'delivered', 'revenue', 'timed', 'hours']) b[k] += r[k]
    buckets.set(key, b)
  }
  const items = [...buckets.values()].map((b) => ({
    key: b.key,
    name: labelOf(b.key, group),
    municipality: group === 'area' ? { key: b.municipality, ...labelOf(b.municipality, 'municipality') } : undefined,
    orders: b.orders,
    delivered: b.delivered,
    deliveredRate: b.notCancelled ? r1((b.delivered / b.notCancelled) * 100) : null,
    revenue: Math.round(b.revenue * 100) / 100,
    avgDeliveryHours: b.timed ? r1(b.hours / b.timed) : null,
  })).sort((a, b) => (a.key === 'none') - (b.key === 'none') || b.orders - a.orders || b.revenue - a.revenue)
  res.set('Cache-Control', 'no-store')
  res.json({ group, items, range: rangeInfo(range, 'orders placed in the range (revenue: the delivered ones)') })
}))

// ---- BEST PERIODS (utils/bestPeriods.js): delivered orders by delivered date, Qatar months / quarters / weeks / days ----
// view=year&year=2026 | view=month&month=2026-12 | view=all. Cached like the other numbers (emptied after every order
// change), keyed by the Qatar day too so "in progress" moves at midnight.
const bestFor = (sel, full = false) => cached(`best:${sel.view}:${sel.year || sel.month || ''}:${qToday()}:${full}`, () => bestPeriods(sel, { full }), 30000)

router.get('/best-periods', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json(await bestFor(parseBestQuery(req.query)))
}))

router.get('/best-periods.xlsx', asyncHandler(async (req, res) => {
  const sel = parseBestQuery(req.query)
  const r = await bestFor(sel, true)
  const label = `Best periods | ${sel.view === 'year' ? `year ${sel.year}` : sel.view === 'month' ? `month ${sel.month}` : `all time (${r.range?.from || '-'} to ${r.range?.to || '-'})`} | delivered orders by delivered date, Qatar time`
  const wb = new ExcelJS.Workbook()
  const state = (p) => [p.partial ? 'partial' : '', p.status === 'current' ? 'in progress' : p.status === 'future' ? 'not started' : ''].filter(Boolean).join(', ')
  const sheet = (name, list) => {
    const ws = wb.addWorksheet(name)
    ws.columns = [
      { header: 'Period', key: 'label', width: 26 }, { header: 'From', key: 'from', width: 12 }, { header: 'To', key: 'to', width: 12 },
      { header: 'Note', key: 'note', width: 18 }, { header: 'Revenue (delivered, QAR)', key: 'revenue', width: 16 }, { header: 'Profit (QAR)', key: 'profit', width: 14 },
      { header: 'Delivered orders', key: 'orders', width: 12 }, { header: 'Pieces sold', key: 'pieces', width: 10 },
      { header: 'Base cost (QAR)', key: 'baseCost', width: 14 }, { header: 'Delivery costs (QAR)', key: 'deliveryCost', width: 14 }, { header: 'Ad spend (QAR)', key: 'adSpend', width: 12 },
    ]
    for (const p of list) ws.addRow({ ...p, note: state(p) })
    ws.addRow({})
    ws.addRow({ label: BEST_FORMULA })
    ws.spliceRows(1, 0, [label])
    ws.getRow(1).font = { bold: true, color: { argb: 'FF1E3A8A' } }
    ws.getRow(2).font = { bold: true }
  }
  const P = r.periods
  sheet('Months', P.months || [])
  sheet('Quarters', P.quarters || [])
  sheet('Weeks', P.weeks || [])
  sheet('Days', P.days || [])
  if (P.years) sheet('Years', P.years)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="best-periods-${sel.view}${sel.year ? `-${sel.year}` : sel.month ? `-${sel.month}` : ''}.xlsx"`)
  await wb.xlsx.write(res)
  res.end()
}))

export default router
