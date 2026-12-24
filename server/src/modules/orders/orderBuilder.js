// ORDER LINES built by the admin: "Register an order" (manual.routes.js POST /), "Edit order" (PUT /:id) and
// "Convert to order" from an unfinished checkout (POST /from-lead/:id). One place, so the three always agree.
// No pricing rule lives here: every price comes from utils/orderPricing.js -> utils/pricing.js (the storefront rules,
// byte-identical to client/src/lib/pricing.js). Stock is NOT touched here; the routes take it (see manual.routes.js).
import { z } from 'zod'
import Product from '../products/product.model.js'
import { httpError } from '../../utils/httpError.js'
import { comboDetails, ownCost } from '../../utils/options.js'
import { isLimited, missingChoice, MAX_ADDONS, MAX_ADDON_QTY } from '../../utils/addons.js'
import { isPooled, priceOrderRows, giftQuantities, deliveryFeeFor, isBundleOnly, bundleSnapshot } from '../../utils/orderPricing.js'
import { bundleFor, ADMIN_MAX_QTY } from '../../utils/pricing.js'
import { REACHABLE } from '../../utils/visibility.js'

export const r2 = (n) => Math.round(n * 100) / 100
export const CLOSED = ['cancelled', 'returned']
// Edit order: every status BEFORE "Delivered" can be edited; delivered, cancelled and failed / returned are locked
export const EDITABLE = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
export const LOCKED = ['delivered', 'cancelled', 'returned']
export const MAX_LINE_QTY = ADMIN_MAX_QTY // 1000, the same technical ceiling as "Register an order" (no anti-spam limit for you)
export const MAX_LOG = 100 // edit log entries kept per order (oldest dropped first)

// a price typed by hand (a whole line, or the whole order): a number, 0 or more, at most 2 decimals, at most QAR 100,000
export const MAX_OVERRIDE = 100000
export const money2 = z.number().finite().min(0, 'A price cannot be negative').max(MAX_OVERRIDE, `At most QAR ${MAX_OVERRIDE}`)
  .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'Use at most 2 decimals')
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id')
export const code = z.string().trim().max(10).regex(/^[0-9A-Za-z/-]*$/, 'Use letters, numbers, / or -').optional()

// one line as the admin sends it (Edit order / Convert): no price, no cost, nothing else (strict)
export const strictLine = z.object({
  productId: objectId,
  variantName: z.string().trim().max(100).optional(),
  qty: z.number().int('Use a whole quantity').min(1).max(MAX_LINE_QTY), // bundle-only products: number of bundles
  bundle: z.number().int('Choose a bundle').min(1).max(100).optional(), // bundle-only products: the bundle size
  priceOverride: money2.optional(), // the line total you charged instead (needs a reason)
  addons: z.array(z.object({ id: objectId, qty: z.number().int().min(1).max(MAX_ADDON_QTY) }).strict()).max(MAX_ADDONS).optional(),
  declined: z.array(objectId).max(MAX_ADDONS).optional(),
}).strict()

export const strictCustomer = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().max(40), // checked by checkPhone (the admin can keep a number that fails the Qatar check)
  area: z.string().trim().max(80).optional(),
  // the delivery area (config/areas.js): a key of the list or "other" with the typed text (utils/areas.js resolveArea)
  areaKey: z.string().max(60).optional(),
  areaOther: z.string().max(300).optional(),
  zone: code,
  street: code,
  building: code,
  address: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
}).strict()

// a location link typed by the admin: https only (never javascript: or data:), at most 500 characters; '' = none
export const locationUrl = z.string().trim().max(500).refine((v) => {
  if (v === '') return true
  try { return new URL(v).protocol === 'https:' } catch { return false }
}, 'Use a full https:// link (for example a Google Maps link)')

// a free gift line (added automatically, price 0). Newer lines carry gift: true; older ones only the name suffix.
export const isGiftLine = (l) => l?.gift === true || (Number(l?.price) === 0 && / \(free gift\)$/.test(String(l?.name || '')))

