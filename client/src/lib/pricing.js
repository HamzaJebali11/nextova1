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
// size = the bundle chosen (bundle-only products only, see below): that bundle is a group of its own, priced as
// bundle price × number of bundles (no pack mix, no single pieces).
export function priceSource(product, variant, size) {
  if (isBundleOnly(product)) {
    const bundle = bundleFor(product, variant, size)
    return { group: `${product?._id}|${variant?.name || ''}|b${Number(size)}`, base: bundle ? bundle.price : 0, packs: [], pooled: false, bundle }
  }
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

// delivery fee: free from the threshold (after the discount, add-ons included), else the store's fee, or the fee of the
// customer's area when one is given (areaFee: Settings › Delivery areas, decided by the server; missing = the store's fee)
export function deliveryFeeFor(settings, afterDiscount, addonsTotal, areaFee) {
  const freeFrom = Number(settings?.freeDeliveryThreshold) || 0
  if (freeFrom > 0 && round2(afterDiscount + addonsTotal) >= freeFrom) return 0
  return typeof areaFee === 'number' && Number.isFinite(areaFee) && areaFee >= 0 ? areaFee : Number(settings?.deliveryFee) || 0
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
// ------------------------------------------------------------------------------------------------------
// BUNDLE-ONLY PRODUCTS (no single-piece price). The customer picks ONE bundle (of one option) and a number of bundles:
// price = bundle price × number of bundles. Each bundle: qty = the pack size the customer sees, pieces = the pieces that
// really leave the stock ("3 + 1" = qty 3, pieces 4; empty = qty), desc = your text ("3 locks + 1 lock", en / ar).
// Stock, cost and the sold counters use pieces × number of bundles. Older products have no bundleOnly field: unchanged.
// ------------------------------------------------------------------------------------------------------
export const isBundleOnly = (product) => product?.bundleOnly === true
export const MAX_BUNDLE_DESC = 120
const wholeIn = (n, lo, hi) => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi
export const piecesIn = (pack) => (wholeIn(pack?.pieces, 1, MAX_LINE) ? pack.pieces : Number(pack?.qty))

// the bundles on sale for one option: the option's own bundles when it has some, else the product bundles (by size)
export function bundlesFor(product, variant) {
  if (!isBundleOnly(product)) return []
  const own = variant && Array.isArray(variant.packs) && variant.packs.length ? variant.packs : product?.packs
  return (Array.isArray(own) ? own : [])
    .map((p) => ({ qty: Number(p?.qty), price: Number(p?.price), pieces: piecesIn(p), badge: p?.badge, desc: p?.desc }))
    .filter((p) => Number.isInteger(p.qty) && p.qty >= 1 && Number.isFinite(p.price) && p.price > 0 && Number.isInteger(p.pieces) && p.pieces >= 1)
    .sort((a, b) => a.qty - b.qty)
}
export const bundleFor = (product, variant, size) => bundlesFor(product, variant).find((b) => b.qty === Number(size)) || null

// the cheapest bundle of the product over its switched-on options ("From QAR X"); 0 = none
export function cheapestBundle(product) {
  const vs = Array.isArray(product?.variants) && product.variants.length ? product.variants.filter((v) => v?.enabled !== false) : [null]
  let min = 0
  for (const v of vs) for (const b of bundlesFor(product, v)) if (!min || b.price < min) min = b.price
  return min
}

// what one bundle line costs and weighs: total price, pieces, price per piece (exact)
export function bundleLine(bundle, count) {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  return { total: round2(bundle.price * n), pieces: bundle.pieces * n, perPiece: bundle.price / bundle.pieces }
}

// the bundles of a bundle-only product (product list, or one option's own list), checked the same way in the product
// form and on the server. Returns '' or a message. Prices are TOTALS for the whole bundle (more than 0).
const BUNDLE_KEYS = ['qty', 'price', 'badge', 'desc', 'pieces', 'allowHigher', '_id']
const textPair = (o, max) => o === undefined || o === null || (isPlain(o) && Object.keys(o).every((k) => ['en', 'ar'].includes(k))
  && Object.values(o).every((v) => v === undefined || v === null || (typeof v === 'string' && v.length <= max)))
export function bundlesProblem(name, packs) {
  const who = name ? `Bundles of "${String(name).slice(0, 60)}"` : 'Bundles'
  if (packs === undefined || packs === null) return ''
  if (!Array.isArray(packs)) return `${who}: not a list.`
  if (packs.length > MAX_OPTION_PACKS) return `${who}: at most ${MAX_OPTION_PACKS} bundles.`
  const seen = new Set()
  for (const p of packs) {
    if (!isPlain(p) || Object.keys(p).some((k) => !BUNDLE_KEYS.includes(k))) return `${who}: a bundle is not valid.`
    if (!wholeIn(p.qty, 1, MAX_LINE)) return `${who}: the bundle quantity must be a whole number from 1 to ${MAX_LINE}.`
    if (typeof p.price !== 'number' || !Number.isFinite(p.price) || p.price <= 0 || p.price > MAX_PACK_PRICE
      || Math.abs(Math.round(p.price * 100) - p.price * 100) > 1e-6) {
      return `${who}: the price of the ${p.qty}-bundle must be more than 0, at most QAR ${MAX_PACK_PRICE}, with at most 2 decimals.`
    }
    if (p.pieces !== undefined && p.pieces !== null && !wholeIn(p.pieces, 1, MAX_LINE)) {
      return `${who}: "pieces included" of the ${p.qty}-bundle must be a whole number from 1 to ${MAX_LINE}.`
    }
    if (seen.has(p.qty)) return `${who}: the quantity ${p.qty} is there twice (each bundle needs its own quantity).`
    seen.add(p.qty)
    if (!textPair(p.badge, 40)) return `${who}: the label of the ${p.qty}-bundle must be text of at most 40 characters.`
    if (!textPair(p.desc, MAX_BUNDLE_DESC)) return `${who}: the description of the ${p.qty}-bundle must be text of at most ${MAX_BUNDLE_DESC} characters.`
    if (p.allowHigher !== undefined && typeof p.allowHigher !== 'boolean') return `${who}: a bundle is not valid.`
  }
  return ''
}

// a bundle-only product: every switched-on option (or the product itself) must have at least one bundle
export function bundleOnlyProblem(product) {
  const bad = bundlesProblem('', product?.packs)
  if (bad) return bad
  for (const v of product?.variants || []) {
    const b = bundlesProblem(v?.name, v?.packs)
    if (b) return b
  }
  const vs = (product?.variants || []).filter((v) => v?.enabled !== false)
  if (!vs.length) return bundlesFor(product, null).length ? '' : 'Sold in bundles only: add at least one bundle.'
  const without = vs.find((v) => !bundlesFor(product, v).length)
  return without ? `Sold in bundles only: "${String(without.name).slice(0, 60)}" has no bundle (add product bundles or its own).` : ''
}

// ------------------------------------------------------------------------------------------------------
// QUANTITY LIMIT (anti-spam): ONE rule for the product page, the cart, the checkout and the server.
// "Maximum pieces per order" (Settings) limits the pieces a customer BUILDS himself (loose pieces with +), per product
// (all its options together), as before. The packs / bundles YOU defined are always allowed, even above that limit: a
// quantity is allowed when it is within the limit OR made only of your whole packs (any mix), at most "Maximum bundles
// of the same pack per order" of each pack (Settings, or the product's own number). Bundle-only products: the number of
// each bundle is limited by that number only. Admin "Register / Edit an order" is not limited (ADMIN_MAX_QTY only).
// ------------------------------------------------------------------------------------------------------
export const DEFAULT_MAX_BUNDLES = 3
export const MAX_BUNDLES = 20
export const ADMIN_MAX_QTY = 1000

// "Maximum pieces per order" (0 = no limit: only the stock); older settings without it: 10, as before
export function pieceLimit(settings) {
  const n = Number(settings?.maxPerOrder ?? 10)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX_LINE) : 0
}

// "Maximum bundles of the same pack per order": the product's own number, else the store's, else 3
export function bundleLimit(settings, product) {
  if (wholeIn(product?.maxBundles, 1, MAX_BUNDLES)) return product.maxBundles
  return wholeIn(settings?.maxBundlesPerPack, 1, MAX_BUNDLES) ? settings.maxBundlesPerPack : DEFAULT_MAX_BUNDLES
}

// can exactly `qty` pieces be made ONLY of whole packs of these sizes (2 or more), at most `cap` packs of each size?
export function packsOnly(qty, sizes, cap) {
  const n = qty
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 2) return false
  const list = [...new Set((Array.isArray(sizes) ? sizes : []).map(Number))].filter((s) => Number.isInteger(s) && s >= 2 && s <= n)
  let reach = new Set([0])
  for (const s of list) {
    const next = new Set(reach)
    for (const r of reach) for (let k = 1; k <= cap && r + k * s <= n; k++) next.add(r + k * s)
    reach = next
    if (reach.has(n)) return true
  }
  return reach.has(n)
}

