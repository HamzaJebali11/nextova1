// PLANNER calculations (admin "Planner" page). Pure functions: nothing here touches real data.
import { bundlesFor, isBundleOnly, priceSource } from './pricing.js'
// Rounding keeps you on the safe side: costs, orders and budgets round UP; profits and CPAs round DOWN.

export const DEFAULTS = {
  units: '', factoryPerUnit: '', packagingPerUnit: '', cartons: '', unitsPerCarton: '', kgPerCarton: '',
  shippingTotal: '', shippingPerKg: '', deliveryPerOrder: '', failedCost: '', otherCosts: '',
  price1: '', price2: '', price3: '', mix1: 75, mix2: 20, mix3: 5, deliveryRate: 80, targetPct: 70,
  // optional paid add-on: share of orders that take it, its price and cost (0% or empty = no effect at all)
  addonRate: '', addonPrice: '', addonCost: '',
}

const num = (v) => Math.max(0, Number(v) || 0) // empty = 0
const up = (n) => Math.ceil(n * 100 - 1e-9) / 100
const down = (n) => Math.floor(n * 100 + 1e-9) / 100
export const DELIVERY_RATES = [70, 80, 90]

// Default shares of orders by number of pack rows (all editable): 1 row 100; 2 rows 80/20; 3 rows 75/20/5
// (as before); 4 or more: 60/25/10/5 for the first four, then 0.
export function defaultShares(n) {
  if (n <= 1) return [100]
  if (n === 2) return [80, 20]
  if (n === 3) return [75, 20, 5]
  return Array.from({ length: n }, (_, i) => [60, 25, 10, 5][i] ?? 0)
}

// The rows of the "Pack prices and sales mix" box for a product: 1 piece + every pack, sorted by size, prices prefilled
// (planner only, never saved to the product). With `optionName` = an option with its own price: that option's price and
// ITS OWN bundles (lib/pricing.js priceSource, the rule the shop charges); otherwise the product price and packs.
// BUNDLE-ONLY products: the rows are the bundles (no single-piece row); a row's size = its PIECES INCLUDED (what the
// cost and the units per order use), with your description as its name.
export function packRowsFor(product, optionName = '') {
  const variant = optionName ? (product?.variants || []).find((v) => v.name === optionName) : null
  if (isBundleOnly(product)) {
    const rows = bundlesFor(product, variant || null).map((b) => ({
      size: b.pieces, price: b.price, label: b.badge?.en || '', desc: (b.desc?.en || '').trim() || `${b.qty}-bundle`,
    }))
    const shares = defaultShares(rows.length)
    return rows.map((r, i) => ({ ...r, share: shares[i] }))
  }
  const src = priceSource(product || {}, variant)
  const price = src.base
  const list = src.pooled ? (product?.packs || []) : (variant.packs || [])
  const packs = list.filter((p) => Number(p.qty) > 1).sort((a, b) => Number(a.qty) - Number(b.qty))
  const seen = new Set([1])
  const rows = [{ size: 1, price: price || '', label: '' }]
  for (const p of packs) {
    const q = Number(p.qty)
    if (seen.has(q)) continue
    seen.add(q)
    rows.push({ size: q, price: Number(p.price) >= 0 ? Number(p.price) : '', label: p.badge?.en || '' })
  }
  const shares = defaultShares(rows.length)
  return rows.map((r, i) => ({ ...r, share: shares[i] }))
}

// Variants whose cost per unit differs (own cost, or the product cost when empty). Empty list = all variants cost
// the same (or the product has none): then the Planner shows no "Variant" selector and nothing changes.
export function variantCostOptions(product) {
  const base = Number(product?.costPrice) || 0
  const list = (product?.variants || []).filter((v) => v?.name && v.enabled !== false).map((v) => {
    const c = v.cost
    const own = c === '' || c === null || c === undefined || !Number.isFinite(Number(c)) ? null : Number(c)
    return { name: v.name, cost: own ?? base, own: own !== null }
  })
  return new Set(list.map((v) => v.cost)).size > 1 ? list : []
}

// does the product have option prices (price per size)? Then the Planner lets you choose whose packs to plan with.
// (bundle-only: options with bundles of their own)
const ownBundles = (v) => Array.isArray(v?.packs) && v.packs.length > 0
export const hasOptionPrices = (product) => (product?.variants || []).some((v) => (isBundleOnly(product) ? ownBundles(v) : Number(v.price) > 0))
// the switched-on options with their own price (for the "Prices of" choice)
export const pricedOptions = (product) => (product?.variants || []).filter((v) => v?.name && v.enabled !== false && (isBundleOnly(product) ? ownBundles(v) : Number(v.price) > 0))

// pack prices prefilled from the product's own packs (planner only, never saved to the product)
export function defaultsFor(product) {
  const price = Number(product?.price) || 0
  const pack = (q) => product?.packs?.find((p) => Number(p.qty) === q)?.price
  // the product's first switched-on add-on prefills the add-on price and cost (take rate stays 0: no effect)
  const addon = (product?.addons || []).find((a) => a.active !== false)
  return {
    ...DEFAULTS, price1: price || '', price2: pack(2) ?? (price ? price * 2 : ''), price3: pack(3) ?? (price ? price * 3 : ''),
    packRows: packRowsFor(product),
    ...(addon ? { addonPrice: addon.price ?? '', addonCost: addon.cost ?? '' } : {}),
  }
}

