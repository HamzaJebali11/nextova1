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
import { adTotalsByProduct, effectiveUnits, r2 } from './realCost.js'
import { ownCost } from './options.js'
import { archivedLabels } from './visibility.js'

const OPEN = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
const addonSum = (field) => ({
  $reduce: { input: { $ifNull: ['$items.addons', []] }, initialValue: 0, in: { $add: ['$$value', { $multiply: [{ $ifNull: [`$$this.${field}`, 0] }, { $ifNull: ['$$this.qty', 0] }] }] } },
})

// the numbers of ONE product (pure: used by the tests too)
//   p: product (with costPrice, unitsPurchased, variants.cost), adTotal, sale: { units, revenue, addonRevenue, addonCost },
//   variantUnits: { variantName: units ordered (not cancelled / returned) }
export function batchOf(p, adTotal = 0, sale = {}, variantUnits = {}) {
  const base = Number(p?.costPrice) || 0
  const { units, isDefault } = effectiveUnits(p)
  const own = (p?.variants || []).filter((v) => ownCost(v) !== null)
  let baseBatch = base * units
  let estimated = false
  if (own.length) {
    // weights: stock + units ordered of each variant (equal weights when there is nothing yet)
    const list = (p.variants || []).map((v) => ({ cost: ownCost(v) ?? base, w: Math.max(0, (Number(v.stock) || 0) + (Number(variantUnits[v.name]) || 0)) }))
    const total = list.reduce((s, x) => s + x.w, 0)
    const avg = total > 0 ? list.reduce((s, x) => s + x.cost * x.w, 0) / total : list.reduce((s, x) => s + x.cost, 0) / list.length
    baseBatch = avg * units
    estimated = true
  }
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
  }
}

// every product (or the given ids): rows + totals; plus the order-level numbers that are not product revenue
export async function batchReport(ids) {
  const valid = ids ? [...new Set(ids.map(String))].filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) : null
  const match = valid ? { 'items.product': { $in: valid } } : {}
  const [products, ads, sales, variantRows, orderLevel, pending] = await Promise.all([
    Product.find(valid ? { _id: { $in: valid } } : {}).select('+costPrice +unitsPurchased +variants.cost name lifecycle price stock soldCount images isActive variants.name variants.stock').lean().then(archivedLabels),
    adTotalsByProduct(),
    Order.aggregate([
      { $match: { status: 'delivered', ...match } },
      { $unwind: '$items' },
      { $match: { 'items.price': { $gt: 0 }, ...(valid ? { 'items.product': { $in: valid } } : {}) } },
      { $group: { _id: '$items.product', units: { $sum: '$items.qty' }, revenue: { $sum: { $multiply: ['$items.price', '$items.qty'] } }, addonRevenue: { $sum: addonSum('price') }, addonCost: { $sum: addonSum('cost') } } },
    ]),
    Order.aggregate([
      { $match: { status: { $nin: ['cancelled', 'returned'] }, 'items.variantName': { $nin: [null, ''] }, ...match } },
      { $unwind: '$items' },
      { $match: { 'items.variantName': { $nin: [null, ''] } } },
      { $group: { _id: { p: '$items.product', v: '$items.variantName' }, units: { $sum: '$items.qty' } } },
    ]),
    valid ? [] : Order.aggregate([{ $match: { status: 'delivered' } }, { $group: { _id: null, deliveryFees: { $sum: { $ifNull: ['$deliveryFee', 0] } }, discounts: { $sum: { $ifNull: ['$discount', 0] } }, orders: { $sum: 1 }, totals: { $sum: '$total' } } }]),
    valid ? [] : Order.aggregate([{ $match: { status: { $in: OPEN } } }, { $group: { _id: null, count: { $sum: 1 }, value: { $sum: '$total' } } }]),
  ])
  const saleOf = new Map(sales.map((s) => [String(s._id), s]))
  const variantsOf = {}
  for (const r of variantRows) (variantsOf[String(r._id.p)] ||= {})[r._id.v] = r.units
  const rows = products.map((p) => ({
    id: String(p._id), name: p.name?.en || '', image: p.images?.[0]?.url || '', price: p.price, active: p.isActive !== false,
    ...batchOf(p, ads[String(p._id)] || 0, saleOf.get(String(p._id)) || {}, variantsOf[String(p._id)] || {}),
  }))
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
