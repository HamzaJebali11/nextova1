// PRODUCT COSTS (Round 16): Ads and costs > a product > "Product costs" (/admin/ads-costs/<productId>).
// Every number is read from the EXISTING functions, never calculated a second way:
//   - the batch (all time) and its tracker: batchReport([id]) -> batchOf + trackerOf (utils/batch.js)
//   - the summary of the chosen range: profitReport (utils/reportData.js), the same function as Reports
// Changes are reversible or logged (AuditLog: old and new values, who, when, note):
//   - purchase (the product's ONE batch: unit cost, units purchased, purchase date): edited in place, logged
//   - ad spend entries: add (one day, or a range split evenly to the cent), edit, delete = moved to the trash
//     collection (restorable for 30 days), restore
//   - "Set total manually": ONE adjustment entry (source 'manual-total') = the total you set - the calculated total,
//     dated at the end of the period. A new total for the same product + type + period replaces it (atomic upsert).
//     Undo = delete it (to the trash). The original entries are never touched.
import { Router } from 'express'
import mongoose from 'mongoose'
import AdSpend from './adspend.model.js'
import AdSpendTrash from './adspendTrash.model.js'
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import AuditLog from '../system/audit.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { batchReport, purchaseDayOf } from '../../utils/batch.js'
import { profitReport } from '../../utils/reportData.js'
import { parseRange, rangeInfo, qToday, qDayOf, addDays, daysIn, isDayKey, startOf } from '../../utils/dateRange.js'
import { clearChartsCache } from '../analytics/charts.js'
import { PURCHASE_FIELDS, REAL_ADS, countsInCost, purchaseParts } from '../../utils/realCost.js'
import * as PE from './purchaseEdit.js'

const router = Router({ mergeParams: true })
const DAY = 86400000
const TRASH_DAYS = 30
const MAX_MONEY = 1000000   // one entry / one total: at most QAR 1,000,000
const MAX_UNITS = 1000000
const MAX_UNIT_COST = 100000
const r2 = (n) => Math.round(n * 100) / 100 + 0
const who = (req) => String(req.admin?.name || req.admin?.email || 'admin').slice(0, 120)
const bad = (m) => httpError(400, m)
const isId = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)
const text = (v, max, name) => {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v !== 'string') throw bad(`${name} must be text`)
  if (v.trim().length > max) throw bad(`${name}: at most ${max} characters`)
  return v.trim()
}
// money: a number or numeric text with at most 2 decimals, within [min, MAX_MONEY]
function money(v, name, { min = 0, max = MAX_MONEY } = {}) {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : ''
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw bad(`${name}: a number with at most 2 decimals`)
  const n = Number(s)
  if (n < min) throw bad(min === 0 ? `${name} must not be negative` : `${name} is too low`)
  if (n > max) throw bad(`${name}: at most ${max.toLocaleString('en')}`)
  return n
}
function day(v, name) {
  if (!isDayKey(v)) throw bad(`${name} must be a real date written YYYY-MM-DD`)
  if (v > qToday()) throw bad(`${name} cannot be in the future`)
  return v
}
// only these keys may be sent (anything else: 400, never written)
const only = (body, keys) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Invalid request')
  for (const k of Object.keys(body)) if (!keys.includes(k)) throw bad(`Unknown field: ${k}`)
  return body
}

// double submit: the same change from the same admin within 4 s is refused (a double click, a retried tap)
const recent = new Map()
function once(req, key) {
  const k = `${who(req)}|${key}`
  const now = Date.now()
  for (const [x, at] of recent) if (now - at > 4000) recent.delete(x)
  if (recent.has(k)) throw httpError(409, 'This change was just saved. Wait a moment before sending it again.')
  recent.set(k, now)
}
// the cost changes this page lists in its log
const LOGGED = ['cost.purchase', 'cost.purchaseAdd', 'cost.purchaseDelete', 'cost.purchaseEdit', 'cost.purchaseRestore', 'cost.countsInCost', 'adspend.create', 'adspend.edit', 'adspend.delete', 'adspend.restore', 'adspend.manualTotal']
const audit = (req, action, pid, name, details) => AuditLog.create({ action, by: who(req), product: pid, name: String(name || '').slice(0, 300), details })
// every page reads the new numbers at once (the analytics answers are cached for 45 s)
const changed = () => clearChartsCache()

async function productOf(pid) {
  if (!isId(pid) || !mongoose.isValidObjectId(pid)) throw bad('Invalid product')
  const p = await Product.findById(pid).select(`${PURCHASE_FIELDS} +purchaseNote +deletedPurchases name images price stock soldCount isActive lifecycle bundleOnly createdAt`).lean()
  if (!p) throw httpError(404, 'Product not found')
  return p
}
const SOURCE = (a) => (a.source === 'weekly' ? 'weekly' : a.source === 'manual-total' ? 'manual-total' : 'manual')
const entryOut = (a) => ({
  id: String(a._id), date: qDayOf(a.startDate), days: a.days || 1, amount: r2(a.amount || 0), platform: a.platform || '', note: a.note || '',
  source: SOURCE(a), countsInCost: countsInCost(a), ...(a.source === 'manual-total' ? { costType: a.costType || 'ads', periodFrom: a.periodFrom, periodTo: a.periodTo, reason: a.reason || '', by: a.by || '', calculated: a.calculated, total: a.total, at: a.updatedAt } : {}),
  createdAt: a.createdAt, updatedAt: a.updatedAt,
  // Round 21: sent back with an edit: a change made meanwhile (another tab) is refused instead of overwritten
  version: a.updatedAt ? new Date(a.updatedAt).toISOString() : '',
  ...(a.product ? { product: String(a.product) } : {}),
})

// the calculated total of one cost type over a period, without the manual total being replaced (key)
async function calculatedTotal(pid, type, from, to, batch) {
  const others = { product: new mongoose.Types.ObjectId(pid), source: 'manual-total', costType: type, $nor: [{ periodFrom: from, periodTo: to }] }
  if (type === 'base') {
    // base cost = unit cost x units purchased (the batch) + the other base corrections already made
    const adj = await AdSpend.find({ ...others, ...REAL_ADS }).lean()
    return r2(batch.baseCostTotal + adj.reduce((s, a) => s + (a.amount || 0), 0))
  }
  // ad spend entries of the product dated in the period (every source, the other manual totals included)
  const rows = await AdSpend.find({
    ...REAL_ADS, product: new mongoose.Types.ObjectId(pid), startDate: { $gte: startOf(from), $lt: startOf(addDays(to, 1)) },
    $nor: [{ source: 'manual-total', costType: 'base' }, { source: 'manual-total', costType: 'ads', periodFrom: from, periodTo: to }],
  }).lean()
  return r2(rows.reduce((s, a) => s + (a.amount || 0), 0))
}
// the period of a manual total: from / to (default: the whole history = the first order or entry of the product -> today)
async function periodOf(pid, from, to) {
  if (from || to) {
    const f = day(from, 'From'), t = day(to, 'To')
    if (f > t) throw bad('From must not be after To')
    return { from: f, to: t }
  }
  const oid = new mongoose.Types.ObjectId(pid)
  const [o, a, pr] = await Promise.all([
    Order.findOne({ 'items.product': oid }, { createdAt: 1 }).sort({ createdAt: 1 }).lean(),
    AdSpend.findOne({ product: oid }, { startDate: 1 }).sort({ startDate: 1 }).lean(),
    Product.findById(oid).select('+batchPurchasedOn createdAt').lean(),
  ])
  // All time starts at the first order, ad entry or the batch purchase (its base cost belongs to that day)
  const firsts = [o && qDayOf(o.createdAt), a && qDayOf(a.startDate), pr && purchaseDayOf(pr)].filter(Boolean).sort()
  const today = qToday()
  return { from: firsts[0] && firsts[0] < today ? firsts[0] : today, to: today }
}