// A plan saved before the real pack rows (Step 46) has only price1..3 / mix1..3: it becomes rows of 1, 2 and 3
// pieces with exactly those numbers (in memory only; the saved document is not changed until you press Save).
export function rowsOf(input) {
  const i = { ...DEFAULTS, ...input }
  if (Array.isArray(i.packRows) && i.packRows.length) return i.packRows
  return [1, 2, 3].map((n) => ({ size: n, price: i[`price${n}`], share: i[`mix${n}`], label: '' }))
}

export function calc(input) {
  const i = { ...DEFAULTS, ...input }
  const U = num(i.units)
  const cartons = num(i.cartons)
  const totalKg = cartons * num(i.kgPerCarton)
  const cartonUnits = cartons * num(i.unitsPerCarton)
  const shipping = num(i.shippingPerKg) > 0 ? totalKg * num(i.shippingPerKg) : num(i.shippingTotal)
  const other = num(i.otherCosts)

  // landed cost per unit = (factory + packaging + China shipping + other) / total units
  const totalCost = num(i.factoryPerUnit) * U + num(i.packagingPerUnit) * U + shipping + other
  const landed = U > 0 ? up(totalCost / U) : 0

  // the pack rows: the product's real packs (or 1 / 2 / 3 for plans saved before)
  const rows = rowsOf(i)
  const sizes = rows.map((r) => Math.max(1, Math.floor(num(r.size)) || 1))
  const prices = rows.map((r) => num(r.price))
  const mix = rows.map((r) => num(r.share))
  const mixTotal = Math.round(mix.reduce((a, b) => a + b, 0) * 1000) / 1000
  const share = mix.map((m) => m / 100)
  const avgUnits = share.reduce((sum, s, k) => sum + s * sizes[k], 0)
  const aov = share.reduce((sum, s, k) => sum + s * prices[k], 0)

  // paid add-on: taken by r of the orders, flat price Pa and cost Ca per order that takes it (no ads on it).
  // r = 0 adds exactly 0 everywhere, so every plan without an add-on gives the same numbers as before.
  const addonRate = Math.min(100, num(i.addonRate)) / 100
  const addonRevenue = addonRate * num(i.addonPrice)
  const addonCost = addonRate * num(i.addonCost)

  const D = num(i.deliveryPerOrder)
  const F = i.failedCost === '' || i.failedCost === null || i.failedCost === undefined ? D : num(i.failedCost)
  const t = num(i.targetPct) / 100

  // profit per PLACED order before ads at delivery rate d (returned units go back to stock)
  const atRate = (pct) => {
    const d = pct / 100
    const beforeAds = d * (aov + addonRevenue - avgUnits * landed - addonCost - D) - (1 - d) * F
    const breakEven = down(beforeAds)
    const target = breakEven > 0 ? down(t * breakEven) : 0
    const profitAtTarget = breakEven > 0 ? down(breakEven - target) : breakEven
    const deliveredUnits = d * avgUnits
    const ordersRaw = deliveredUnits > 0 && U > 0 ? U / deliveredUnits : 0
    const orders = Math.ceil(ordersRaw - 1e-9)
    return {
      pct, breakEven, target, profitAtTarget,
      deliveredUnits: Math.round(deliveredUnits * 1000) / 1000,
      ordersRaw: Math.round(ordersRaw * 10) / 10,
      orders,
      budgetTarget: up(orders * target),
      budgetBreakEven: up(orders * Math.max(0, breakEven)),
      totalProfit: down(orders * profitAtTarget),
    }
  }

  const main = atRate(num(i.deliveryRate))
  const perUnit = prices.map((p, k) => {
    const unitPrice = p / sizes[k]
    return { pack: sizes[k], label: rows[k].label || '', price: p, unitPrice: down(unitPrice), maxAdPerUnit: down(unitPrice - landed) }
  })

  // green = healthy, amber = thin (break-even CPA under 15% of the order value), red = no profit possible
  const aovAll = aov + addonRevenue
  const status = main.breakEven <= 0 ? 'red' : aovAll > 0 && main.breakEven < 0.15 * aovAll ? 'amber' : 'green'

  return {
    U, totalKg, cartonUnits, cartonsMismatch: cartons > 0 && cartonUnits !== U, shipping: up(shipping), other,
    totalCost: up(totalCost), landed, sizes, prices, mix, mixTotal, mixOk: Math.abs(mixTotal - 100) < 0.001,
    avgUnits: Math.round(avgUnits * 1000) / 1000, aov: down(aovAll), D, F, targetPct: num(i.targetPct),
    addonRate: addonRate * 100, addonRevenue: down(addonRevenue), addonProfit: down(addonRevenue - addonCost),
    main, rates: DELIVERY_RATES.map(atRate), perUnit, status,
  }
}
