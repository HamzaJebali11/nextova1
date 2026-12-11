// ======================================================================================================
// PACK PRICES. This block is IDENTICAL in client/src/lib/pricing.js and server/src/utils/pricing.js
// (the server's numbers are the ones that count; the shop shows the same numbers). A test checks that it stays so.
// ======================================================================================================

// the packs that really price something: a whole quantity of 2 or more and a total price of 0 or more (as numbers)
export function cleanPacks(packs) {
  return (Array.isArray(packs) ? packs : [])
    .map((p) => ({ qty: Number(p?.qty), price: Number(p?.price) }))
    .filter((p) => Number.isInteger(p.qty) && p.qty > 1 && Number.isFinite(p.price) && p.price >= 0)
}

// Cheapest way to buy exactly `qty` units: single units at `base`, or any mix of pack offers.
// packs: [{ qty, price }] where price is the TOTAL for that many units.
export function bestTotal(qty, base, packs = []) {
  const offers = cleanPacks(packs)
  const dp = [0]
  for (let n = 1; n <= qty; n++) {
    let best = dp[n - 1] + base
    for (const p of offers) {
      if (p.qty <= n) best = Math.min(best, dp[n - p.qty] + p.price)
    }
    dp[n] = best
  }
  return Math.round(dp[qty] * 100) / 100
}

// the most pieces of one product in one order line (a technical ceiling; the shop's own limit is the
// "Maximum pieces per order" setting, and the stock)
export const MAX_LINE = 100

// Price of `qty` pieces (Step 45). Up to the largest pack: exactly bestTotal (unchanged). Above the largest
// pack: never more than the price of buying MORE pieces (more pieces may never cost less than fewer), so
// price(qty) = the cheapest exact price of any quantity from qty up to MAX_LINE. With usual packs (a bigger
// pack is never cheaper in total than a smaller quantity) this is simply bestTotal.
export function priceFor(qty, base, packs = []) {
  const n = Math.max(0, Math.floor(Number(qty) || 0))
  const offers = cleanPacks(packs)
  const largest = offers.reduce((m, p) => Math.max(m, p.qty), 1)
  if (n <= largest) return bestTotal(n, base, offers)
  const top = Math.max(n, MAX_LINE)
  let best = bestTotal(top, base, offers)
  for (let m = top - 1; m >= n; m--) best = Math.min(best, bestTotal(m, base, offers))
  return best
}

// How `qty` pieces are made of packs, for display: [{ size, count }] (largest pack first; size 1 = single
// pieces), or null when the price of `qty` comes from a larger quantity (unusual pack prices).
export function packPlan(qty, base, packs = []) {
  const n = Math.max(0, Math.floor(Number(qty) || 0))
  const offers = cleanPacks(packs)
  if (priceFor(n, base, offers) !== bestTotal(n, base, offers)) return null
  const dp = [0], from = [0]
  for (let k = 1; k <= n; k++) {
    let best = dp[k - 1] + base, size = 1
    for (const p of offers) {
      if (p.qty <= k && dp[k - p.qty] + p.price < best) { best = dp[k - p.qty] + p.price; size = p.qty }
    }
    dp[k] = best
    from[k] = size
  }
  const count = {}
  for (let k = n; k > 0; k -= from[k]) count[from[k]] = (count[from[k]] || 0) + 1
  return Object.entries(count).map(([size, c]) => ({ size: Number(size), count: c })).sort((a, b) => b.size - a.size)
}

// ------------------------------------------------------------------------------------------------------
// OPTION BUNDLES: ONE rule for the shop, the cart, the storefront order, "Register an order" and the Planner.
// ------------------------------------------------------------------------------------------------------
const round2 = (n) => Math.round(n * 100) / 100

// an option (variant / combination) with its OWN price is sold at that price with ITS OWN packs only (none = its
// price × quantity). The product packs are priced for the product price, so they never apply to it.
export const ownPriced = (variant) => !!variant && Number(variant.price) > 0