// ---------------------------------------------------------------- the page
router.get('/', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const p = await productOf(pid)
  const oid = new mongoose.Types.ObjectId(pid)
  // the summary range (default All time = the product's first record -> today)
  const def = await periodOf(pid)
  const r = parseRange(req.query, { fallback: () => def }) || def
  const all = r.all || (req.query.from === undefined && req.query.to === undefined)
  const showDeleted = req.query.deleted === '1'
  const [batch, report, entries, trash, log] = await Promise.all([
    batchReport([pid]),
    profitReport({ from: r.from, to: r.to, all }),
    AdSpend.find({ product: oid }).sort({ startDate: -1, _id: -1 }).limit(1000).lean(),
    showDeleted ? AdSpendTrash.find({ product: oid, restoredAt: null, deletedAt: { $gte: new Date(Date.now() - TRASH_DAYS * DAY) } }).sort({ deletedAt: -1 }).limit(200).lean() : [],
    AuditLog.find({ product: oid, action: { $in: [...LOGGED] } }).sort({ at: -1 }).limit(100).lean(),
  ])
  const b = batch.rows[0]
  const row = report.products.find((x) => x.id === pid) || { units: 0, revenue: 0, baseCost: 0, batchCost: 0, addonCost: 0, adSpend: 0, deliveredOrders: 0, profit: 0, hasPurchase: false }
  const fullCost = r2(row.baseCost + row.adSpend)
  // the base corrections are summed with the ad spend by the cost functions: shown apart here
  const baseAdj = r2(entries.filter((a) => a.source === 'manual-total' && a.costType === 'base' && countsInCost(a)).reduce((s, a) => s + (a.amount || 0), 0))
  // Round 19: every purchase of the batch, real or test only (test only: listed, never counted)
  const pp = purchaseParts(p)
  const testAds = entries.filter((a) => !countsInCost(a))
  res.set('Cache-Control', 'no-store')
  res.json({
    product: { id: pid, name: p.name?.en || '', nameAr: p.name?.ar || '', image: p.images?.[0]?.url || '', price: p.price, stock: p.stock || 0, active: p.isActive !== false },
    purchase: { version: PE.versionOf(PE.mainValues(p)), note: p.purchaseNote || '', rawUnitCost: Number(p.costPrice) || 0, unitCost: r2(Number(p.costPrice) || 0), units: Number(p.unitsPurchased) || 0, unitsIsDefault: b.unitsPurchasedIsDefault, effectiveUnits: b.unitsPurchased, purchasedOn: p.batchPurchasedOn || '', baseCost: b.baseCostTotal, estimated: b.estimated, countsInCost: p.purchaseCountsInCost !== false, mainUnits: pp.parts[0].units, mainUnitsIsDefault: pp.parts[0].isDefault },
    // Round 19: the purchases added on this page (each real or test only); the main one above is purchases[0] of the batch
    purchases: pp.parts.filter((x) => !x.main).map((x) => {
      const raw = (p.purchases || []).find((y) => String(y._id) === x.id)
      return { id: x.id, version: PE.versionOf(PE.batchValues(raw)), units: x.units, unitCost: PE.r3(x.unitCost), total: r2(x.base), purchasedOn: x.day, countsInCost: x.counts, addedToStock: x.addedToStock, note: x.note, by: x.by, at: x.at }
    }),
    // Round 21: removed purchases of the last 30 days (restorable); never in a total
    deletedPurchases: (p.deletedPurchases || []).filter((x) => x && x.deletedAt && Date.now() - new Date(x.deletedAt).getTime() <= TRASH_DAYS * DAY)
      .sort((a, b) => new Date(b.deletedAt) - new Date(a.deletedAt))
      .map((x) => ({ id: String(x._id), units: x.units, unitCost: PE.r3(x.unitCost), total: r2(x.units * x.unitCost), purchasedOn: x.purchasedOn, countsInCost: countsInCost(x), addedToStock: !!x.addedToStock, note: x.note || '', deletedAt: x.deletedAt, deletedBy: x.deletedBy || '', stockRemoved: x.stockRemoved || 0, restoreUntil: new Date(new Date(x.deletedAt).getTime() + TRASH_DAYS * DAY) })),
    // Round 19: what is recorded but NOT counted (test only), all time; never in a total of this page
    notCounted: { purchases: r2(pp.testBase), units: pp.testUnits, ads: r2(testAds.reduce((s, a) => s + (a.amount || 0), 0)), adEntries: testAds.length, total: r2(pp.testBase + testAds.reduce((s, a) => s + (a.amount || 0), 0)), noRealPurchase: !(pp.units > 0) },
    batch: { ...b, baseAdjustments: baseAdj, adsOnly: r2(b.adSpendTotal - baseAdj), baseWithAdjustments: r2(b.baseCostTotal + baseAdj) },
    // Reports' numbers for this product in the range (Round 17): base cost = the WHOLE batch (unit cost x units
    // purchased) when it was bought in the range, else 0; + delivered add-on costs; + the range's ads
    summary: {
      unitsPurchased: b.unitsPurchased, unitsDelivered: row.units, deliveredOrders: row.deliveredOrders,
      baseCost: row.baseCost, batchCost: row.batchCost, addonCost: row.addonCost, batchInRange: !!row.hasPurchase,
      purchasedOn: purchaseDayOf(p), purchasedOnSet: isDayKey(p.batchPurchasedOn),
      // information only (never taken off the profit): what is still on the shelf, at the unit cost
      stockLeft: Number(p.stock) || 0, stockValue: r2((Number(p.stock) || 0) * (Number(p.costPrice) || 0)),
      adSpend: row.adSpend, fullCost, revenue: row.revenue, profit: row.profit, excludedCost: row.excludedCost || 0,
      costPerPiece: row.units ? r2(fullCost / row.units) : null, adPerOrder: row.deliveredOrders ? r2(row.adSpend / row.deliveredOrders) : null,
    },
    range: { ...rangeInfo(r, 'revenue by delivery date, stock by purchase date, ad spend by entry date'), all, firstDay: def.from },
    entries: entries.map(entryOut),
    deleted: trash.map((t) => ({ ...entryOut(t.entry), trashId: String(t._id), deletedAt: t.deletedAt, deletedBy: t.by || '', restoreUntil: new Date(new Date(t.deletedAt).getTime() + TRASH_DAYS * DAY) })),
    log: log.map((l) => ({ id: String(l._id), action: l.action, by: l.by || '', at: l.at, details: l.details || {} })),
  })
}))