const lineKey = (l) => `${String(l.product || '')}|${l.variantName || ''}`

// items: [{ productId, variantName, qty, priceOverride?, cost?, addons?, declined? }]
// keepCosts: Map(lineKey -> { cost, addons: Map(addonId -> cost) }) of the order being edited: a line that keeps its
// product and option keeps the cost saved when the order was placed; a new or changed line saves today's cost.
// Returns { rows, lines, priced, gifts: [{ gift, qty }], notes } (lines are not saved yet; addons carry _limited)
export async function planLines(items, { keepCosts = null } = {}) {
  const ids = [...new Set(items.map((i) => String(i.productId).toLowerCase()))]
  const products = await Product.find({ _id: { $in: ids } }).select('+costPrice +variants.cost +addons.cost')
  const byId = new Map(products.map((p) => [String(p._id), p]))
  const notes = []

  // 1) the lines as on the storefront: option, pooled pack price, add-ons, "customer must choose"
  const rows = items.map((it) => {
    const p = byId.get(String(it.productId).toLowerCase())
    if (!p) throw httpError(400, 'A product was not found (it may have been deleted). Choose another product.')
    let variant = null
    if (p.variants.length) {
      variant = p.variants.find((v) => v.name === it.variantName)
      if (!variant) throw httpError(400, `Choose an option for ${p.name.en}`)
    }
    const extras = (it.addons || []).map((w) => {
      const a = (p.addons || []).find((x) => String(x._id) === w.id.toLowerCase())
      if (!a) throw httpError(400, `An add-on of ${p.name.en} was not found`)
      return { a, qty: w.qty }
    })
    const declined = (it.declined || []).map((id) => (p.addons || []).find((x) => String(x._id) === id.toLowerCase())).filter(Boolean)
    // bundle-only products: a bundle of this product / option must be chosen; other products take no bundle
    if (isBundleOnly(p) && !bundleFor(p, variant, it.bundle)) throw httpError(400, `Choose a bundle for ${p.name.en}${variant ? ` (${variant.name})` : ''}`)
    if (!isBundleOnly(p) && it.bundle !== undefined) throw httpError(400, `${p.name.en} is not sold in bundles only: choose a quantity instead`)
    return { it, product: p, variant, qty: it.qty, bundle: it.bundle, pooled: isPooled(variant), extras, declined }
  })
  const missing = missingChoice(rows)
  if (missing) throw httpError(400, missing.en)
  const priced = priceOrderRows(rows) // the storefront's prices: product packs, or the option's own bundles

  const lines = rows.map((row, k) => {
    const { it, variant, product: p } = row
    const kept = keepCosts?.get(`${String(p._id)}|${variant?.name || ''}`)
    const addons = row.extras.map(({ a, qty }) => ({
      addon: a._id, name: a.name.en, nameAr: a.name.ar || undefined, price: a.price,
      cost: kept?.addons?.has(String(a._id)) ? kept.addons.get(String(a._id)) : (a.cost || 0),
      qty, _limited: isLimited(a),
    }))
    const { unit, auto: autoPrice, pack, bundle } = priced[k]
    const over = it.priceOverride
    // bundle lines: qty = pieces (pieces included × bundles), price per piece; everything else as before
    const pieces = bundle ? priced[k].pieces : it.qty
    return {
      ...(addons.length ? { addons } : {}),
      ...(row.declined.length ? { declined: row.declined.map((a) => ({ addon: a._id, name: a.name.en, nameAr: a.name.ar || undefined })) } : {}),
      product: p._id,
      name: p.name.en,
      variantName: variant?.name,
      ...comboDetails(p, variant),
      price: over !== undefined ? over / pieces : (bundle ? priced[k].perPiece : unit),
      autoPrice,
      ...(pack ? { pack } : {}), // the bundle used (snapshot)
      ...(bundle ? { bundle: bundleSnapshot(bundle, it.qty) } : {}), // bundle-only: the bundle as it is today
      ...(over !== undefined ? { priceOverride: over } : {}),
      cost: it.cost ?? (kept ? kept.cost : (ownCost(variant) ?? p.costPrice ?? 0)),
      qty: pieces,
      image: variant?.image || p.images?.[0]?.url,
    }
  })

  // 2) free gifts for buying a product (the storefront rule); a gift with options or switched off is left out
  const allQty = {}
  for (const [k, row] of rows.entries()) allQty[String(row.product._id)] = (allQty[String(row.product._id)] || 0) + (priced[k].bundle ? priced[k].pieces : row.it.qty)
  const gifts = []
  for (const [giftId, qty] of giftQuantities(allQty, byId)) {
    const gift = await Product.findOne({ _id: giftId, ...REACHABLE }).select('+costPrice')
    if (!gift || gift.variants.length) {
      notes.push(`Free gift not included (unavailable): ${gift?.name?.en || giftId} x${qty}`)
      continue
    }
    gifts.push({ gift, qty })
  }
  return { rows, lines, priced, gifts, notes }
}