// what a line is priced from. Lines with the same `group` share their packs (1 red + 2 blue = the 3-pack when the
// options use the product price, as before); an option with its own price is a group of its own.
export function priceSource(product, variant) {
  if (ownPriced(variant)) {
    return { group: `${product?._id}|${variant.name}`, base: Number(variant.price), packs: cleanPacks(variant.packs), pooled: false }
  }
  return { group: String(product?._id), base: Number(product?.price) || 0, packs: cleanPacks(product?.packs), pooled: true }
}

// prices of a list of lines. rows: [{ group, base, packs, qty }] -> one result per row:
// unit = the group's cheapest total ÷ the group's pieces (every piece of a group costs the same, as before),
// auto = this line's total rounded to the fils, groupQty / groupTotal = the whole group, saving = against base × pieces
export function priceRows(rows) {
  const qty = new Map(), first = new Map()
  for (const r of rows) {
    qty.set(r.group, (qty.get(r.group) || 0) + r.qty)
    if (!first.has(r.group)) first.set(r.group, r)
  }
  const total = new Map()
  for (const [g, n] of qty) total.set(g, priceFor(n, first.get(g).base, first.get(g).packs))
  return rows.map((r) => {
    const n = qty.get(r.group), t = total.get(r.group), f = first.get(r.group)
    const unit = n > 0 ? t / n : f.base
    return { unit, auto: round2(unit * r.qty), groupQty: n, groupTotal: t, saving: Math.max(0, round2(f.base * n - t)) }
  })
}

// the packs used for `qty` pieces, as saved on an order line: "3-pack", "2 × 3-pack + 1 piece" (undefined: no pack)
export function packUsedText(qty, base, packs) {
  const plan = packPlan(qty, base, packs)
  if (!plan || !plan.some((x) => x.size > 1)) return undefined
  return plan.map((x) => (x.size === 1 ? `${x.count} ${x.count === 1 ? 'piece' : 'pieces'}` : `${x.count > 1 ? `${x.count} × ` : ''}${x.size}-pack`)).join(' + ')
}

// free gift pieces: every minQty pieces of a product (all its lines together) give qty pieces of its gift product.
// allQty: { productId: pieces }; giftOf(id) = that product's freeGift. Returns Map(gift product id -> pieces).
export function giftPieces(allQty, giftOf) {
  const gifts = new Map()
  for (const [id, q] of Object.entries(allQty)) {
    const g = giftOf(id)
    if (g?.enabled && g.product && String(g.product) !== id) {
      const times = Math.floor(q / (g.minQty || 1))
      if (times > 0) gifts.set(String(g.product), (gifts.get(String(g.product)) || 0) + times * (g.qty || 1))
    }
  }
  return gifts
}

// delivery fee: free from the threshold (after the discount, add-ons included), else the store's fee
export function deliveryFeeFor(settings, afterDiscount, addonsTotal) {
  const freeFrom = Number(settings?.freeDeliveryThreshold) || 0
  return freeFrom > 0 && round2(afterDiscount + addonsTotal) >= freeFrom ? 0 : Number(settings?.deliveryFee) || 0
}