// "Profit since the batch started": the batch profit day by day (delivered revenue so far - everything spent so far),
// aggregated in the database; the last point is the batch profit of the tracker.
router.get('/history', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const p = await productOf(pid)
  const oid = new mongoose.Types.ObjectId(pid)
  const batch = (await batchReport([pid])).rows[0]
  const addon = (f) => ({ $reduce: { input: { $ifNull: ['$items.addons', []] }, initialValue: 0, in: { $add: ['$$value', { $multiply: [{ $ifNull: [`$$this.${f}`, 0] }, { $ifNull: ['$$this.qty', 0] }] }] } } })
  const [sales, ads] = await Promise.all([
    // the same lines as batchOf: delivered, this product, paid lines; by delivery day (Qatar)
    Order.aggregate([
      { $match: { status: 'delivered', 'items.product': oid } },
      { $unwind: '$items' },
      { $match: { 'items.product': oid, 'items.price': { $gt: 0 } } },
      { $group: {
        _id: { $dateToString: { date: { $ifNull: ['$deliveredAt', '$updatedAt'] }, format: '%Y-%m-%d', timezone: 'Asia/Qatar' } },
        revenue: { $sum: { $add: [{ $multiply: ['$items.price', '$items.qty'] }, addon('price')] } },
        addonCost: { $sum: addon('cost') }, pieces: { $sum: '$items.qty' },
      } },
    ]),
    AdSpend.aggregate([
      { $match: { product: oid, ...REAL_ADS } },
      { $group: { _id: { $dateToString: { date: '$startDate', format: '%Y-%m-%d', timezone: 'Asia/Qatar' } }, amount: { $sum: '$amount' } } },
    ]),
  ])
  const today = qToday()
  const days = new Map()
  const at = (k) => { const key = k > today ? today : k; if (!days.has(key)) days.set(key, { revenue: 0, cost: 0, pieces: 0 }); return days.get(key) }
  for (const s of sales) { const d = at(s._id); d.revenue += s.revenue; d.cost += s.addonCost; d.pieces += s.pieces }
  for (const a of ads) at(a._id).cost += a.amount
  const keys = [...days.keys()].sort()
  // the batch starts on its purchase date, else on its first sale or ad entry
  const start = [isDayKey(p.batchPurchasedOn) && p.batchPurchasedOn <= today ? p.batchPurchasedOn : null, keys[0]].filter(Boolean).sort()[0] || today
  // one point per day up to 62 days, else per week (7-day blocks from the start), else per month: a few hundred at most
  const n = daysIn(start, today)
  const step = n <= 62 ? 1 : n <= 730 ? 7 : 30
  let revenue = 0, cost = batch.baseCostTotal, pieces = 0
  const before = keys.filter((k) => k < start)
  for (const k of before) { const d = days.get(k); revenue += d.revenue; cost += d.cost; pieces += d.pieces }
  const points = []
  let i = 0
  const inRange = keys.filter((k) => k >= start)
  for (let k = start, idx = 0; k <= today; k = addDays(k, step), idx++) {
    const end = addDays(k, step - 1) < today ? addDays(k, step - 1) : today
    while (i < inRange.length && inRange[i] <= end) { const d = days.get(inRange[i]); revenue += d.revenue; cost += d.cost; pieces += d.pieces; i++ }
    points.push({ day: k, end, profit: r2(revenue - cost), revenue: r2(revenue), cost: r2(cost), pieces })
    if (idx > 2000) break
  }
  res.set('Cache-Control', 'no-store')
  res.json({ start, step: step === 1 ? 'day' : step === 7 ? 'week' : 'month', points, profit: batch.fullProfit, matches: points.length ? points.at(-1).profit === batch.fullProfit : true })
}))

// ---------------------------------------------------------------- purchase (the product's batch)
router.patch('/purchase', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const body = only(req.body, ['unitCost', 'units', 'purchasedOn', 'note'])
  const set = {}
  if (body.unitCost !== undefined) set.costPrice = money(body.unitCost, 'Unit cost', { max: MAX_UNIT_COST })
  if (body.units !== undefined) {
    const u = Number(body.units)
    if (!(typeof body.units === 'number' || (typeof body.units === 'string' && /^\d+$/.test(body.units.trim()))) || !Number.isInteger(u)) throw bad('Units purchased: a whole number')
    if (u < 0) throw bad('Units purchased must not be negative')
    if (u > MAX_UNITS) throw bad(`Units purchased: at most ${MAX_UNITS.toLocaleString('en')}`)
    set.unitsPurchased = u
  }
  if (body.purchasedOn !== undefined) set.batchPurchasedOn = body.purchasedOn === '' ? '' : day(body.purchasedOn, 'Purchase date')
  const note = text(body.note, 300, 'Note')
  if (!Object.keys(set).length) throw bad('Nothing to change')
  if (!isId(pid)) throw bad('Invalid product')
  once(req, `purchase:${pid}:${JSON.stringify(set)}`)
  // one atomic write; the values before it come back from the same operation (for the log)
  const unset = set.batchPurchasedOn === '' ? { batchPurchasedOn: 1 } : null
  if (unset) delete set.batchPurchasedOn
  const old = await Product.findOneAndUpdate({ _id: pid }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(unset ? { $unset: unset } : {}) },
    { returnDocument: 'before', runValidators: true, projection: { costPrice: 1, unitsPurchased: 1, batchPurchasedOn: 1, name: 1 } }).lean()
  if (!old) throw httpError(404, 'Product not found')
  const before = { unitCost: old.costPrice ?? 0, units: old.unitsPurchased ?? null, purchasedOn: old.batchPurchasedOn || '' }
  const after = { ...before, ...(set.costPrice !== undefined ? { unitCost: set.costPrice } : {}), ...(set.unitsPurchased !== undefined ? { units: set.unitsPurchased } : {}), ...(body.purchasedOn !== undefined ? { purchasedOn: body.purchasedOn } : {}) }
  await audit(req, 'cost.purchase', old._id, old.name?.en, { old: before, new: after, note })
  changed()
  res.json({ ok: true, old: before, new: after })
}))

