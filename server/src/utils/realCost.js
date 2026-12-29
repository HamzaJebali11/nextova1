import mongoose from 'mongoose'
import AdSpend from '../modules/adspend/adspend.model.js'
import Product from '../modules/products/product.model.js'

// REAL COST PER UNIT (option B)
//
//   real cost = base cost + (total ad spend for the product / units purchased)
//   example:    2         + (200 / 200)                                       = 3
//
// - "total ad spend for the product" is every Ads & costs entry linked to that product (all time).
// - "units purchased" is the product's unitsPurchased field; when it was never set we use
//   stock + soldCount (what you have now plus what you have sold), without saving it.
// - Nothing is stored: the value is calculated every time, so adding, editing or deleting an
//   ads entry (or changing the cost or units) changes it straight away. Old orders are never rewritten.

import { ownCost } from './options.js'

export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export function effectiveUnits(p) {
  const set = Number(p?.unitsPurchased)
  if (set > 0) return { units: set, isDefault: false }
  // Round 19: the units an added purchase put into the stock are that purchase's own (real or test), never the estimate's
  const added = (Array.isArray(p?.purchases) ? p.purchases : []).reduce((s, x) => s + (x?.addedToStock ? Number(x.units) || 0 : 0), 0)
  return { units: Math.max(0, (Number(p?.stock) || 0) + (Number(p?.soldCount) || 0) - added), isDefault: true }
}

// ---------------------------------------------------------------- REAL OR TEST ONLY (Round 19)
// Only REAL purchases and REAL ad spend are money spent. A purchase or an ad spend entry flagged "Test only"
// (countsInCost: false) is listed everywhere (grey "Not counted") but never summed as cost, and its units never count
// as units purchased (they may still be in the stock). No flag = real: older records count exactly as before.
// THE place that says it; every cost function reads these (batch.js, reportData.js, the routes).
export const PURCHASE_FIELDS = '+costPrice +unitsPurchased +batchPurchasedOn +purchaseCountsInCost +purchases'
export const countsInCost = (x) => x?.countsInCost !== false
export const REAL_ADS = Object.freeze({ countsInCost: { $ne: false } }) // entries without the field are real
export const TEST_ADS = Object.freeze({ countsInCost: false })

// the purchases of a product's current batch: the main one (the product's own unit cost x units purchased) and the
// ones added on the Product costs page (product.purchases). mainUnitCost: batch.js passes the option-cost estimate.
// base = unit cost x units of each purchase (not rounded: money is rounded only when shown).
export function purchaseParts(p, mainUnitCost = Number(p?.costPrice) || 0) {
  const { units, isDefault } = effectiveUnits(p)
  const parts = [{ id: 'main', main: true, units, isDefault, unitCost: mainUnitCost, base: mainUnitCost * units, counts: p?.purchaseCountsInCost !== false }]
  for (const x of Array.isArray(p?.purchases) ? p.purchases : []) {
    const u = Number(x?.units) || 0
    const c = Number(x?.unitCost) || 0
    parts.push({ id: String(x._id), main: false, units: u, isDefault: false, unitCost: c, base: u * c, counts: countsInCost(x), day: x.purchasedOn, addedToStock: !!x.addedToStock, note: x.note || '', by: x.by || '', at: x.at })
  }
  const sum = (list, k) => list.reduce((s, x) => s + x[k], 0)
  const real = parts.filter((x) => x.counts)
  const test = parts.filter((x) => !x.counts)
  const realUnits = sum(real, 'units')
  const testUnits = sum(test, 'units')
  return {
    parts, base: sum(real, 'base'), units: realUnits, testBase: sum(test, 'base'), testUnits,
    isDefault: parts[0].isDefault && parts[0].counts && real.length === 1,
    onlyTest: realUnits <= 0 && testUnits > 0, // only test purchases recorded: nothing can be judged
  }
}

// { productId: total REAL ad amount }
export async function adTotalsByProduct() {
  const rows = await AdSpend.aggregate([
    { $match: { product: { $ne: null }, ...REAL_ADS } },
    { $group: { _id: '$product', total: { $sum: '$amount' } } },
  ])
  return Object.fromEntries(rows.map((r) => [String(r._id), r.total]))
}

