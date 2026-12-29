// PRODUCT SCORECARD rows (Round 18). Every product in one list with its verdict (utils/scorecard.js verdictOf).
// No formula of its own: every number is read from the shared functions, so the scorecard always agrees with the
// Product costs page, Reports, Insights and Ads & costs, and follows them automatically when they change:
//   whole current batch (all time)  utils/batch.js batchReport -> batchOf / trackerOf (the Batch tracker)
//                                   profit per piece purchased, cost recovered %, average selling price, batch profit
//   the chosen range                utils/reportData.js profitReport (the Reports rows): delivered orders, failed /
//                                   returned orders, delivered pieces, delivered revenue, ad spend
//   days of stock left              the same profitReport for the last 14 Qatar days: delivered pieces per day
//   conversion                      utils/conversion.js rateOf (the site definition): delivered orders CREATED in the
//                                   range / unique visitors of the product's page in the range (Visit.products)
// A handful of queries for the whole catalogue (no query per product), cached 45 s and emptied by every order,
// product, ad spend or settings change (routes.js NUMBERS_FROM -> clearChartsCache).
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import Settings from '../settings/settings.model.js'
import Visit from '../stats/stats.model.js'
import { batchReport, currentPiecePrice } from '../../utils/batch.js'
import { profitReport } from '../../utils/reportData.js'
import { rateOf } from '../../utils/conversion.js'
import { isBundleOnly } from '../../utils/pricing.js'
import { addDays, qToday, startOf } from '../../utils/dateRange.js'
import { VERDICTS, rulesOf, verdictOf } from '../../utils/scorecard.js'
import { cached } from '../analytics/charts.js'

export const RECENT_DAYS = 14 // "days of stock left" = stock / delivered pieces per day over the last 14 days
const m2 = (n) => Math.round((Number(n) || 0) * 100) / 100 + 0 // + 0: never -0
const p1 = (n) => Math.round((Number(n) || 0) * 10) / 10 + 0
export const typeOf = (p) => (p?.isTest ? 'test' : p?.adsOnly ? 'ads' : isBundleOnly(p) ? 'bundle' : 'normal')

async function compute(from, to, all) {
  const today = qToday()
  const start = startOf(from)
  const end = startOf(addDays(to, 1))
  const [batch, range, recent, products, settings, convRows, visitRows] = await Promise.all([
    batchReport(), // every product, whole batch (the Batch tracker)
    profitReport({ from, to, all }), // the Reports numbers of the range
    profitReport({ from: addDays(today, -(RECENT_DAYS - 1)), to: today }), // delivered pieces of the last 14 days
    Product.find({ lifecycle: { $ne: 'deleting' } })
      .select('+isTest name slug images price stock lifecycle isActive adsOnly bundleOnly packs presetBundle').lean(),
    Settings.findOne({ key: 'main' }).select('scorecardRules').lean(),
    // conversion, the site definition: delivered orders CREATED in the range (any source), one per order and product
    Order.aggregate([
      { $match: { status: 'delivered', createdAt: { $gte: start, $lt: end } } },
      { $unwind: '$items' },
      { $group: { _id: { o: '$_id', p: '$items.product' } } },
      { $group: { _id: '$_id.p', orders: { $sum: 1 } } },
    ]),
    // unique visitors of each product page in the range (one Visit per visitor per day; a visitor counts once)
    Visit.aggregate([
      { $match: { day: { $gte: from, $lte: to }, 'products.0': { $exists: true } } },
      { $unwind: '$products' },
      { $group: { _id: { s: '$products', v: '$visitorId' } } },
      { $group: { _id: '$_id.s', visitors: { $sum: 1 } } },
    ]),
  ])
  const rules = rulesOf(settings?.scorecardRules)
  const rangeOf = new Map(range.products.map((r) => [r.id, r]))
  const recentOf = new Map(recent.products.map((r) => [r.id, r.units]))
  const batchOf = new Map(batch.rows.map((r) => [r.id, r]))
  const convOf = new Map(convRows.map((r) => [String(r._id), r.orders]))
  const visitsOf = new Map(visitRows.map((r) => [String(r._id), r.visitors]))
  const rows = []
  for (const p of products) {
    const id = String(p._id)
    const b = batchOf.get(id)
    if (!b) continue
    const t = b.tracker || {}
    const rr = rangeOf.get(id) || {}
    const units = Number(b.unitsPurchased) || 0
    // no purchase record: no units purchased, or no unit cost (base cost 0): nothing can be judged
    const noPurchase = !(units > 0) || !(b.baseCostTotal > 0)
    const deliveredOrders = rr.deliveredOrders || 0
    const returnedOrders = rr.failedOrders || 0 // status 'returned' = "Failed / returned" (failed delivery)
    const closedOrders = deliveredOrders + returnedOrders
    const adSpend = m2(rr.adSpend)
    const stock = Math.max(0, Number(p.stock) || 0) // missing / negative: 0
    const perDay = (recentOf.get(id) || 0) / RECENT_DAYS
    const convOrders = convOf.get(id) || 0
    const visitors = visitsOf.get(p.slug) || 0
    const m = {
      noPurchase,
      onlyTest: !!b.onlyTest, // Round 19: only test-only purchases recorded
      price: m2(currentPiecePrice(p)),
      avgPrice: Number(t.avgPrice) || 0,
      unitCost: units > 0 ? (Number(b.baseCostTotal) || 0) / units : 0,
      profitPerPiece: noPurchase ? null : t.profitPerPiece ?? null,
      recoveredPct: noPurchase ? null : t.recoveredPct ?? null,
      deliveredOrders, returnedOrders, closedOrders,
      returnRate: closedOrders > 0 ? p1((returnedOrders / closedOrders) * 100) : null,
      adSpend,
      adPerOrder: deliveredOrders > 0 ? m2(adSpend / deliveredOrders) : null,
      stock,
      daysLeft: perDay > 0 ? p1(stock / perDay) : null,
    }
    const v = verdictOf(m, rules)
    rows.push({
      id, name: p.name?.en || '', nameAr: p.name?.ar || '', slug: p.slug, image: p.images?.[0]?.url || '',
      type: typeOf(p), archived: !!p.lifecycle, lifecycle: p.lifecycle || null, active: p.isActive !== false,
      verdict: v.verdict, reasonKey: v.key, reason: v.reason,
      profitPerPiece: m.profitPerPiece, recoveredPct: m.recoveredPct,
      returnRate: m.returnRate, returnedOrders, closedOrders,
      conversion: rateOf(convOrders, visitors), convOrders, visitors,
      adPerOrder: m.adPerOrder, adSpend,
      stock, daysLeft: m.daysLeft, perDay: m2(perDay),
      deliveredOrders, pieces: rr.units || 0, revenue: m2(rr.revenue),
      price: m.price, avgPrice: m2(m.avgPrice), unitCost: m2(m.unitCost),
      batchProfit: noPurchase ? null : m2(b.fullProfit), baseCost: m2(b.baseCostTotal), adSpendTotal: m2(b.adSpendTotal),
      unitsPurchased: units, unitsIsDefault: !!b.unitsPurchasedIsDefault, estimated: !!b.estimated,
    })
  }
  return { rows, rules }
}