// ---------------------------------------------------------------- ad spend entries
// add: one day (from = to) or a range split evenly per day; the cents are shared so the parts add up EXACTLY
router.post('/ads', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const body = only(req.body, ['from', 'to', 'amount', 'platform', 'note', 'countsInCost'])
  const p = await productOf(pid)
  // Round 19: "Real ad spend" (default) or "Test only"
  const counts = body.countsInCost === undefined ? true : flag(body.countsInCost)
  const from = day(body.from, 'From')
  const to = body.to === undefined || body.to === '' ? from : day(body.to, 'To')
  if (from > to) throw bad('From must not be after To')
  const n = daysIn(from, to)
  if (n > 366) throw bad('At most 366 days at once')
  const amount = money(body.amount, 'Amount')
  if (amount <= 0) throw bad('Amount must be more than 0')
  const platform = text(body.platform, 40, 'Platform') || 'Facebook'
  const note = text(body.note, 200, 'Note')
  once(req, `ads:${pid}:${from}:${to}:${amount}`)
  const cents = Math.round(amount * 100)
  const each = Math.floor(cents / n)
  const extra = cents - each * n // the first `extra` days get one cent more
  const docs = Array.from({ length: n }, (_, i) => ({
    startDate: startOf(addDays(from, i)), days: 1, amount: (each + (i < extra ? 1 : 0)) / 100, platform, product: p._id,
    note: n > 1 ? `${note ? `${note} · ` : ''}split of ${amount.toFixed(2)} over ${n} days` : note || undefined,
    ...(counts ? {} : { countsInCost: false }),
  })).filter((d) => d.amount > 0)
  const made = await AdSpend.insertMany(docs, { ordered: true })
  await audit(req, 'adspend.create', p._id, p.name?.en, { new: { from, to, amount, days: n, entries: made.length, platform, countsInCost: counts }, note })
  changed()
  res.status(201).json({ ok: true, entries: made.map((d) => entryOut(d.toObject())) })
}))

router.put('/ads/:id', asyncHandler(async (req, res) => {
  const { pid, id } = req.params
  if (!isId(id)) throw bad('Invalid entry')
  const body = only(req.body, ['date', 'amount', 'platform', 'note', 'editNote', 'countsInCost', 'product', 'version'])
  const cur = await AdSpend.findOne({ _id: id, product: pid }).lean()
  if (!cur) throw httpError(404, 'Entry not found (it may have been deleted: reload)')
  if (cur.source === 'manual-total') throw bad('A manual total is changed with its own Edit (or undone)')
  // Round 21: the version the page showed (updatedAt); an entry saved meanwhile (another tab) is not overwritten
  if (body.version !== undefined && (typeof body.version !== 'string' || new Date(cur.updatedAt).toISOString() !== body.version)) throw conflict()
  const set = {}
  const unset = {}
  if (body.date !== undefined) set.startDate = startOf(day(PE.western(body.date), 'Date'))
  if (body.amount !== undefined) set.amount = money(PE.western(String(body.amount)), 'Amount')
  if (body.platform !== undefined) set.platform = text(body.platform, 40, 'Platform') || 'Facebook'
  if (body.note !== undefined) set.note = text(body.note, 200, 'Note')
  if (body.countsInCost !== undefined) { if (flag(body.countsInCost)) unset.countsInCost = 1; else set.countsInCost = false }
  if (body.product !== undefined && String(body.product) !== String(cur.product)) {
    if (!isId(body.product)) throw bad('Invalid product')
    const to = await Product.exists({ _id: body.product })
    if (!to) throw bad('That product does not exist')
    set.product = new mongoose.Types.ObjectId(body.product)
  }
  const editNote = text(body.editNote, 300, 'Note')
  if (!Object.keys(set).length && !Object.keys(unset).length) throw bad('Nothing to change')
  once(req, `edit:${id}:${JSON.stringify([set, unset])}`)
  // atomic: only the version that was read is changed (a change made meanwhile by someone else is not overwritten)
  const old = await AdSpend.findOneAndUpdate({ _id: id, product: pid, updatedAt: cur.updatedAt }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { returnDocument: 'before', runValidators: true }).lean()
  if (!old) throw conflict()
  const pick = (a) => ({ date: qDayOf(a.startDate), amount: r2(a.amount), platform: a.platform || '', note: a.note || '', countsInCost: countsInCost(a), product: a.product ? String(a.product) : null })
  const after = { ...pick(old), ...(set.startDate ? { date: qDayOf(set.startDate) } : {}), ...(set.amount !== undefined ? { amount: set.amount } : {}), ...(set.platform !== undefined ? { platform: set.platform } : {}), ...(set.note !== undefined ? { note: set.note } : {}),
    ...(body.countsInCost !== undefined ? { countsInCost: body.countsInCost } : {}), ...(set.product ? { product: String(set.product) } : {}) }
  await audit(req, 'adspend.edit', old.product, '', { ref: id, entry: id, source: SOURCE(old), old: pick(old), new: after, note: editNote })
  if (set.product) await audit(req, 'adspend.edit', set.product, '', { ref: id, entry: id, source: SOURCE(old), old: pick(old), new: after, note: editNote || 'Moved from another product' })
  changed()
  res.json({ ok: true, moved: !!set.product })
}))

// delete = moved to the trash collection (restorable for 30 days); the audit log keeps what it was
async function trashEntry(req, pid, id, note, action = 'adspend.delete') {
  if (!isId(id)) throw bad('Invalid entry')
  const doc = await AdSpend.findOneAndDelete({ _id: id, ...(pid ? { product: pid } : {}) }).lean()
  if (!doc) throw httpError(404, 'Entry not found')
  try {
    await AdSpendTrash.create({ entry: doc, product: doc.product, by: who(req), note })
  } catch (e) {
    await AdSpend.collection.insertOne(doc).catch(() => {}) // the trash copy failed: put the entry back as it was
    throw e
  }
  await audit(req, action, doc.product, '', { ref: id, entry: id, source: SOURCE(doc), old: entryOut(doc), note })
  changed()
  return doc
}
router.delete('/ads/:id', asyncHandler(async (req, res) => {
  const note = text(req.body?.note ?? req.query.note, 300, 'Note')
  once(req, `delete:${req.params.id}`)
  await trashEntry(req, req.params.pid, req.params.id, note)
  res.json({ ok: true })
}))
router.post('/ads/:id/restore', asyncHandler(async (req, res) => {
  await restoreEntry(req, req.params.pid, req.params.id)
  res.json({ ok: true })
}))
// pid null: any entry (Ads and costs page, general entries included)
async function restoreEntry(req, pid, id) {
  if (!isId(id)) throw bad('Invalid entry')
  const t = await AdSpendTrash.findOne({ ...(pid ? { product: new mongoose.Types.ObjectId(pid) } : {}), 'entry._id': new mongoose.Types.ObjectId(id), restoredAt: null }).sort({ deletedAt: -1 })
  if (!t) throw httpError(404, 'Deleted entry not found (it may already be restored)')
  once(req, `restore:${t._id}`) // per deleted copy: a second click on the same one is refused
  if (Date.now() - new Date(t.deletedAt).getTime() > TRASH_DAYS * DAY) throw bad(`Deleted more than ${TRASH_DAYS} days ago: it can no longer be restored`)
  const doc = t.entry
  if (doc.source === 'manual-total') {
    const clash = await AdSpend.findOne({ product: doc.product, source: 'manual-total', costType: doc.costType, periodFrom: doc.periodFrom, periodTo: doc.periodTo }).lean()
    if (clash) throw httpError(409, 'A newer manual total exists for this period: undo it first')
  }
  // claim the deleted copy first (atomic): a second restore (double click, two tabs) finds nothing to restore
  const claim = await AdSpendTrash.updateOne({ _id: t._id, restoredAt: null }, { $set: { restoredAt: new Date() } })
  if (!claim.modifiedCount) throw httpError(409, 'Already restored')
  try {
    await AdSpend.collection.insertOne(doc) // the same document, same _id
  } catch (e) {
    await AdSpendTrash.updateOne({ _id: t._id }, { $unset: { restoredAt: 1 } }).catch(() => {})
    throw e.code === 11000 ? httpError(409, 'Already restored') : e
  }
  await audit(req, 'adspend.restore', doc.product, '', { ref: id, entry: id, source: SOURCE(doc), new: entryOut(doc) })
  changed()
  return doc
}

