// ORDER PRICING shared by the storefront order (modules/orders/order.routes.js) and "Register an order"
// (modules/orders/manual.routes.js). Every rule lives in utils/pricing.js (identical to client/src/lib/pricing.js, which
// the shop, the cart, the "Register an order" page and the Planner use): pack prices (priceFor), lines of the same
// product share the product packs, an option with its own price is priced alone with ITS OWN packs (none = its price ×
// quantity), free gifts, and the delivery fee with the free-delivery threshold. Nothing here keeps its own copy.
import { ownPriced, priceSource, priceRows, packUsedText, giftPieces, deliveryFeeFor } from './pricing.js'

export { deliveryFeeFor }

// an option with its own price is not pooled with the other lines of its product
export const isPooled = (variant) => !ownPriced(variant)

// rows: [{ product, variant, qty }] -> one result per row:
// { unit (exact), auto (line total, fils), pack ("3-pack + 1 piece" | undefined), groupQty, pooled, base }
export function priceOrderRows(rows) {
  const src = rows.map((r) => ({ ...priceSource(r.product, r.variant), qty: r.qty }))
  return priceRows(src).map((x, i) => {
    const s = src[i]
    const used = packUsedText(x.groupQty, s.base, s.packs)
    return {
      ...x, pooled: s.pooled, base: s.base,
      // the pack(s) of the whole group; lines of the same product sharing a pack say so
      pack: used && x.groupQty !== s.qty ? `${used} (${x.groupQty} pieces together)` : used,
    }
  })
}

// free gifts for buying a product: allQty = { productId: all pieces of it in the order } -> Map(gift id -> qty)
export const giftQuantities = (allQty, byId) => giftPieces(allQty, (id) => byId.get(id)?.freeGift)
