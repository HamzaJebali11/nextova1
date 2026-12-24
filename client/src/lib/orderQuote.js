// "Register an order": the automatic price of a basket with the STOREFRONT rules, for the live display.
// Every rule comes from lib/pricing.js (byte-identical to the server's utils/pricing.js, which recalculates everything
// when you save): product packs shared by the lines of a product, an option with its own price priced alone with ITS
// OWN bundles (none = its price × quantity), paid add-ons at their price (never discounted), free gifts, delivery free
// from the threshold. Only the texts are made here.
import { priceFor, packPlan, priceSource, priceRows, giftPieces, deliveryFeeFor, cleanPacks, isBundleOnly } from './pricing.js'

const r2 = (n) => Math.round(n * 100) / 100
const qar = (n) => `QAR ${Number.isInteger(n) ? n : r2(n).toFixed(2)}`
const pieces = (n) => `${n} ${n === 1 ? 'piece' : 'pieces'}`

// "3 pieces = 3-pack QAR 80 (QAR 26.67 each)" / "4 pieces = 3-pack + 1 piece = QAR 110" / "2 pieces × QAR 30 = QAR 60"
export function breakdownText(n, base, packs = []) {
  const total = priceFor(n, base, packs)
  const plan = packPlan(n, base, packs)
  const offers = cleanPacks(packs)
  if (!offers.length || !plan || (plan.length === 1 && plan[0].size === 1)) {
    if (!plan && offers.length) return `${pieces(n)} = ${qar(total)} (the best price for ${n})`
    return `${pieces(n)} × ${qar(base)} = ${qar(total)}`
  }
  const parts = plan.map((x) => (x.size === 1 ? pieces(x.count) : `${x.count > 1 ? `${x.count} × ` : ''}${x.size}-pack`))
  if (plan.length === 1 && plan[0].count === 1) return `${pieces(n)} = ${parts[0]} ${qar(total)} (${qar(total / n)} each)`
  return `${pieces(n)} = ${parts.join(' + ')} = ${qar(total)}`
}

// bundle-only products: '2 × bundle "3 locks + 1 lock" = QAR 160, 8 pieces'
export function bundleBreakdown(b, count) {
  const name = (b.desc?.en || b.badge?.en || '').trim() || `${b.qty}-bundle`
  return `${count} × bundle "${name}" = ${qar(r2(b.price * count))}, ${pieces(b.pieces * count)}`
}

// items: [{ productId, variantName, qty, bundle?, addons: { id: { qty } }, override: number | null }]
// (bundle-only products: qty = the number of bundles, bundle = the bundle size; the line has no price without one)
// products: the admin product list; settings: { deliveryFee, freeDeliveryThreshold }
// areaFee: the fee of the order's area (lib/areas.js areaFeeOf); missing = the store's delivery fee
export function quoteOrder(items, products, settings = {}, { discount = 0, totalOverride = null, areaFee } = {}) {
  const byId = new Map(products.map((p) => [String(p._id), p]))
  const rows = items.map((it) => {
    const product = byId.get(String(it.productId))
    const qty = Math.floor(Number(it.qty))
    if (!product || !(qty >= 1)) return null
    const variant = product.variants?.length ? product.variants.find((v) => v.name === it.variantName) || null : null
    const src = { ...priceSource(product, variant, it.bundle), qty }
    if (isBundleOnly(product) && !src.bundle) return null // choose a bundle first
    return { it, product, variant, qty, src }
  })
  const ok = rows.filter(Boolean)
  const priced = priceRows(ok.map((r) => r.src))
  const allQty = {}
  // pieces (bundle lines: pieces included × bundles): free gifts follow pieces
  for (const r of ok) allQty[String(r.product._id)] = (allQty[String(r.product._id)] || 0) + r.qty * (r.src.bundle ? r.src.bundle.pieces : 1)

  const lines = rows.map((r) => {
    if (!r) return null
    const x = priced[ok.indexOf(r)]
    const { product: p, qty, src } = r
    const override = r.it.override === null || r.it.override === undefined || r.it.override === '' ? null : Number(r.it.override)
    const sharedWith = ok.filter((y) => y !== r && y.src.group === src.group).length
    const addons = Object.entries(r.it.addons || {}).map(([id, a]) => {
      const def = (p.addons || []).find((d) => String(d._id) === id)
      return def ? { id, name: def.name?.en, price: Number(def.price) || 0, qty: Math.max(1, Math.round(Number(a.qty) || 1)) } : null
    }).filter(Boolean)
    return {
      auto: x.auto, unit: x.unit, exact: x.unit * qty, final: override ?? x.auto, override, pooled: src.pooled,
      breakdown: src.bundle ? bundleBreakdown(src.bundle, qty) : breakdownText(x.groupQty, src.base, src.packs), saving: x.saving, sharedWith,
      ...(src.bundle ? { bundle: src.bundle, pieces: src.bundle.pieces * qty } : {}),
      addons, addonsTotal: r2(addons.reduce((s, a) => s + a.price * a.qty, 0)),
    }
  })

  // free gifts (the storefront rule, lib/pricing.js giftPieces)
  const gifts = [...giftPieces(allQty, (id) => byId.get(id)?.freeGift)]
    .map(([id, qty]) => ({ id, name: byId.get(id)?.name?.en || 'Gift product', qty }))

  const done = lines.filter(Boolean)
  const addonsTotal = r2(done.reduce((s, l) => s + l.addonsTotal, 0))
  // lines priced automatically count exactly (unit × pieces, rounded once, as the server); lines typed by hand as typed
  const subtotal = r2(done.reduce((s, l) => s + (l.override ?? l.exact), 0))
  const autoSubtotal = r2(done.reduce((s, l) => s + l.exact, 0))
  const disc = Math.min(Math.max(0, Number(discount) || 0), subtotal)
  const autoDisc = Math.min(Math.max(0, Number(discount) || 0), autoSubtotal)
  const deliveryFee = deliveryFeeFor(settings, r2(subtotal - disc), addonsTotal, areaFee)
  const autoTotal = r2(autoSubtotal - autoDisc + addonsTotal + deliveryFeeFor(settings, r2(autoSubtotal - autoDisc), addonsTotal, areaFee))
  const calculated = r2(subtotal - disc + addonsTotal + deliveryFee)
  const over = totalOverride === null || totalOverride === undefined || totalOverride === '' ? null : Number(totalOverride)
  return {
    lines, gifts, subtotal, addonsTotal, discount: disc, deliveryFee, freeFrom: Number(settings.freeDeliveryThreshold) || 0,
    calculated, autoTotal, total: over ?? calculated, manual: over !== null || done.some((l) => l.override !== null),
  }
}

// a price typed by hand: a number, 0 or more, at most 2 decimals, at most QAR 100,000 ('' = not set)
export function overrideProblem(v) {
  if (v === '' || v === null || v === undefined) return ''
  const s = String(v).trim()
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return 'Enter a price of 0 or more, with at most 2 decimals.'
  if (Number(s) > 100000) return 'At most QAR 100,000.'
  return ''
}
