// BATCH PROFIT (all time), per product. Calculated every time it is read: nothing is stored, older orders and
// products are never rewritten.
//
//   revenue (delivered)  = what DELIVERED orders paid for the product: line price x quantity (pack prices already
//                          inside the line price) + the paid add-ons of those lines. Orders that are placed, confirmed,
//                          on the way, on hold, cancelled, failed or returned are never revenue. Delivery fees and
//                          order discounts are order-level and shown apart (see orderLevel below).
//   full cost            = base cost per unit x units purchased + all ad spend linked to the product
//                          + the saved cost of the add-ons that were delivered
//   unit cost            = (base cost x units purchased + ads) / units purchased   (= today's real cost per unit)
//   unit profit          = normal selling price - unit cost (before shipping)
//   full profit          = delivered revenue - full cost   (negative until sales cover the whole purchase)
//   Example: 10 bought at QAR 1 (cost 10), 3 delivered at QAR 2 (revenue 6): full profit = 6 - 10 = -4.
//
// Units purchased empty = stock + sold (as everywhere else). A product whose variants have their own cost but only
// ONE "units purchased" number: the batch base cost is ESTIMATED by splitting the units purchased over the variants
// in proportion to (variant stock + variant units ordered); the row is marked "estimated" (never guessed silently).
import mongoose from 'mongoose'
import Order from '../modules/orders/order.model.js'
import Product from '../modules/products/product.model.js'
import { PURCHASE_FIELDS, adTotalsByProduct, effectiveUnits, purchaseParts, r2 } from './realCost.js'
import { ownCost } from './options.js'
import { archivedLabels } from './visibility.js'
import { bundleFor, bundlesFor, isBundleOnly } from './pricing.js'
import { isDayKey, qDayOf } from './dateRange.js'

const OPEN = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
// units ordered per product + variant (not cancelled / returned): the weights of the variant-cost estimate (batchBaseOf)
const variantUnitRows = (match) => Order.aggregate([
  { $match: { status: { $nin: ['cancelled', 'returned'] }, 'items.variantName': { $nin: [null, ''] }, ...match } },
  { $unwind: '$items' },
  { $match: { 'items.variantName': { $nin: [null, ''] } } },
  { $group: { _id: { p: '$items.product', v: '$items.variantName' }, units: { $sum: '$items.qty' } } },
])
const addonSum = (field) => ({
  $reduce: { input: { $ifNull: ['$items.addons', []] }, initialValue: 0, in: { $add: ['$$value', { $multiply: [{ $ifNull: [`$$this.${field}`, 0] }, { $ifNull: ['$$this.qty', 0] }] }] } },
})

// the numbers of ONE product (pure: used by the tests too)
//   p: product (with costPrice, unitsPurchased, variants.cost), adTotal, sale: { units, revenue, addonRevenue, addonCost },
//   variantUnits: { variantName: units ordered (not cancelled / returned) }
// THE base cost of a product's batch: unit cost x UNITS PURCHASED (never the pieces delivered or sold). Every page gets
// its base cost from here (batchOf below, and baseCostIn for date ranges), so they all agree. Not rounded here: money is
// rounded only when it is shown / returned (10.56 x 100 = 1,056).
// Round 19: only REAL purchases (utils/realCost.js purchaseParts): a test-only purchase adds neither cost nor units.
export function batchBaseOf(p, variantUnits = {}) {
  const base = Number(p?.costPrice) || 0
  const { units } = effectiveUnits(p)
  const own = (p?.variants || []).filter((v) => ownCost(v) !== null)
  const of = (unitCost, estimated) => {
    const pp = purchaseParts(p, unitCost)
    return { baseBatch: pp.base, units: pp.units, isDefault: pp.isDefault, estimated: estimated && pp.parts[0].counts && units > 0, testBase: pp.testBase, testUnits: pp.testUnits, onlyTest: pp.onlyTest, parts: pp.parts }
  }
  if (!own.length) return of(base, false)
  // weights: stock + units ordered of each variant (equal weights when there is nothing yet)
  const list = (p.variants || []).map((v) => ({ cost: ownCost(v) ?? base, w: Math.max(0, (Number(v.stock) || 0) + (Number(variantUnits[v.name]) || 0)) }))
  const total = list.reduce((s, x) => s + x.w, 0)
  const avg = total > 0 ? list.reduce((s, x) => s + x.cost * x.w, 0) / total : list.reduce((s, x) => s + x.cost, 0) / list.length
  return of(avg, true)
}