export const giftLine = (gift, qty) => ({
  product: gift._id, name: `${gift.name.en} (free gift)`, price: 0, autoPrice: 0, gift: true,
  cost: gift.costPrice || 0, qty, image: gift.images?.[0]?.url,
})

// the totals (the storefront rules: paid add-ons never discounted; delivery free from the threshold)
// areaFee: the fee of the order's area (utils/areas.js areaFee); missing = the store's delivery fee, as before
export function totalsOf({ lines, priced, rows, discount = 0, totalOverride, settings, areaFee }) {
  const addonsTotal = r2(lines.reduce((s, l) => s + (l.addons || []).reduce((t, a) => t + a.price * a.qty, 0), 0))
  // exact unit × pieces, rounded once (three lines of a shared 3-pack: 80, never 3 × 26.67 = 80.01)
  const autoSubtotal = r2(priced.reduce((s, x, k) => s + x.unit * rows[k].qty, 0))
  const subtotal = r2(lines.reduce((s, l) => s + l.price * l.qty, 0))
  const disc = Math.min(Math.max(0, discount), subtotal)
  const deliveryFee = deliveryFeeFor(settings, r2(subtotal - disc), addonsTotal, areaFee)
  const autoDiscount = Math.min(Math.max(0, discount), autoSubtotal)
  const autoTotal = r2(autoSubtotal - autoDiscount + addonsTotal + deliveryFeeFor(settings, r2(autoSubtotal - autoDiscount), addonsTotal, areaFee))
  const total = totalOverride !== undefined ? totalOverride : r2(subtotal - disc + addonsTotal + deliveryFee)
  return { addonsTotal, autoSubtotal, subtotal, discount: disc, deliveryFee, autoTotal, total }
}

// removes the internal _limited marks before a line is saved; tracked = the add-on's stock was taken
export const finalLine = (l, takeStock) => {
  const { addons, ...rest } = l
  if (!addons) return rest
  return { ...rest, addons: addons.map(({ _limited, ...a }) => ({ ...a, tracked: (takeStock && _limited) || undefined })) }
}

