// Bundle-only products (display helpers; prices are decided by lib/pricing.js and checked again by the server).
// A bundle: { qty (pack size shown), pieces (pieces included), price (one bundle), desc { en, ar }, badge { en, ar } }.
import { bundlesFor } from './pricing'
import { isOn } from './options'

// Texts are always rendered as React text (never as HTML), so a description can never inject markup.

// the bundle's name: your description, else its label, else "3-bundle"
export function bundleName(b, pick, t) {
  if (!b) return ''
  return (pick(b.desc) || '').trim() || (pick(b.badge) || pick(b.label) || '').trim() || t('bundleOf').replace('{n}', b.qty)
}

// "4 pieces" / "1 piece"
export const piecesText = (n, t) => (Number(n) === 1 ? t('bundlePiece') : t('bundlePieces').replace('{n}', n))

// under the product name in the cart / checkout / order sent: "3 locks + 1 lock × 2 · 8 pieces"
export function bundleLineText(line, pick, t) {
  const b = line?.bundle
  if (!b) return ''
  const count = Number(line.count ?? line.qty) || 1
  return `${bundleName(b, pick, t)} × ${count} · ${piecesText((Number(b.pieces) || b.qty) * count, t)}`
}

// stock that one option (or the product without options) can give
export const stockOf = (product, variant) => Number(variant ? variant.stock : product.stock) || 0

// PRESELECTED BUNDLE (like "Preselected when a visitor opens the page" of the pack offers). The size wanted: the
// option's own (when set; 0 = first available), else the product's (0 = first available), else (older products) the
// pack preselection defaultQty, exactly as before. Display only: the server prices the order from the real bundle.
export function presetSize(product, variant) {
  if (variant && Number.isInteger(variant.presetBundle)) return variant.presetBundle
  if (Number.isInteger(product?.presetBundle)) return product.presetBundle
  return Number(product?.defaultQty) || 0
}
// the bundle shown as chosen: the wanted size when it exists and is in stock, else the first one in stock; never an
// out-of-stock bundle (none in stock = null: the page shows its sold-out state)
export const pickBundle = (list, size, stock) =>
  list.find((b) => b.qty === Number(size) && b.pieces <= stock) || list.find((b) => b.pieces <= stock) || null

// can this option be sold at all: switched on and enough stock for its smallest bundle
export function optionSellable(product, variant) {
  if (variant && !isOn(variant)) return false
  const list = bundlesFor(product, variant)
  return list.some((b) => b.pieces <= stockOf(product, variant))
}