export function batchOf(p, adTotal = 0, sale = {}, variantUnits = {}) {
  const { baseBatch, units, isDefault, estimated, testBase, testUnits, onlyTest } = batchBaseOf(p, variantUnits)
  const revenue = (Number(sale.revenue) || 0) + (Number(sale.addonRevenue) || 0)
  const addonCost = Number(sale.addonCost) || 0
  const fullCost = baseBatch + adTotal + addonCost
  const unitCost = units > 0 ? (baseBatch + adTotal) / units : 0
  const price = Number(p?.price) || 0
  return {
    unitsPurchased: units,
    unitsPurchasedIsDefault: isDefault,
    unitsDelivered: Number(sale.units) || 0,
    revenue: r2(revenue),
    addonRevenue: r2(Number(sale.addonRevenue) || 0),
    baseCostTotal: r2(baseBatch),
    adSpendTotal: r2(adTotal),
    addonCost: r2(addonCost),
    fullCost: r2(fullCost),
    unitCost: r2(unitCost),
    unitProfit: r2(price - unitCost),
    fullProfit: r2(revenue - fullCost),
    stock: Number(p?.stock) || 0,
    estimated,
    needsUnits: adTotal > 0 && units <= 0,
    // Round 19: test-only purchases, listed but never counted (grey "Not counted (test)")
    excludedBaseCost: r2(testBase || 0), excludedUnits: testUnits || 0, onlyTest: !!onlyTest,
  }
}

// ---------------------------------------------------------------- BATCH TRACKER (Round 16)
// Built ONLY from the numbers of batchOf above (never a second profit formula), so it always agrees with them:
//   U = units purchased, C = full cost (base cost x U + ad spend [weekly + manual-total entries included]
//   + delivered add-on cost), R = delivered revenue, d = pieces delivered, profit = R - C (= fullProfit)
//   profit per piece purchased = profit / U          all-in cost per piece = C / U
//   recovered % = R / C x 100                         still to recover = max(0, C - R)
//   average selling price = R / d (no piece delivered yet: the current price, marked priceIsCurrent)
//   pieces to break even = ceil(still / avg)          break-even point = C / avg pieces
//   projected final profit = avg x U - C              pending orders: shown apart, never counted
// Money 2 decimals, % 1 decimal, pieces whole; never -0. U = 0: status 'no-purchase'; C = 0: recovered % null (n/a).
const m2 = (n) => Math.round(n * 100) / 100 + 0 // + 0 turns -0 into 0
const p1 = (n) => Math.round(n * 10) / 10 + 0
const EPS = 1e-9 // 0.1 + 0.2: a piece count must not round up because of float noise

// the price of one piece today: the product price, or (bundle-only) the preselected bundle's price per piece
export function currentPiecePrice(p) {
  if (!isBundleOnly(p)) return Number(p?.price) || 0
  const list = bundlesFor(p, null)
  const b = (Number(p?.presetBundle) > 0 && bundleFor(p, null, p.presetBundle)) || list[0]
  return b ? b.price / b.pieces : Number(p?.price) || 0
}

export function trackerOf(b, { price = 0, pendingValue = 0 } = {}) {
  const U = Number(b.unitsPurchased) || 0
  const C = Number(b.fullCost) || 0
  const R = Number(b.revenue) || 0
  const d = Number(b.unitsDelivered) || 0
  const profit = Number(b.fullProfit) || 0
  const priceIsCurrent = d === 0
  const avg = d > 0 ? R / d : Number(price) || 0
  const still = Math.max(0, C - R)
  const base = { pendingValue: m2(pendingValue), avgPrice: m2(avg), priceIsCurrent, profit: m2(profit) }
  if (U <= 0) return { ...base, status: 'no-purchase', recoveredPct: C > 0 ? p1((R / C) * 100) : null }
  const reached = C - R <= EPS
  return {
    ...base,
    status: reached ? 'reached' : 'recovering',
    profitPerPiece: m2(profit / U),
    allInCostPerPiece: m2(C / U),
    recoveredPct: C > 0 ? p1((R / C) * 100) : null,
    stillToRecover: m2(still),
    piecesToBreakEven: reached ? 0 : avg > 0 ? Math.ceil(still / avg - EPS) : null,
    breakEvenPieces: avg > 0 ? m2(C / avg) : null,
    breakEvenPiece: avg > 0 ? Math.max(1, Math.ceil(C / avg - EPS)) : null, // the piece that reaches it (shown once reached)
    projectedProfit: avg > 0 ? m2(avg * U - C) : null,
  }
}