// the rule for ONE product of an order. groups: [{ qty, sizes }] = its pieces per price group (sizes = the pack sizes of
// that group, [] = none); bundles: [{ count }] = its bundle lines (bundle-only products: the number of each bundle).
// '' = allowed; 'pieces' = above the pieces limit and not made only of your packs; 'bundles' = too many of one pack.
export function quantityProblem({ groups = [], bundles = [] } = {}, limit, cap) {
  for (const b of bundles) if (b.count > cap) return 'bundles'
  const list = groups.filter((g) => g.qty > 0)
  const total = list.reduce((s, g) => s + g.qty, 0)
  if (!limit || total <= limit) return ''
  if (list.every((g) => packsOnly(g.qty, g.sizes, cap))) return ''
  return list.every((g) => packsOnly(g.qty, g.sizes, g.qty)) ? 'bundles' : 'pieces'
}

// the rule over every line of an order (the cart, or the server). lines: [{ product, group, qty, sizes, bundle }]
// (a bundle line: qty = the number of bundles). capOf(product id) = its bundle limit. null = allowed, else
// { product, code: 'pieces' | 'bundles', limit, cap }
export function orderQtyProblem(lines, limit, capOf) {
  const byProduct = new Map()
  for (const l of lines) {
    const id = String(l.product)
    if (!byProduct.has(id)) byProduct.set(id, { groups: new Map(), bundles: new Map() })
    const e = byProduct.get(id)
    const map = l.bundle ? e.bundles : e.groups
    const g = map.get(l.group) || { qty: 0, count: 0, sizes: l.sizes || [] }
    g.qty += l.qty
    g.count += l.qty
    map.set(l.group, g)
  }
  for (const [id, e] of byProduct) {
    const cap = capOf(id)
    const code = quantityProblem({ groups: [...e.groups.values()], bundles: [...e.bundles.values()] }, limit, cap)
    if (code) return { product: id, code, limit, cap }
  }
  return null
}

