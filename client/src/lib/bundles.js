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

// can this option be sold at all: switched on and enough stock for its smallest bundle
export function optionSellable(product, variant) {
  if (variant && !isOn(variant)) return false
  const list = bundlesFor(product, variant)
  return list.some((b) => b.pieces <= stockOf(product, variant))
}