// every product (or the given ids): rows + totals; plus the order-level numbers that are not product revenue
export async function batchReport(ids) {
  const valid = ids ? [...new Set(ids.map(String))].filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) : null
  const match = valid ? { 'items.product': { $in: valid } } : {}
  const [products, ads, sales, variantRows, orderLevel, pending, openRows] = await Promise.all([
    Product.find(valid ? { _id: { $in: valid } } : {}).select(`${PURCHASE_FIELDS} +variants.cost name lifecycle price stock soldCount images isActive variants.name variants.stock bundleOnly packs presetBundle`).lean().then(archivedLabels),
    adTotalsByProduct(),
    Order.aggregate([
      { $match: { status: 'delivered', ...match } },
      { $unwind: '$items' },
      { $match: { 'items.price': { $gt: 0 }, ...(valid ? { 'items.product': { $in: valid } } : {}) } },
      { $group: { _id: '$items.product', units: { $sum: '$items.qty' }, revenue: { $sum: { $multiply: ['$items.price', '$items.qty'] } }, addonRevenue: { $sum: addonSum('price') }, addonCost: { $sum: addonSum('cost') } } },
    ]),
    variantUnitRows(match),
    valid ? [] : Order.aggregate([{ $match: { status: 'delivered' } }, { $group: { _id: null, deliveryFees: { $sum: { $ifNull: ['$deliveryFee', 0] } }, discounts: { $sum: { $ifNull: ['$discount', 0] } }, orders: { $sum: 1 }, totals: { $sum: '$total' } } }]),
    valid ? [] : Order.aggregate([{ $match: { status: { $in: OPEN } } }, { $group: { _id: null, count: { $sum: 1 }, value: { $sum: '$total' } } }]),
    // Round 16 tracker: what the open (not delivered yet) orders would add per product, shown apart and never counted
    Order.aggregate([
      { $match: { status: { $in: OPEN }, ...match } },
      { $unwind: '$items' },
      { $match: { 'items.price': { $gt: 0 }, ...(valid ? { 'items.product': { $in: valid } } : {}) } },
      { $group: { _id: '$items.product', value: { $sum: { $add: [{ $multiply: ['$items.price', '$items.qty'] }, addonSum('price')] } } } },
    ]),
  ])
  const openOf = new Map(openRows.map((x) => [String(x._id), x.value]))
  const saleOf = new Map(sales.map((s) => [String(s._id), s]))
  const variantsOf = {}
  for (const r of variantRows) (variantsOf[String(r._id.p)] ||= {})[r._id.v] = r.units
  const rows = products.map((p) => {
    const b = batchOf(p, ads[String(p._id)] || 0, saleOf.get(String(p._id)) || {}, variantsOf[String(p._id)] || {})
    return {
      id: String(p._id), name: p.name?.en || '', image: p.images?.[0]?.url || '', price: p.price, active: p.isActive !== false,
      ...b,
      tracker: trackerOf(b, { price: currentPiecePrice(p), pendingValue: openOf.get(String(p._id)) || 0 }),
    }
  })
  const sum = (k) => r2(rows.reduce((s, r) => s + (r[k] || 0), 0))
  const ol = orderLevel[0] || {}
  return {
    rows,
    totals: {
      unitsPurchased: sum('unitsPurchased'), unitsDelivered: sum('unitsDelivered'), revenue: sum('revenue'),
      fullCost: sum('fullCost'), fullProfit: sum('fullProfit'), stock: sum('stock'), adSpendTotal: sum('adSpendTotal'),
    },
    // order-level money of delivered orders (not part of any product's revenue) and orders not delivered yet
    orderLevel: valid ? undefined : { deliveredOrders: ol.orders || 0, deliveryFees: r2(ol.deliveryFees || 0), discounts: r2(ol.discounts || 0), collected: r2(ol.totals || 0) },
    pending: valid ? undefined : { count: pending[0]?.count || 0, value: r2(pending[0]?.value || 0) },
  }
}