export function realCostOf(p, adTotal = 0) {
  // Round 19: only real purchases; several purchases (other unit costs): their average real unit cost
  const pp = purchaseParts(p)
  const units = pp.units
  const isDefault = pp.isDefault
  const baseCost = pp.parts.length > 1 && units > 0 ? pp.base / units : Number(p?.costPrice) || 0
  const adPerUnit = units > 0 ? adTotal / units : 0
  return {
    baseCost: r2(baseCost),
    adSpendTotal: r2(adTotal),
    unitsPurchased: units,
    unitsPurchasedIsDefault: isDefault,
    adPerUnit: r2(adPerUnit),
    realCost: r2(baseCost + adPerUnit),
    // ads were spent but there are no units to spread them over
    needsUnits: adTotal > 0 && units <= 0,
    // combinations with their OWN cost per unit: { "100 ml / Black": 12 } (only those that have one).
    // Their real cost is that cost + the same ads per unit; every other line keeps the product's real cost.
    variantCosts: variantCostsOf(p),
  }
}

function variantCostsOf(p) {
  const out = {}
  for (const v of p?.variants || []) {
    const c = ownCost(v)
    if (c !== null && v.name) out[v.name] = r2(c)
  }
  return out
}

// real cost per unit of one product line: the variant's own cost (when filled in) or the product's.
// A product that has variant costs and whose variant was renamed or removed since the order: the base cost
// saved on the order line (the variant's cost at the time) + today's ads per unit. Products without variant
// costs are not affected (as before: the product's real cost).
function costOfLine(c, item) {
  const own = item?.variantName ? c.variantCosts?.[item.variantName] : undefined
  if (own !== undefined) return { realCost: r2(own + c.adPerUnit), baseCost: own }
  const gone = item?.variantName && c.variantNames && !c.variantNames.has(item.variantName)
  if (gone && Object.keys(c.variantCosts || {}).length && Number.isFinite(Number(item.cost)) && item.cost !== null && item.cost !== undefined) {
    return { realCost: r2(Number(item.cost) + c.adPerUnit), baseCost: r2(Number(item.cost)) }
  }
  return { realCost: c.realCost, baseCost: c.baseCost }
}

// Map(productId -> realCostOf(...)) for the given ids (or every product)
export async function realCostMap(ids) {
  const valid = ids ? [...new Set(ids.map(String))].filter((id) => mongoose.isValidObjectId(id)) : null
  const [products, ads] = await Promise.all([
    Product.find(valid ? { _id: { $in: valid } } : {}).select(`${PURCHASE_FIELDS} stock soldCount variants.name variants.cost`).lean(),
    adTotalsByProduct(),
  ])
  return new Map(products.map((p) => [String(p._id), { ...realCostOf(p, ads[String(p._id)] || 0), variantNames: new Set((p.variants || []).map((v) => v.name)) }]))
}

// cost of one order line: today's real cost of the product, or the cost saved on the order
// when the product has been deleted
export function lineCost(item, costs) {
  const c = costs.get(String(item.product?._id || item.product))
  return c ? costOfLine(c, item).realCost : Number(item.cost) || 0
}

// split of a line cost into base part and ad part (for charts)
export function lineCostParts(item, costs) {
  const c = costs.get(String(item.product?._id || item.product))
  const qty = Number(item.qty) || 0
  if (!c) return { base: (Number(item.cost) || 0) * qty, ad: 0 }
  return { base: costOfLine(c, item).baseCost * qty, ad: c.adPerUnit * qty }
}

// adds realCost to every item of the given (lean) orders, for the admin order screens
export async function withRealCost(orders) {
  const list = Array.isArray(orders) ? orders : [orders]
  const ids = list.flatMap((o) => (o.items || []).map((i) => i.product?._id || i.product)).filter(Boolean)
  const costs = await realCostMap(ids)
  for (const o of list) {
    for (const it of o.items || []) it.realCost = r2(lineCost(it, costs))
  }
  return orders
}
