// ORDER PRICING shared by the storefront order (modules/orders/order.routes.js) and "Register an order"
// (modules/orders/manual.routes.js). Every rule lives in utils/pricing.js (identical to client/src/lib/pricing.js, which
// the shop, the cart, the "Register an order" page and the Planner use): pack prices (priceFor), lines of the same
// product share the product packs, an option with its own price is priced alone with ITS OWN packs (none = its price ×
// quantity), free gifts, and the delivery fee with the free-delivery threshold. Nothing here keeps its own copy.
import {
  ownPriced, priceSource, priceRows, packUsedText, giftPieces, deliveryFeeFor, isBundleOnly, cleanPacks,
  orderQtyProblem, pieceLimit, bundleLimit,
} from './pricing.js'

export { deliveryFeeFor }

// an option with its own price is not pooled with the other lines of its product
export const isPooled = (variant) => !ownPriced(variant)

// rows: [{ product, variant, qty, bundle? }] -> one result per row:
// { unit (exact), auto (line total, fils), pack ("3-pack + 1 piece" | undefined), groupQty, pooled, base }
// Bundle-only products: qty = the NUMBER OF BUNDLES and bundle = the size chosen; the result also has
// bundle (the product's bundle), pieces (pieces included × bundles) and perPiece (bundle price ÷ pieces, exact).
export function priceOrderRows(rows) {
  const src = rows.map((r) => ({ ...priceSource(r.product, r.variant, r.bundle), qty: r.qty }))
  return priceRows(src).map((x, i) => {
    const s = src[i]
    if (s.bundle) return { ...x, pooled: false, base: s.base, bundle: s.bundle, pieces: s.bundle.pieces * s.qty, perPiece: s.bundle.price / s.bundle.pieces }
    const used = packUsedText(x.groupQty, s.base, s.packs)
    return {
      ...x, pooled: s.pooled, base: s.base,
      // the pack(s) of the whole group; lines of the same product sharing a pack say so
      pack: used && x.groupQty !== s.qty ? `${used} (${x.groupQty} pieces together)` : used,
    }
  })
}

// the anti-spam quantity rule (utils/pricing.js orderQtyProblem) over the lines of a storefront order, from the DATABASE
// product (the packs that really exist for that product / option; what the browser says is ignored).
// rows: [{ product, variant, qty, bundle? }]. null = allowed, else { product, code, limit, cap }
export function qtyRuleProblem(rows, settings, byId) {
  const lines = rows.map((r) => {
    const src = priceSource(r.product, r.variant, r.bundle)
    return { product: String(r.product._id), group: src.group, qty: r.qty, sizes: cleanPacks(src.packs).map((p) => p.qty), bundle: !!src.bundle }
  })
  return orderQtyProblem(lines, pieceLimit(settings), (id) => bundleLimit(settings, byId.get(id)))
}

// free gifts for buying a product: allQty = { productId: all pieces of it in the order } -> Map(gift id -> qty)
export const giftQuantities = (allQty, byId) => giftPieces(allQty, (id) => byId.get(id)?.freeGift)

// pieces of each product in an order (free gifts, the per-order limit): bundle rows count pieces included × bundles
export const piecesOfRow = (r, priced) => (priced?.bundle ? priced.pieces : r.qty)

// the snapshot saved on an order line for a bundle (never recalculated from today's product)
export function bundleSnapshot(b, count) {
  const txt = (o) => (o && (o.en || o.ar) ? { en: o.en || undefined, ar: o.ar || undefined } : undefined)
  return { qty: b.qty, pieces: b.pieces, count, price: b.price, label: txt(b.badge), desc: txt(b.desc) }
}
export { isBundleOnly }