// ---------------------------------------------------------------- set total manually
// preview: what is calculated for the type and period, and the adjustment the total would make
router.get('/manual-total', asyncHandler(async (req, res) => {
  const { pid } = req.params
  await productOf(pid)
  const type = req.query.type === 'base' ? 'base' : req.query.type === 'ads' || req.query.type === undefined ? 'ads' : null
  if (!type) throw bad('type must be ads or base')
  const per = await periodOf(pid, req.query.from, req.query.to)
  const batch = (await batchReport([pid])).rows[0]
  const calculated = await calculatedTotal(pid, type, per.from, per.to, batch)
  const existing = await AdSpend.findOne({ product: pid, source: 'manual-total', costType: type, periodFrom: per.from, periodTo: per.to }).lean()
  res.set('Cache-Control', 'no-store')
  res.json({ type, ...per, calculated, existing: existing ? entryOut(existing) : null })
}))
router.post('/manual-total', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const body = only(req.body, ['type', 'from', 'to', 'total', 'reason'])
  const p = await productOf(pid)
  if (!['ads', 'base'].includes(body.type)) throw bad('Type: ads or base')
  const per = await periodOf(pid, body.from, body.to)
  const total = money(body.total, 'The real total') // >= 0: the period's cost can never become negative
  const reason = text(body.reason, 300, 'Reason')
  if (reason.length < 3) throw bad('Write the reason (at least 3 characters)')
  once(req, `manual:${pid}:${body.type}:${per.from}:${per.to}:${total}`)
  const batch = (await batchReport([pid])).rows[0]
  const calculated = await calculatedTotal(pid, body.type, per.from, per.to, batch)
  const adjustment = r2(total - calculated)
  const key = { product: p._id, source: 'manual-total', costType: body.type, periodFrom: per.from, periodTo: per.to }
  // ONE entry per product + type + period: an atomic upsert replaces the previous one (its values come back for the log)
  const old = await AdSpend.findOneAndUpdate(key, {
    $set: { source: 'manual-total', amount: adjustment, startDate: startOf(per.to), days: 1, platform: 'Manual total', reason, by: who(req), calculated, total, note: `Manual total (${body.type === 'base' ? 'base cost' : 'ad spend'}): ${reason}` },
  }, { upsert: true, returnDocument: 'before', runValidators: true, setDefaultsOnInsert: true }).lean()
  await audit(req, 'adspend.manualTotal', p._id, p.name?.en, {
    type: body.type, from: per.from, to: per.to, calculated, total, adjustment, reason,
    old: old ? { total: old.total, adjustment: old.amount, reason: old.reason, by: old.by } : null, replaced: !!old,
  })
  changed()
  res.json({ ok: true, ...per, type: body.type, calculated, total, adjustment, replaced: !!old })
}))
// undo = the adjustment goes to the trash (restorable); the original entries were never changed
router.delete('/manual-total/:id', asyncHandler(async (req, res) => {
  const { pid, id } = req.params
  if (!isId(id)) throw bad('Invalid entry')
  const cur = await AdSpend.findOne({ _id: id, product: pid, source: 'manual-total' }).lean()
  if (!cur) throw httpError(404, 'Manual total not found')
  once(req, `undo:${id}`)
  await trashEntry(req, pid, id, 'Undo manual total')
  res.json({ ok: true })
}))
// Round 21: edit a manual total: the real total (the adjustment follows: total - calculated, for its own period) and
// the reason. version: the one the page showed.
router.put('/manual-total/:id', asyncHandler(async (req, res) => {
  const { pid, id } = req.params
  if (!isId(id)) throw bad('Invalid entry')
  const body = only(req.body, ['total', 'reason', 'version'])
  const cur = await AdSpend.findOne({ _id: id, product: pid, source: 'manual-total' }).lean()
  if (!cur) throw httpError(404, 'Manual total not found (it may have been undone: reload)')
  if (body.version !== undefined && (typeof body.version !== 'string' || new Date(cur.updatedAt).toISOString() !== body.version)) throw conflict()
  const total = body.total !== undefined ? money(PE.western(String(body.total)), 'The real total') : cur.total
  const reason = body.reason !== undefined ? text(body.reason, 300, 'Reason') : cur.reason || ''
  if (reason.length < 3) throw bad('Write the reason (at least 3 characters)')
  once(req, `manualEdit:${id}:${total}:${reason}`)
  const batch = (await batchReport([pid])).rows[0]
  const calculated = await calculatedTotal(pid, cur.costType || 'ads', cur.periodFrom, cur.periodTo, batch)
  const adjustment = r2(total - calculated)
  const old = await AdSpend.findOneAndUpdate({ _id: id, updatedAt: cur.updatedAt }, {
    $set: { amount: adjustment, total, calculated, reason, by: who(req), note: `Manual total (${cur.costType === 'base' ? 'base cost' : 'ad spend'}): ${reason}` },
  }, { returnDocument: 'before', runValidators: true }).lean()
  if (!old) throw conflict()
  await audit(req, 'adspend.manualTotal', cur.product, '', { ref: id, type: cur.costType || 'ads', from: cur.periodFrom, to: cur.periodTo, calculated, total, adjustment, reason,
    old: { total: old.total, adjustment: old.amount, reason: old.reason, by: old.by }, replaced: true, edited: true })
  changed()
  res.json({ ok: true, calculated, total, adjustment })
}))


// ---------------------------------------------------------------- Round 19: real purchase or test only
// "Real purchase (money spent)" / "Test only (no money spent)", for every purchase and every ad spend entry. A test-only
// one is listed (grey "Test only") but never summed as cost, and its units never count as units purchased
// (utils/realCost.js). Old records have no field and stay real. Switching back to real REMOVES the field again, so the
// record is exactly as it was. Every change is logged (who, when, old and new value) and can be undone.
const flag = (v, name = 'countsInCost') => {
  if (typeof v !== 'boolean') throw bad(`${name} must be true or false`)
  return v
}
const setFlag = (v) => (v ? { $unset: { countsInCost: 1 } } : { $set: { countsInCost: false } })
const setMainFlag = (v) => (v ? { $unset: { purchaseCountsInCost: 1 } } : { $set: { purchaseCountsInCost: false } })