// the quantity the + / − buttons go to: + = one more piece only when it is allowed (never a jump); − = the nearest
// allowed quantity below (from a 12-pack above a limit of 10: 10). Blocked = the same quantity.
export function stepQty(qty, dir, ok, max = MAX_LINE) {
  const n = Math.floor(Number(qty) || 0)
  if (dir > 0) return n + 1 <= max && ok(n + 1) ? n + 1 : n
  for (let q = n - 1; q >= 1; q--) if (ok(q)) return q
  return n
}

// ======================================================================================================
// (client only below)
// ======================================================================================================

// Prices a whole list of cart lines (cart or product page) with the shared rule above (priceRows).
// Lines of the SAME product share the product packs, so 1 red + 1 blue counts as 2 for "2 packs".
// A line with poolable === false (an option with its own price) is priced alone with ITS OWN packs (line.packs;
// none = its price × quantity). The first line of a product also carries giftQty (free gift units of the whole product).
// A BUNDLE line (bundle-only product: line.bundle = { qty, pieces, price, desc, badge }) is a group of its own: qty = the
// number of bundles, price = one bundle (base = the bundle price), so price × qty is the line total as for any line.
export function repriceCart(items) {
  const rows = items.map((i) => ({
    group: i.bundle ? `${i.productId}|${i.variantName || ''}|b${i.bundle.qty}`
      : i.poolable === false ? `${i.productId}|${i.variantName || ''}` : String(i.productId),
    base: Number(i.bundle ? i.bundle.price : (i.base ?? i.price)) || 0, packs: i.bundle ? [] : (i.packs || []), qty: i.qty,
  }))
  const priced = priceRows(rows)
  const total = {}
  // free gifts count PIECES (a bundle line: pieces included × number of bundles)
  for (const i of items) total[i.productId] = (total[i.productId] || 0) + i.qty * (i.bundle ? (Number(i.bundle.pieces) || 1) : 1)
  const seen = new Set()
  return items.map((i, k) => {
    const base = i.base ?? i.price
    let giftQty = 0
    if (i.gift && !seen.has(i.productId)) {
      seen.add(i.productId)
      giftQty = Math.floor(total[i.productId] / (i.gift.minQty || 1)) * (i.gift.qty || 1)
    }
    return { ...i, base: i.bundle ? i.bundle.price : base, price: priced[k].unit, giftQty }
  })
}

// how many free gift units a single cart item earns (older carts); bundle lines count pieces
export const giftCount = (item) =>
  item?.gift ? Math.floor((item.qty * (item.bundle ? (Number(item.bundle.pieces) || 1) : 1)) / (item.gift.minQty || 1)) * (item.gift.qty || 1) : 0

export function packLabel(n, lang) {
  if (lang === 'ar') {
    if (n === 1) return 'عبوة واحدة'
    if (n === 2) return 'عبوتان'
    if (n <= 10) return `${n} عبوات`
    return `${n} عبوة`
  }
  return `${n} ${n === 1 ? 'pack' : 'packs'}`
}