// ---------------------------------------------------------------- BASE COST BY PURCHASE DATE (Round 17)
// Base cost = unit cost x UNITS PURCHASED (batchBaseOf above), never the pieces delivered: a piece still in stock was
// already paid for. In a date range the whole base cost of a batch belongs to the Qatar day it was PURCHASED
// ("Batch purchased on"; not filled in: the day the product was added to the store):
//   - a range [from, to] includes the batches purchased inside it; a batch bought before the range adds nothing to it
//   - all (All time): every batch bought up to `to` (one bought before `from` is booked on `from`)
// Deliveries and returns never change it. Every page (Reports, Product costs, Ads & costs, Insights, Dashboard,
// Goals, Best periods, charts, exports, the weekly line) gets its base cost from baseCostIn: one rule, one place.
export const purchaseDayOf = (p) => (isDayKey(p?.batchPurchasedOn) ? p.batchPurchasedOn : p?.createdAt ? qDayOf(p.createdAt) : null)

// every product (or the given ids): its batch base cost and purchase day
export async function batchBases(ids) {
  const valid = ids ? [...new Set(ids.map(String))].filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) : null
  const products = await Product.find(valid ? { _id: { $in: valid } } : {})
    .select(`${PURCHASE_FIELDS} +variants.cost name lifecycle stock soldCount createdAt variants.name variants.stock`)
    .lean().then(archivedLabels)
  const withOwn = products.filter((p) => (p.variants || []).some((v) => ownCost(v) !== null)).map((p) => p._id)
  const variantsOf = {}
  for (const r of withOwn.length ? await variantUnitRows({ 'items.product': { $in: withOwn } }) : []) (variantsOf[String(r._id.p)] ||= {})[r._id.v] = r.units
  return products.map((p) => {
    const id = String(p._id)
    const b = batchBaseOf(p, variantsOf[id] || {})
    const day = purchaseDayOf(p)
    return {
      id, name: p.name?.en || '', day, daySet: isDayKey(p.batchPurchasedOn),
      base: b.baseBatch, unitCost: Number(p.costPrice) || 0, units: b.units, unitsIsDefault: b.isDefault,
      estimated: b.estimated, stock: Number(p.stock) || 0,
      // Round 19: every purchase of the batch with its own day (the main one: "Batch purchased on"), real or test
      parts: b.parts.map((x) => ({ ...x, day: x.main ? day : x.day })),
    }
  })
}

// the purchases whose base cost belongs to the range (each purchase on its own day; Round 19: REAL ones only):
//   { total, byProduct: Map(id -> batch + base in range + bought: [purchases in range] + bookedOn), byDay: Map(day -> amount),
//     excluded: [test-only purchases in the range], excludedTotal } (the excluded ones are listed, never summed as cost)
export async function baseCostIn({ from, to, all = false }, ids) {
  const inRange = (d) => !!d && d <= to && (all || d >= from)
  const byProduct = new Map()
  const byDay = new Map()
  const excluded = []
  let total = 0
  let excludedTotal = 0
  for (const b of await batchBases(ids)) {
    for (const part of b.parts) {
      if (!(part.base > 0) || !inRange(part.day)) continue
      const bookedOn = part.day < from ? from : part.day
      if (!part.counts) {
        excluded.push({ product: b.id, name: b.name, ...part, bookedOn })
        excludedTotal += part.base
        continue
      }
      const e = byProduct.get(b.id) || { ...b, base: 0, bought: [], bookedOn }
      e.base += part.base
      e.bought.push({ ...part, bookedOn })
      if (bookedOn < e.bookedOn) e.bookedOn = bookedOn
      byProduct.set(b.id, e)
      byDay.set(bookedOn, (byDay.get(bookedOn) || 0) + part.base)
      total += part.base
    }
  }
  return { total, byProduct, byDay, excluded, excludedTotal }
}