// the bundles of ONE option, checked the same way in the product form and on the server. Returns '' or a message.
// unit = the option's own price. packs: [{ qty, price, badge?: { en, ar }, allowHigher?: true }]
export const MAX_OPTION_PACKS = 10
export const MAX_PACK_PRICE = 100000
const PACK_KEYS = ['qty', 'price', 'badge', 'allowHigher']
const isPlain = (o) => !!o && typeof o === 'object' && !Array.isArray(o)
export function optionPacksProblem(name, unit, packs) {
  if (packs === undefined || packs === null) return ''
  const who = `Bundles of "${String(name).slice(0, 60)}"`
  if (!Array.isArray(packs)) return `${who}: not a list.`
  if (!packs.length) return ''
  if (!(Number(unit) > 0)) return `${who}: give this option its own price first (bundles are priced for the option's own price).`
  if (packs.length > MAX_OPTION_PACKS) return `${who}: at most ${MAX_OPTION_PACKS} bundles per option.`
  const seen = new Set()
  for (const p of packs) {
    if (!isPlain(p) || Object.keys(p).some((k) => !PACK_KEYS.includes(k))) return `${who}: a bundle is not valid.`
    const { qty, price } = p
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 2 || qty > MAX_LINE) {
      return `${who}: the quantity must be a whole number from 2 to ${MAX_LINE} (1 piece = the option's price).`
    }
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || price > MAX_PACK_PRICE
      || Math.abs(Math.round(price * 100) - price * 100) > 1e-6) {
      return `${who}: the price of ${qty} pieces must be 0 or more, at most QAR ${MAX_PACK_PRICE}, with at most 2 decimals.`
    }
    if (seen.has(qty)) return `${who}: the quantity ${qty} is there twice.`
    seen.add(qty)
    if (p.badge !== undefined && p.badge !== null && (!isPlain(p.badge) || Object.keys(p.badge).some((k) => !['en', 'ar'].includes(k))
      || Object.values(p.badge).some((v) => v !== undefined && v !== null && (typeof v !== 'string' || v.length > 40)))) {
      return `${who}: the label of ${qty} pieces must be text of at most 40 characters.`
    }
    if (p.allowHigher !== undefined && typeof p.allowHigher !== 'boolean') return `${who}: a bundle is not valid.`
    if (price > round2(qty * Number(unit)) && p.allowHigher !== true) {
      return `${who}: ${qty} pieces at QAR ${price} costs more than ${qty} × QAR ${Number(unit)} = QAR ${round2(qty * Number(unit))}. Lower it, or tick "allow a higher price".`
    }
  }
  return ''
}

// ======================================================================================================
// (client only below)
// ======================================================================================================

// Prices a whole list of cart lines (cart or product page) with the shared rule above (priceRows).
// Lines of the SAME product share the product packs, so 1 red + 1 blue counts as 2 for "2 packs".
// A line with poolable === false (an option with its own price) is priced alone with ITS OWN packs (line.packs;
// none = its price × quantity). The first line of a product also carries giftQty (free gift units of the whole product).
export function repriceCart(items) {
  const rows = items.map((i) => ({
    group: i.poolable === false ? `${i.productId}|${i.variantName || ''}` : String(i.productId),
    base: Number(i.base ?? i.price) || 0, packs: i.packs || [], qty: i.qty,
  }))
  const priced = priceRows(rows)
  const total = {}
  for (const i of items) total[i.productId] = (total[i.productId] || 0) + i.qty
  const seen = new Set()
  return items.map((i, k) => {
    const base = i.base ?? i.price
    let giftQty = 0
    if (i.gift && !seen.has(i.productId)) {
      seen.add(i.productId)
      giftQty = Math.floor(total[i.productId] / (i.gift.minQty || 1)) * (i.gift.qty || 1)
    }
    return { ...i, base, price: priced[k].unit, giftQty }
  })
}

// how many free gift units a single cart item earns (older carts)
export const giftCount = (item) =>
  item?.gift ? Math.floor(item.qty / (item.gift.minQty || 1)) * (item.gift.qty || 1) : 0

export function packLabel(n, lang) {
  if (lang === 'ar') {
    if (n === 1) return 'عبوة واحدة'
    if (n === 2) return 'عبوتان'
    if (n <= 10) return `${n} عبوات`
    return `${n} عبوة`
  }
  return `${n} ${n === 1 ? 'pack' : 'packs'}`
}

// the most pieces of one cart line the + buttons allow: "Maximum pieces per order" (Settings; 0 = MAX_LINE).
// (The server checks it again, per product, and the stock.)
export const cartMax = (settings) => {
  const n = Number(settings?.maxPerOrder ?? 10)
  return n > 0 ? Math.min(n, MAX_LINE) : MAX_LINE
}