// all rows of a range (cached; the same for the page, the badge and the widget)
export const scorecardAll = ({ from, to, all = false }) => cached(`scorecard:${from}:${to}:${all ? 1 : 0}:${qToday()}`, () => compute(from, to, !!all))

// ---------------------------------------------------------------- filter, sort, page
export const TYPES = ['test', 'ads', 'bundle', 'normal']
// sort key -> row field (product = name, verdict = priority then profit per piece)
export const SORTS = {
  product: 'name', verdict: null, ppp: 'profitPerPiece', recovered: 'recoveredPct', returns: 'returnRate', conversion: 'conversion',
  adPerOrder: 'adPerOrder', stock: 'stock', orders: 'deliveredOrders', pieces: 'pieces', revenue: 'revenue', adSpend: 'adSpend',
  profit: 'batchProfit', units: 'unitsPurchased',
}
const PRIORITY = Object.fromEntries(VERDICTS.map((v, i) => [v, i]))
// n/a (null) always last, whichever direction
const nullsLast = (x, y, dir) => (x === null && y === null ? 0 : x === null ? 1 : y === null ? -1 : (x - y) * dir)
export function comparator(sort = 'verdict', dirIn = 'asc') {
  const dir = dirIn === 'desc' ? -1 : 1
  const byName = (a, b) => a.name.localeCompare(b.name)
  if (sort === 'verdict') {
    return (a, b) => (PRIORITY[a.verdict] - PRIORITY[b.verdict]) * dir || nullsLast(a.profitPerPiece, b.profitPerPiece, -1) || byName(a, b)
  }
  if (sort === 'product') return (a, b) => byName(a, b) * dir
  const k = SORTS[sort]
  if (sort === 'stock') return (a, b) => (a.stock - b.stock) * dir || nullsLast(a.daysLeft, b.daysLeft, dir) || byName(a, b)
  return (a, b) => nullsLast(a[k], b[k], dir) || byName(a, b)
}

// rows of the view: { list (sorted, every page), counts (per verdict, after search / type / archived), total }
export function viewOf(rows, { verdicts = [], types = [], q = '', archived = false, sort = 'verdict', dir = 'asc' } = {}) {
  const needle = q.trim().toLowerCase()
  const base = rows.filter((r) => (archived || !r.archived)
    && (!types.length || types.includes(r.type))
    && (!needle || r.name.toLowerCase().includes(needle) || r.nameAr.includes(q.trim()) || r.slug?.includes(needle)))
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0]))
  for (const r of base) counts[r.verdict] += 1
  const list = base.filter((r) => !verdicts.length || verdicts.includes(r.verdict)).sort(comparator(sort, dir))
  return { list, counts, total: base.length }
}
