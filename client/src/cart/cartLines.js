// Cart lines: merging, and the anti-spam quantity rule over the whole cart (lib/pricing.js orderQtyProblem, the SAME
// rule the server checks again on the database product). Plain functions, so the cart, the product page and the tests
// use one copy.
import { MAX_LINE, bundleLimit, cleanPacks, orderQtyProblem, pieceLimit, stepQty } from '../lib/pricing'
import { mergeChoices } from '../lib/addons'

// the cart line key: product + option (+ the bundle size for bundle-only products: each bundle is its own line)
export const lineKey = (line) => `${line.productId}|${line.variantName || ''}${line.bundle ? `|b${line.bundle.qty}` : ''}`

// adds lines (each with its own qty); the same product + variant (+ bundle) becomes one line. Not priced here.
export function mergeLines(prev, lines) {
  let next = [...prev]
  for (const line of lines) {
    const key = lineKey(line)
    const found = next.find((i) => i.key === key)
    if (found) {
      next = next.map((i) => {
        if (i.key !== key) return i
        const merged = { ...i, ...line, key, qty: Math.min(MAX_LINE, i.qty + line.qty) }
        // paid add-ons (with / without): the latest choice wins, the same add-on adds up
        // (lines without add-ons stay exactly as before)
        if (i.addons || line.addons || i.declined || line.declined) {
          const c = mergeChoices(i, line)
          delete merged.addons
          delete merged.declined
          if (c.addons) merged.addons = c.addons
          if (c.declined) merged.declined = c.declined
        }
        return merged
      })
    } else {
      next.push({ ...line, key, qty: Math.min(MAX_LINE, line.qty) })
    }
  }
  return next
}

// the price group of a cart line, exactly as repriceCart (lib/pricing.js) groups it
const groupOf = (i) => (i.bundle ? `${i.productId}|${i.variantName || ''}|b${i.bundle.qty}`
  : i.poolable === false ? `${i.productId}|${i.variantName || ''}` : String(i.productId))

// the quantity rule over cart lines. null = allowed, else { product, code: 'pieces' | 'bundles', limit, cap }.
// The bundle limit of a product: its own number saved on its lines (maxBundles), else the store's (older lines: the store's).
export function cartProblem(items, settings) {
  const lines = items.map((i) => ({
    product: String(i.productId), group: groupOf(i), qty: Number(i.qty) || 0,
    sizes: i.bundle ? [] : cleanPacks(i.packs).map((p) => p.qty), bundle: !!i.bundle,
  }))
  const capOf = (id) => bundleLimit(settings, { maxBundles: items.find((i) => String(i.productId) === id && i.maxBundles)?.maxBundles })
  return orderQtyProblem(lines, pieceLimit(settings), capOf)
}

// the cart steppers: the next quantity of line `key` (+1 only when allowed, − = the nearest allowed below) and
// whether + is blocked by the rule (then the limit message shows)
export function lineStep(items, key, settings) {
  const ok = (q) => !cartProblem(items.map((i) => (i.key === key ? { ...i, qty: q } : i)), settings)
  const step = (value, dir) => stepQty(value, dir, ok)
  const line = items.find((i) => i.key === key)
  const blocked = !!line && step(line.qty, 1) === line.qty
  // what blocks it: the same rule with one more piece (bundle lines: "bundles", else the pieces limit or a pack count)
  const why = blocked && line ? cartProblem(items.map((i) => (i.key === key ? { ...i, qty: line.qty + 1 } : i)), settings) : null
  return { step, blocked, why }
}