// ---------------------------------------------------------------- Round 21: purchases (add, edit, remove, restore)
// ONE set of routes for every purchase of the batch: id 'main' = the product's own purchase (unit cost x units purchased,
// stored on the product as before), any other id = a purchase added on this page (product.purchases). The stock rules
// and the checks are in ./purchaseEdit.js (unit tested). Every change is logged with the old and new values.
const stockLine = (s) => (s ? { old: s.old, new: s.new, applied: s.applied, ...(s.clamped ? { clamped: true } : {}) } : null)
const conflict = () => Object.assign(httpError(409, 'This entry was changed, reload. (It was saved meanwhile, for example in another tab.)', 'تم تغيير هذا الإدخال، أعد التحميل. (حُفظ في الأثناء، مثلاً في تبويب آخر.)'), { payload: { code: 'conflict' } })
const batchOut = (x) => ({ id: String(x._id), units: x.units, unitCost: x.unitCost, total: r2(x.units * x.unitCost), purchasedOn: x.purchasedOn, countsInCost: countsInCost(x), addedToStock: !!x.addedToStock, note: x.note || '' })
const mainOut = (p) => ({ id: 'main', units: p.unitsPurchased ?? null, unitCost: p.costPrice ?? 0, purchasedOn: p.batchPurchasedOn || '', countsInCost: p.purchaseCountsInCost !== false, note: p.purchaseNote || '' })

// add a purchase to the batch (units x unit cost on a day), real or test only; addToStock: its units go into the stock
router.post('/purchases', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const body = only(req.body, ['units', 'unitCost', 'total', 'purchasedOn', 'countsInCost', 'addToStock', 'note', 'confirmZero'])
  const p = await productOf(pid)
  const u = PE.parseUnits(body.units)
  const cost = PE.costOf({ units: u, unitCost: body.unitCost, total: body.total, confirmZero: body.confirmZero })
  if (!cost) throw bad('Enter the unit cost or the total')
  const purchasedOn = PE.parseDay(body.purchasedOn, qToday())
  const counts = body.countsInCost === undefined ? true : flag(body.countsInCost)
  const addToStock = body.addToStock === undefined ? true : flag(body.addToStock, 'addToStock')
  const note = PE.parseNote(body.note)
  once(req, `purchaseAdd:${pid}:${u}:${cost.unitCost}:${purchasedOn}:${counts}`)
  const entry = { units: u, unitCost: cost.unitCost, purchasedOn, countsInCost: counts, addedToStock: addToStock, by: who(req), at: new Date(), ...(note ? { note } : {}) }
  const doc = await Product.findOneAndUpdate({ _id: p._id }, { $push: { purchases: entry }, ...(addToStock ? { $inc: { stock: u } } : {}) },
    { returnDocument: 'after', runValidators: true, projection: { purchases: 1, stock: 1 } }).lean()
  if (!doc) throw httpError(404, 'Product not found')
  const made = doc.purchases.at(-1)
  await audit(req, 'cost.purchaseAdd', p._id, p.name?.en, { ref: String(made._id), new: { id: String(made._id), units: u, unitCost: cost.unitCost, total: cost.total, purchasedOn, countsInCost: counts, addedToStock: addToStock, note }, stockBefore: p.stock || 0, stock: addToStock ? { old: doc.stock - u, new: doc.stock, applied: u } : null })
  changed()
  res.status(201).json({ ok: true, id: String(made._id), stock: doc.stock })
}))