// ---- edit log: short texts, before / after (no phone in the summary lines; the phone field shows its own change) ----
const qar = (n) => `QAR ${r2(Number(n) || 0)}`
const clipText = (v) => String(v ?? '').slice(0, 120)
export function lineText(l) {
  const extras = [
    ...(l.addons || []).map((a) => `with ${a.qty > 1 ? `${a.qty} × ` : ''}${a.name}`),
    ...(l.declined || []).map((d) => `without ${d.name}`),
  ]
  const priceText = isGiftLine(l) ? 'free gift' : qar((Number(l.price) || 0) * (Number(l.qty) || 0))
  // bundle-only lines: 2 × bundle "3 locks + 1 lock" (Lock, Red) = QAR 160, 8 pieces
  if (l.bundle) {
    const b = l.bundle
    const name = clipText(b.desc?.en || b.label?.en || `${b.qty}-bundle`)
    return `${b.count} × bundle "${name}" (${String(l.name || '')}${l.variantName ? `, ${l.variantName}` : ''}) = ${priceText}, ${l.qty} piece${l.qty === 1 ? '' : 's'}${extras.length ? ` · ${extras.join(', ')}` : ''}${l.priceOverride !== undefined && l.priceOverride !== null ? ' · price by hand' : ''}`
  }
  return `${l.qty} × ${String(l.name || '').replace(/ \(free gift\)$/, '')}${l.variantName ? ` (${l.variantName})` : ''} = ${priceText}${extras.length ? ` · ${extras.join(', ')}` : ''}${l.priceOverride !== undefined && l.priceOverride !== null ? ' · price by hand' : ''}`
}

const CUSTOMER_FIELDS = [['name', 'Name'], ['phone', 'Phone'], ['area', 'Area'], ['zone', 'Zone'], ['street', 'Street'], ['building', 'Building'], ['address', 'Landmark / details'], ['notes', 'Customer notes']]
const MONEY_FIELDS = [['subtotal', 'Subtotal'], ['addonsTotal', 'Add-ons'], ['discount', 'Discount'], ['deliveryFee', 'Delivery'], ['total', 'Total']]
const clip = (v) => String(v ?? '').slice(0, 300)

// before / after of every changed field and line. Lines are matched by product + option (a quantity or price change
// is one "changed" entry; a new product or option is "added", a removed one "removed").
export function diffOrder(before, after) {
  const changes = []
  for (const [k, label] of CUSTOMER_FIELDS) {
    const a = before.customer?.[k] ?? '', b = after.customer?.[k] ?? ''
    if (String(a) !== String(b)) changes.push({ field: label, before: clip(a), after: clip(b) })
  }
  if ((before.location?.url || '') !== (after.location?.url || '')) changes.push({ field: 'Location link', before: clip(before.location?.url), after: clip(after.location?.url) })
  const group = (lines) => {
    const m = new Map()
    for (const l of lines || []) {
      const k = `${isGiftLine(l) ? 'gift|' : ''}${lineKey(l)}`
      m.set(k, [...(m.get(k) || []), lineText(l)])
    }
    return m
  }
  const ob = group(before.items), na = group(after.items)
  for (const k of new Set([...ob.keys(), ...na.keys()])) {
    const x = (ob.get(k) || []).join(' + '), y = (na.get(k) || []).join(' + ')
    if (x !== y) changes.push({ field: !x ? 'Line added' : !y ? 'Line removed' : 'Line changed', before: clip(x), after: clip(y) })
  }
  for (const [k, label] of MONEY_FIELDS) {
    const a = r2(Number(before[k]) || 0), b = r2(Number(after[k]) || 0)
    if (a !== b) changes.push({ field: label, before: qar(a), after: qar(b) })
  }
  const mp = (o) => (o.manualPrice?.on ? `Manual price: ${o.manualPrice.reason || ''}` : 'Automatic price')
  if (mp(before) !== mp(after)) changes.push({ field: 'Price', before: clip(mp(before)), after: clip(mp(after)) })
  return changes
}

// the cost snapshots of an order's lines, to keep them for lines that do not change (see planLines)
export function costsOf(items) {
  const m = new Map()
  for (const l of items || []) {
    if (isGiftLine(l)) continue
    const k = lineKey(l)
    if (m.has(k)) continue
    m.set(k, { cost: Number(l.cost) || 0, addons: new Map((l.addons || []).map((a) => [String(a.addon), Number(a.cost) || 0])) })
  }
  return m
}