// edit any purchase: date, units, unit cost OR total, label, real / test, added to stock (batches). version: the one the
// page showed (a purchase changed meanwhile is refused). clampStock: confirmed "set the stock to 0" (see purchaseEdit.js)
router.put('/purchases/:id', asyncHandler(async (req, res) => {
  const { pid, id } = req.params
  const body = only(req.body, ['version', 'purchasedOn', 'units', 'unitCost', 'total', 'note', 'countsInCost', 'addToStock', 'confirmZero', 'clampStock', 'editNote', 'dryRun'])
  if (typeof body.version !== 'string' || !body.version) throw bad('version is required (reload the page)')
  const clampStock = body.clampStock === undefined ? false : flag(body.clampStock, 'clampStock')
  const editNote = PE.parseNote(body.editNote, 'Why this change')
  const p = await productOf(pid)
  const today = qToday()

  if (id === 'main') {
    if (body.addToStock !== undefined) throw bad('The main purchase does not change the stock (the stock is set in the product form)')
    if (PE.versionOf(PE.mainValues(p)) !== body.version) throw conflict()
    const cur = mainOut(p)
    const set = {}
    const unset = {}
    // units: a whole number; '' or null = "not entered" (stock + sold is used, as before)
    let units = cur.units
    if (body.units !== undefined) {
      if (body.units === '' || body.units === null) { units = null; unset.unitsPurchased = 1 } else { units = PE.parseUnits(body.units, 'Units purchased'); set.unitsPurchased = units }
    }
    const base = units || purchaseParts(p).parts[0].units || 0
    if (body.total !== undefined && !(base > 0)) throw bad('Enter the units first: the unit cost is the total divided by the units')
    const cost = PE.costOf({ units: base || 1, unitCost: body.unitCost, total: body.total, confirmZero: body.confirmZero })
    if (cost) set.costPrice = cost.unitCost
    if (body.purchasedOn !== undefined) {
      if (body.purchasedOn === '' || body.purchasedOn === null) unset.batchPurchasedOn = 1
      else set.batchPurchasedOn = PE.parseDay(body.purchasedOn, today)
    }
    if (body.note !== undefined) { const n = PE.parseNote(body.note, 'Label'); if (n) set.purchaseNote = n; else unset.purchaseNote = 1 }
    if (body.countsInCost !== undefined) { if (flag(body.countsInCost)) unset.purchaseCountsInCost = 1; else set.purchaseCountsInCost = false }
    for (const k of Object.keys(set)) if (k in unset) delete unset[k]
    const next = { ...cur, ...(body.units !== undefined ? { units } : {}), ...(cost ? { unitCost: cost.unitCost } : {}), ...(set.batchPurchasedOn ? { purchasedOn: set.batchPurchasedOn } : unset.batchPurchasedOn ? { purchasedOn: '' } : {}),
      ...(body.note !== undefined ? { note: set.purchaseNote || '' } : {}), ...(body.countsInCost !== undefined ? { countsInCost: body.countsInCost } : {}) }
    if (body.dryRun === true) return res.json({ ok: true, dryRun: true, old: cur, new: next, stock: null })
    if (!Object.keys(set).length && !Object.keys(unset).length) throw bad('Nothing to change')
    once(req, `purchaseEdit:${pid}:main:${JSON.stringify([set, unset])}`)
    // atomic: only the values the page showed are changed (the product form or another tab may have saved meanwhile)
    const r = await Product.updateOne({ _id: p._id, costPrice: PE.same(p.costPrice), unitsPurchased: PE.same(p.unitsPurchased), batchPurchasedOn: PE.same(p.batchPurchasedOn), purchaseCountsInCost: PE.same(p.purchaseCountsInCost), purchaseNote: PE.same(p.purchaseNote) },
      { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { runValidators: true })
    if (!r.matchedCount) throw conflict()
    await audit(req, 'cost.purchaseEdit', p._id, p.name?.en, { ref: 'main', old: cur, new: next, edited: cost?.edited || null, stock: null, note: editNote })
    changed()
    return res.json({ ok: true, old: cur, new: next, stock: null })
  }

  if (!isId(id)) throw bad('Invalid purchase')
  const x = (p.purchases || []).find((y) => String(y._id) === id)
  if (!x) throw httpError(404, 'Purchase not found (it may have been removed: reload)')
  if (PE.versionOf(PE.batchValues(x)) !== body.version) throw conflict()
  const cur = batchOut(x)
  const units = body.units !== undefined ? PE.parseUnits(body.units) : x.units
  // a new number of units keeps the unit cost (the total follows) unless the unit cost or the total is sent too
  const cost = PE.costOf({ units, unitCost: body.unitCost, total: body.total, confirmZero: body.confirmZero })
  const next = {
    ...cur, units, unitCost: cost ? cost.unitCost : x.unitCost,
    purchasedOn: body.purchasedOn !== undefined ? PE.parseDay(body.purchasedOn, today) : x.purchasedOn,
    note: body.note !== undefined ? PE.parseNote(body.note, 'Label') : cur.note,
    countsInCost: body.countsInCost !== undefined ? flag(body.countsInCost) : cur.countsInCost,
    addedToStock: body.addToStock !== undefined ? flag(body.addToStock, 'addToStock') : cur.addedToStock,
  }
  next.total = r2(next.units * next.unitCost)
  const delta = PE.editDelta(cur, next)
  const st = PE.applyStock(p.stock, delta, clampStock) // refused (409 stock_negative) when it would go below 0
  const stock = delta ? { old: Math.max(0, Number(p.stock) || 0), new: st.stock, applied: st.applied, clamped: st.clamped } : null
  if (body.dryRun === true) return res.json({ ok: true, dryRun: true, old: cur, new: next, stock })
  const same = ['units', 'unitCost', 'purchasedOn', 'note', 'countsInCost', 'addedToStock'].every((k) => cur[k] === next[k])
  if (same) throw bad('Nothing to change')
  once(req, `purchaseEdit:${pid}:${id}:${JSON.stringify(next)}`)
  const set = { 'purchases.$.units': next.units, 'purchases.$.unitCost': next.unitCost, 'purchases.$.purchasedOn': next.purchasedOn, 'purchases.$.countsInCost': next.countsInCost, 'purchases.$.addedToStock': next.addedToStock, 'purchases.$.editedAt': new Date(), 'purchases.$.editedBy': who(req) }
  const upd = { $set: set }
  if (next.note) set['purchases.$.note'] = next.note; else upd.$unset = { 'purchases.$.note': 1 }
  if (st.applied) upd.$inc = { stock: st.applied }
  // atomic: the purchase as the page showed it, and (when the stock goes down) enough stock for it right now
  const filter = { _id: p._id, purchases: { $elemMatch: { _id: x._id, units: x.units, unitCost: x.unitCost, purchasedOn: x.purchasedOn, countsInCost: PE.same(x.countsInCost), addedToStock: PE.same(x.addedToStock), note: PE.same(x.note) } } }
  if (st.applied < 0) filter.stock = { $gte: -st.applied }
  const r = await Product.updateOne(filter, upd, { runValidators: true })
  if (!r.matchedCount) {
    const now = await productOf(pid)
    const y = (now.purchases || []).find((z) => String(z._id) === id)
    if (!y || PE.versionOf(PE.batchValues(y)) !== body.version) throw conflict()
    PE.applyStock(now.stock, delta, false) // the stock changed meanwhile (an order): say so
    throw conflict()
  }
  await audit(req, 'cost.purchaseEdit', p._id, p.name?.en, { ref: id, old: cur, new: next, edited: cost?.edited || null, stock: stockLine(stock), note: editNote })
  changed()
  res.json({ ok: true, old: cur, new: next, stock })
}))

// remove an added purchase = moved to product.deletedPurchases (same _id): in no total any more, restorable for 30 days
// (Undo). Its units come off the stock when they were added to it (never below 0 without clampStock).
router.delete('/purchases/:id', asyncHandler(async (req, res) => {
  const { pid, id } = req.params
  if (id === 'main') throw bad('The main purchase cannot be removed: edit it (or mark it as test only)')
  if (!isId(id)) throw bad('Invalid purchase')
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
  for (const k of Object.keys(b)) if (!['version', 'clampStock', 'note', 'removeFromStock', 'dryRun'].includes(k)) throw bad(`Unknown field: ${k}`)
  const clampStock = b.clampStock === undefined ? false : flag(b.clampStock, 'clampStock')
  const note = PE.parseNote(b.note)
  const p = await productOf(pid)
  const x = (p.purchases || []).find((y) => String(y._id) === id)
  if (!x) throw httpError(404, 'Purchase not found (it may have been removed: reload)')
  if (b.version !== undefined && PE.versionOf(PE.batchValues(x)) !== b.version) throw conflict()
  const delta = -PE.inStock(x)
  const st = PE.applyStock(p.stock, delta, clampStock)
  const stock = delta ? { old: Math.max(0, Number(p.stock) || 0), new: st.stock, applied: st.applied, clamped: st.clamped } : null
  if (b.dryRun === true) return res.json({ ok: true, dryRun: true, old: batchOut(x), stock })
  once(req, `purchaseDelete:${id}`)
  const gone = { ...x, deletedAt: new Date(), deletedBy: who(req), stockRemoved: -st.applied, ...(note ? { deleteNote: note } : {}) }
  const filter = { _id: p._id, 'purchases._id': x._id }
  if (st.applied < 0) filter.stock = { $gte: -st.applied }
  const r = await Product.updateOne(filter, { $pull: { purchases: { _id: x._id } }, $push: { deletedPurchases: gone }, ...(st.applied ? { $inc: { stock: st.applied } } : {}) })
  if (!r.modifiedCount) throw conflict()
  await audit(req, 'cost.purchaseDelete', p._id, p.name?.en, { ref: id, old: batchOut(x), stock: stockLine(stock), note })
  changed()
  res.json({ ok: true, stock })
}))

// put a removed purchase back (Undo, or Deleted entries): the same purchase, same _id, and the stock it took off comes
// back exactly once (the move is atomic: a second restore finds nothing to restore)
router.post('/purchases/:id/restore', asyncHandler(async (req, res) => {
  const { pid, id } = req.params
  if (!isId(id)) throw bad('Invalid purchase')
  const p = await productOf(pid)
  const g = (p.deletedPurchases || []).find((y) => y && String(y._id) === id)
  if (!g) throw httpError(404, 'Removed purchase not found (it may already be restored)')
  if (Date.now() - new Date(g.deletedAt).getTime() > TRASH_DAYS * DAY) throw bad(`Removed more than ${TRASH_DAYS} days ago: it can no longer be restored`)
  const back = Number(g.stockRemoved) || 0
  const { deletedAt: _a, deletedBy: _b, stockRemoved: _c, deleteNote: _d, ...entry } = g
  entry._id = new mongoose.Types.ObjectId(id)
  const r = await Product.updateOne({ _id: p._id, 'deletedPurchases._id': entry._id, 'purchases._id': { $ne: entry._id } },
    { $pull: { deletedPurchases: { _id: entry._id } }, $push: { purchases: entry }, ...(back ? { $inc: { stock: back } } : {}) })
  if (!r.modifiedCount) throw httpError(409, 'Already restored')
  const stock = back ? { old: Number(p.stock) || 0, new: (Number(p.stock) || 0) + back, applied: back } : null
  await audit(req, 'cost.purchaseRestore', p._id, p.name?.en, { ref: id, new: batchOut(entry), stock })
  changed()
  res.json({ ok: true, stock })
}))

// one record: { target: 'main' | 'purchase' | 'ad', id (purchase / ad entry), countsInCost }
async function flipOne(req, p, target, id, v) {
  if (target === 'main') {
    const old = p.purchaseCountsInCost !== false
    if (old === v) return null
    await Product.updateOne({ _id: p._id }, setMainFlag(v))
    return { target, id: 'main', old, new: v }
  }
  if (!isId(id)) throw bad('Invalid entry')
  if (target === 'purchase') {
    const x = (p.purchases || []).find((y) => String(y._id) === id)
    if (!x) throw httpError(404, 'Purchase not found')
    const old = countsInCost(x)
    if (old === v) return null
    await Product.updateOne({ _id: p._id, 'purchases._id': x._id }, { $set: { 'purchases.$.countsInCost': v } })
    return { target, id, old, new: v }
  }
  if (target === 'ad') {
    const a = await AdSpend.findOne({ _id: id, product: p._id }).lean()
    if (!a) throw httpError(404, 'Entry not found')
    const old = countsInCost(a)
    if (old === v) return null
    await AdSpend.updateOne({ _id: a._id }, setFlag(v))
    return { target, id, old, new: v, date: qDayOf(a.startDate), amount: r2(a.amount || 0), source: SOURCE(a) }
  }
  throw bad('target: main, purchase or ad')
}
router.patch('/counts', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const body = only(req.body, ['target', 'id', 'countsInCost', 'note'])
  const v = flag(body.countsInCost)
  const note = text(body.note, 300, 'Note')
  const p = await productOf(pid)
  once(req, `counts:${pid}:${body.target}:${body.id}:${v}`)
  const c = await flipOne(req, p, body.target, body.id === undefined ? undefined : String(body.id), v)
  if (c) {
    await audit(req, 'cost.countsInCost', p._id, p.name?.en, { changes: [c], old: { countsInCost: c.old }, new: { countsInCost: c.new }, note })
    changed()
  }
  res.json({ ok: true, changed: c ? 1 : 0 })
}))

// "Mark all as test" / "Mark all as real": every purchase and ad spend entry of the product. The log keeps each old value:
// POST /counts/undo/<log id> puts them back exactly as they were.
router.post('/counts-all', asyncHandler(async (req, res) => {
  const { pid } = req.params
  const body = only(req.body, ['countsInCost', 'note'])
  const v = flag(body.countsInCost)
  const note = text(body.note, 300, 'Note')
  const p = await productOf(pid)
  once(req, `countsAll:${pid}:${v}`)
  const changes = []
  const main = await flipOne(req, p, 'main', null, v)
  if (main) changes.push(main)
  for (const x of p.purchases || []) {
    const c = await flipOne(req, p, 'purchase', String(x._id), v)
    if (c) changes.push(c)
  }
  const ads = await AdSpend.find({ product: p._id, ...(v ? { countsInCost: false } : REAL_ADS) }).select('_id startDate amount source').lean()
  if (ads.length) {
    await AdSpend.updateMany({ _id: { $in: ads.map((a) => a._id) } }, setFlag(v))
    for (const a of ads) changes.push({ target: 'ad', id: String(a._id), old: !v, new: v, date: qDayOf(a.startDate), amount: r2(a.amount || 0), source: SOURCE(a) })
  }
  let log = null
  if (changes.length) {
    log = await AuditLog.create({ action: 'cost.countsInCost', by: who(req), product: p._id, name: String(p.name?.en || '').slice(0, 300), details: { all: true, changes, old: { countsInCost: !v }, new: { countsInCost: v }, note } })
    changed()
  }
  res.json({ ok: true, changed: changes.length, logId: log ? String(log._id) : null })
}))

// undo one logged switch change (one row or "Mark all"): each record goes back to its old value (logged again)
router.post('/counts/undo/:logId', asyncHandler(async (req, res) => {
  const { pid, logId } = req.params
  if (!isId(logId)) throw bad('Invalid log entry')
  const p = await productOf(pid)
  const l = await AuditLog.findOne({ _id: logId, product: p._id, action: 'cost.countsInCost' }).lean()
  if (!l) throw httpError(404, 'Log entry not found')
  if (l.details?.undone) throw httpError(409, 'This change was already undone')
  once(req, `countsUndo:${logId}`)
  const fresh = await productOf(pid)
  const back = []
  const all = (l.details?.changes || []).filter((c) => c && typeof c.old === 'boolean')
  // ad entries in one read and at most two writes (a "Mark all" can hold many); a deleted entry has nothing to put back
  const adIds = all.filter((c) => c.target === 'ad' && isId(c.id)).map((c) => c.id)
  if (adIds.length) {
    const want = new Map(all.filter((c) => c.target === 'ad').map((c) => [c.id, c.old]))
    const live = await AdSpend.find({ _id: { $in: adIds }, product: p._id }).select('_id startDate amount source countsInCost').lean()
    const moving = live.filter((a) => countsInCost(a) !== want.get(String(a._id)))
    for (const v of [true, false]) {
      const ids = moving.filter((a) => want.get(String(a._id)) === v).map((a) => a._id)
      if (ids.length) await AdSpend.updateMany({ _id: { $in: ids } }, setFlag(v))
    }
    for (const a of moving) { const v = want.get(String(a._id)); back.push({ target: 'ad', id: String(a._id), old: !v, new: v, date: qDayOf(a.startDate), amount: r2(a.amount || 0), source: SOURCE(a) }) }
  }
  for (const c of all.filter((x) => x.target !== 'ad')) {
    try {
      const r = await flipOne(req, fresh, c.target, c.id === 'main' ? null : c.id, c.old)
      if (r) back.push(r)
    } catch (e) {
      if (e?.status !== 404 && e?.statusCode !== 404) throw e // a removed purchase / deleted entry: nothing to put back
    }
  }
  await AuditLog.updateOne({ _id: l._id }, { $set: { 'details.undone': true } })
  if (back.length) {
    await audit(req, 'cost.countsInCost', p._id, p.name?.en, { undo: logId, changes: back, note: 'Undo' })
    changed()
  }
  res.json({ ok: true, changed: back.length })
}))

export { trashEntry, restoreEntry }
export default router
