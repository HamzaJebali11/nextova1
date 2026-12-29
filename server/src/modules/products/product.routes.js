import { Router } from 'express'
import mongoose from 'mongoose'
import Product from './product.model.js'
import Category from '../categories/category.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { uniqueSlug } from '../../utils/slug.js'
import { adTotalsByProduct, realCostOf, PURCHASE_FIELDS } from '../../utils/realCost.js'
import AuditLog from '../system/audit.model.js'
import Order from '../orders/order.model.js'
import Review from '../reviews/review.model.js'
import Visit from '../stats/stats.model.js'
import Settings from '../settings/settings.model.js'
import { searchProducts, invalidateSearch } from '../../utils/search.js'
import { markBestSellers, bestSellerIds, refreshBestSellers } from '../../utils/bestSellers.js'
import { optionTypesProblem, priceRange } from '../../utils/options.js'
import { httpError } from '../../utils/httpError.js'
import rateLimit from 'express-rate-limit'
import { heroProducts } from '../../utils/heroProducts.js'
import { batchReport } from '../../utils/batch.js'
import { addonsProblem } from '../../utils/addons.js'
import { optionPacksProblem, bundleOnlyProblem, bundlesProblem, cheapestBundle, MAX_BUNDLE_DESC } from '../../utils/pricing.js'
import { LISTED, REACHABLE, isListed, isReachable, visibilityChanged } from '../../utils/visibility.js'
import { attach, detach, auditDeleted, TEST_FIELDS } from '../testproducts/testProducts.js'

// the add-ons as they are saved (only the known fields; an existing add-on keeps its id, so carts keep working)
const optText = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : undefined)
const optNum = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v))
function cleanAddons(list) {
  return list.map((a) => ({
    ...(a._id && mongoose.isValidObjectId(String(a._id)) ? { _id: String(a._id) } : {}),
    name: { en: String(a.name.en).trim().slice(0, 80), ar: optText(a.name?.ar)?.slice(0, 80) },
    description: { en: optText(a.description?.en), ar: optText(a.description?.ar) },
    // up to 3 pictures (http/https only); the first is also the card picture. Older add-ons: only "image".
    ...(() => {
      const list = (Array.isArray(a.images) ? a.images : a.image ? [a.image] : [])
        .map((u) => (typeof u === 'string' ? u.trim() : '')).filter((u) => /^https?:\/\//i.test(u)).slice(0, 3)
      return list.length ? { image: list[0], images: list } : { image: undefined, images: undefined }
    })(),
    price: Number(a.price),
    cost: optNum(a.cost),
    maxQty: optNum(a.maxQty) ?? 1,
    stock: optNum(a.stock) ?? null, // null = not limited
    active: a.active !== false,
    mustChoose: a.mustChoose === true,
    position: a.position === 'before' ? 'before' : 'after',
    declineLabel: { en: optText(a.declineLabel?.en)?.slice(0, 120), ar: optText(a.declineLabel?.ar)?.slice(0, 120) },
    note: { en: optText(a.note?.en)?.slice(0, 120), ar: optText(a.note?.ar)?.slice(0, 120) },
    showNote: a.showNote === true,
  }))
}

const router = Router()

const SORTS = {
  newest: { createdAt: -1 },
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  popular: { soldCount: -1 },
  rating: { ratingAvg: -1 },
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// admin view of a product: private cost fields + the real cost per unit (base cost + ads per unit)
const PRIVATE = `${PURCHASE_FIELDS} +variants.cost +addons.cost ${TEST_FIELDS}`
async function adminView(id) {
  const [p, ads] = await Promise.all([
    Product.findById(id).select(PRIVATE).populate('category', 'name slug').lean(),
    adTotalsByProduct(),
  ])
  if (!p) return null
  const batch = (await batchReport([p._id])).rows[0]
  return { ...p, ...realCostOf(p, ads[String(p._id)] || 0), batch }
}

// public: /api/v1/products?q=lock&category=kitchen&minPrice=10&maxPrice=100&onSale=true&inStock=true&sort=price_asc&page=1&limit=12
router.get('/', asyncHandler(async (req, res) => {
  const one = (v) => (Array.isArray(v) ? v[0] : v)
  const q = one(req.query.q), category = one(req.query.category), minPrice = one(req.query.minPrice)
  const maxPrice = one(req.query.maxPrice), onSale = one(req.query.onSale), inStock = one(req.query.inStock)
  const featured = one(req.query.featured), sort = one(req.query.sort) || 'newest'
  const page = one(req.query.page) || 1, limit = one(req.query.limit) || 12
  const filter = { ...LISTED } // shop, categories, home sections: listed products only (utils/visibility.js)

  // search: names EN/AR, category, tags, SKU, Arabic letter variants and small typos (utils/search.js)
  let ranked = null
  if (q && String(q).trim()) {
    ranked = (await searchProducts(String(q))).map((r) => r.product._id)
    filter._id = { $in: ranked.slice(0, 500) }
  }
  if (category) {
    const cat = await Category.findOne({ slug: String(category) })
    if (cat) {
      const childIds = await Category.find({ parent: cat._id }).distinct('_id')
      filter.category = { $in: [cat._id, ...childIds] }
    } else {
      filter.category = { $in: [] }
    }
  }
  const price = {}
  if (minPrice !== undefined && minPrice !== '' && Number.isFinite(Number(minPrice))) price.$gte = Number(minPrice)
  if (maxPrice !== undefined && maxPrice !== '' && Number.isFinite(Number(maxPrice))) price.$lte = Number(maxPrice)
  if (Object.keys(price).length) filter.price = price
  if (onSale === 'true') filter.$expr = { $gt: ['$compareAtPrice', '$price'] }
  if (inStock === 'true') filter.stock = { $gt: 0 }
  if (featured === 'true') filter.isFeatured = true

  const p = Math.max(1, Number(page) || 1)
  const l = Math.min(48, Math.max(1, Number(limit) || 12))

  // a search with the default sort keeps the search ranking (best match and in stock first)
  if (ranked && (!one(req.query.sort) || sort === 'newest')) {
    const all = await Product.find(filter).select('-faqs -comparison -descriptionImages').populate('category', 'name slug').lean()
    const pos = new Map(ranked.map((id, i) => [String(id), i]))
    all.sort((a, b) => pos.get(String(a._id)) - pos.get(String(b._id)))
    const items = await markBestSellers(all.slice((p - 1) * l, p * l))
    return res.json({ items, total: all.length, page: p, pages: Math.ceil(all.length / l) })
  }

  const [items, total] = await Promise.all([
    Product.find(filter).select('-faqs -comparison -descriptionImages')
      .sort(SORTS[sort] || SORTS.newest).skip((p - 1) * l).limit(l)
      .populate('category', 'name slug').lean(),
    Product.countDocuments(filter),
  ])
  res.json({ items: await markBestSellers(items), total, page: p, pages: Math.ceil(total / l) })
}))

// admin: all products including hidden ones (with the private cost price)
router.get('/admin/all', protect, asyncHandler(async (req, res) => {
  const { q, lowStock, category, page = 1, limit = 20 } = req.query
  const filter = {}
  if (category === 'none') filter.category = null
  else if (category && mongoose.isValidObjectId(category)) filter.category = category
  if (q) {
    const rx = new RegExp(escapeRegex(String(q)), 'i')
    filter.$or = [{ 'name.en': rx }, { 'name.ar': rx }, { sku: rx }]
  }
  if (lowStock === 'true') filter.$expr = { $lte: ['$stock', '$lowStockAlert'] }

  const p = Math.max(1, Number(page) || 1)
  const l = Math.min(100, Math.max(1, Number(limit) || 20))
  const [items, total, ads] = await Promise.all([
    Product.find(filter).select(PRIVATE).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l)
      .populate('category', 'name slug').lean(),
    Product.countDocuments(filter),
    adTotalsByProduct(),
  ])
  const batchOf = new Map((await batchReport(items.map((x) => x._id))).rows.map((r) => [r.id, r]))
  const withCost = items.map((x) => ({ ...x, ...realCostOf(x, ads[String(x._id)] || 0), batch: batchOf.get(String(x._id)) }))
  res.json({ items: withCost, total, page: p, pages: Math.ceil(total / l) })
}))

// public: social proof for the product page, from REAL data only (never invented numbers)
//   bought: units in paid order lines of orders that are not cancelled or returned (free gifts not counted).
//           Product.soldCount is NOT used: it also counts free gifts and can be reset by scripts.
//   viewedWeek: unique visitors who opened this product page in the last 7 days (visitor counter)
//   liked: share of APPROVED reviews with 4 or 5 stars, and how many approved reviews there are
// The bar is hidden (show: false, no numbers) until `bought` reaches the minimum set in Settings (default 5).
const proofCache = new Map() // slug -> { at, data }
const QATAR = 3 * 60 * 60 * 1000
const dayKey = (ms) => new Date(ms + QATAR).toISOString().slice(0, 10)

// one product with its private fields, for the product form opened from the Dashboard ("Draft: set it to Visible...")
router.get('/admin/:id', protect, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(400).json({ message: 'Invalid product' })
  const p = await Product.findById(req.params.id).select(PRIVATE).lean()
  if (!p) return res.status(404).json({ message: 'Product not found' })
  res.set('Cache-Control', 'no-store')
  res.json(p)
}))

router.get('/:slug/proof', asyncHandler(async (req, res) => {
  const slug = String(req.params.slug).toLowerCase()
  const hit = proofCache.get(slug)
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) {
    res.set('Cache-Control', 'public, max-age=300')
    return res.json(hit.data)
  }
  const product = await Product.findOne({ slug, ...REACHABLE }).select('_id').lean()
  if (!product) return res.status(404).json({ message: 'Product not found' })

  const [bought, viewers, reviews, settings] = await Promise.all([
    Order.aggregate([
      { $match: { 'items.product': product._id, status: { $nin: ['cancelled', 'returned'] } } },
      { $unwind: '$items' },
      { $match: { 'items.product': product._id, 'items.price': { $gt: 0 } } },
      { $group: { _id: null, units: { $sum: '$items.qty' } } },
    ]),
    Visit.aggregate([
      { $match: { day: { $gte: dayKey(Date.now() - 6 * 24 * 60 * 60 * 1000) }, products: slug } },
      { $group: { _id: '$visitorId' } },
      { $count: 'n' },
    ]),
    Review.aggregate([
      { $match: { product: product._id, status: 'approved' } },
      { $group: { _id: null, total: { $sum: 1 }, good: { $sum: { $cond: [{ $gte: ['$rating', 4] }, 1, 0] } } } },
    ]),
    Settings.findOne({ key: 'main' }).select('proofMinBought').lean(),
  ])

  const units = bought[0]?.units || 0
  const min = settings?.proofMinBought || 5
  const r = reviews[0]
  const data = units >= min
    ? {
        show: true,
        bought: units,
        viewedWeek: viewers[0]?.n || 0,
        liked: r?.total ? { pct: Math.round((r.good / r.total) * 100), reviews: r.total } : null,
      }
    : { show: false }
  proofCache.set(slug, { at: Date.now(), data })
  res.set('Cache-Control', 'public, max-age=300')
  res.json(data)
}))

// public: the home page hero card products (Step 39). Only id, slug, name, picture, price, old price, saving %,
// best seller flag, rating and in-stock flag; never cost or stock numbers. Read only.
const heroLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests' } })
router.get('/hero', heroLimiter, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=60')
  res.json(await heroProducts())
}))

// public: live search suggestions (picture, name, price), at most 8; with no result, popular products instead
router.get('/search', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').slice(0, 80)
  const limit = Math.min(8, Math.max(1, Number(req.query.limit) || 6))
  const view = (p) => ({
    _id: p._id, slug: p.slug, name: p.name, price: p.price, compareAtPrice: p.compareAtPrice,
    ...(p.bundleOnly === true ? { bundleOnly: true } : {}), // "Bundles from QAR X" (its price = the cheapest bundle)
    // products with option types: lowest / highest combination price ("From QAR X" when they differ)
    priceMin: priceRange(p).min, priceMax: priceRange(p).max,
    image: p.images?.[0]?.url, inStock: (p.stock || 0) > 0,
    ratingAvg: p.ratingAvg || 0, ratingCount: p.ratingCount || 0,
  })
  const found = q.trim() ? (await searchProducts(q)).slice(0, limit).map((r) => view(r.product)) : []
  let popular = []
  if (found.length === 0) {
    popular = (await Product.find({ ...LISTED, stock: { $gt: 0 } }).sort({ soldCount: -1 }).limit(limit)
      .select('name slug price bundleOnly compareAtPrice images stock ratingAvg ratingCount optionTypes variants.price variants.enabled').lean()).map(view)
  }
  res.set('Cache-Control', 'public, max-age=60')
  res.json({ q, items: await markBestSellers(found), popular: await markBestSellers(popular) })
}))

// public: ids of the products that show the "Best seller" chip (cached one hour)
router.get('/best-sellers', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=600')
  // only listed products: the id of a hidden (ads only) product is never shown in a public list
  const ids = [...(await bestSellerIds())]
  res.json(ids.length ? (await Product.find({ _id: { $in: ids }, ...LISTED }).distinct('_id')).map(String) : [])
}))

// public: single product + related products + the free gift (only if it is available)
router.get('/:slug', asyncHandler(async (req, res) => {
  // a direct link opens Visible and Hidden (ads only) products; hidden, pending deletion and archived ones: not found
  const product = await Product.findOne({ slug: req.params.slug, ...REACHABLE })
    .populate('category', 'name slug')
    .populate('freeGift.product', 'name images slug stock isActive adsOnly lifecycle variants')
    .lean()
  if (!product) return res.status(404).json({ message: 'Product not found' })
  // Hidden (ads only): search engines must not index it (the page also sets meta robots noindex + a canonical link)
  if (product.adsOnly === true) res.set('X-Robots-Tag', 'noindex, nofollow')

  const g = product.freeGift
  let gift = null
  if (g?.enabled && g.product && isReachable(g.product) && g.product.stock > 0 && !g.product.variants?.length) {
    gift = {
      minQty: g.minQty || 1,
      qty: g.qty || 1,
      name: g.product.name,
      image: g.product.images?.[0]?.url,
      // a gift that is not in the shop (ads only) is still given, but without a link to its page
      ...(isListed(g.product) ? { slug: g.product.slug } : {}),
    }
  }
  product.gift = gift
  delete product.freeGift

  const related = await Product.find({
    ...LISTED, _id: { $ne: product._id }, category: product.category?._id,
  }).select('-faqs -comparison -descriptionImages').limit(4).lean()
  res.json({ product: await markBestSellers(product), related: await markBestSellers(related) })
}))

// admin: open orders per option, so the product form can warn before a value with open orders is removed (read only)
router.get('/:id/variant-usage', protect, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.json({})
  const id = new mongoose.Types.ObjectId(req.params.id)
  const rows = await Order.aggregate([
    { $match: { 'items.product': id, status: { $nin: ['delivered', 'cancelled', 'returned'] } } },
    { $unwind: '$items' },
    { $match: { 'items.product': id, 'items.variantName': { $nin: [null, ''] } } },
    { $group: { _id: '$items.variantName', orders: { $addToSet: '$_id' } } },
  ])
  res.json(Object.fromEntries(rows.map((r) => [r._id, r.orders.length])))
}))

// private cost per unit of a variant: empty, or a number of at least 0 with at most 2 decimals
function variantCostProblem(body) {
  for (const v of body?.variants || []) {
    const c = v?.cost
    if (c === undefined || c === null || c === '') continue
    const n = Number(c)
    if (typeof c === 'boolean' || !Number.isFinite(n) || n < 0 || n > 1e6 || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) {
      return `Cost per unit of "${v.name}": enter an amount of 0 or more with at most 2 decimals (or leave it empty)`
    }
  }
  return null
}

// the option list: a list of objects; an own price is a number from 0 to 100,000; the option's own bundles follow the
// shared rule (utils/pricing.js optionPacksProblem: whole quantities 2-100, prices with 2 decimals, no repeats, at most 10,
// not dearer than the pieces one by one unless "allow a higher price" is ticked). Strings, arrays, objects, NaN,
// Infinity and unknown fields are refused.
function variantsProblem(body, bundleOnly = false) {
  const list = body?.variants
  if (list === undefined) return null
  if (!Array.isArray(list) || list.length > 500) return 'The option list is not valid'
  for (const v of list) {
    if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.name !== 'string' || !v.name.trim()) return 'Each option needs a name'
    const p = v.price
    if (p !== undefined && p !== null && p !== '' && (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 100000)) {
      return `Price of "${v.name.slice(0, 60)}": enter an amount from 0 to 100,000 (or leave it empty)`
    }
    // bundle-only products: the option's bundles are full prices of their own (checked by bundlesProblem below)
    const bad = bundleOnly ? bundlesProblem(v.name, v.packs) : optionPacksProblem(v.name, p, v.packs)
    if (bad) return bad
  }
  return null
}

// what is saved of the option bundles: only the known fields; none = no field at all (older products stay as they are)
const cleanText = (s, max = 40) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, max) : undefined)
// one bundle as saved: label, and for a bundle-only product its description and pieces included (when not = qty)
function cleanPack(p, bundleOnly) {
  const desc = { en: cleanText(p.desc?.en, MAX_BUNDLE_DESC), ar: cleanText(p.desc?.ar, MAX_BUNDLE_DESC) }
  return {
    qty: p.qty, price: p.price,
    ...(cleanText(p.badge?.en) || cleanText(p.badge?.ar) ? { badge: { en: cleanText(p.badge?.en), ar: cleanText(p.badge?.ar) } } : {}),
    ...(p.allowHigher === true ? { allowHigher: true } : {}),
    ...(desc.en || desc.ar ? { desc } : {}),
    ...(bundleOnly && Number.isInteger(p.pieces) && p.pieces !== p.qty ? { pieces: p.pieces } : {}),
  }
}
function cleanVariantPacks(list, bundleOnly) {
  return list.map((v) => {
    const { packs, presetBundle, ...rest } = v
    // the option's preselected bundle: only on a bundle-only product, only when set
    if (bundleOnly && Number.isInteger(presetBundle)) rest.presetBundle = presetBundle
    if (!Array.isArray(packs) || !packs.length) return rest
    return { ...rest, packs: [...packs].sort((a, b) => a.qty - b.qty).map((p) => cleanPack(p, bundleOnly)) }
  })
}

// the product packs of a normal product: whole quantities from 2 (1 piece = the price), a price of 0 or more, an optional
// label (40) and description (120); "pieces included" is only for bundle-only products (dropped otherwise)
function productPacksProblem(packs) {
  if (packs === undefined || packs === null) return null
  if (!Array.isArray(packs) || packs.length > 20) return 'The pack offers are not valid'
  for (const p of packs) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return 'A pack offer is not valid'
    if (typeof p.qty !== 'number' || !Number.isInteger(p.qty) || p.qty < 2 || p.qty > 1000) return 'Pack offers: the quantity must be a whole number from 2 to 1000'
    if (typeof p.price !== 'number' || !Number.isFinite(p.price) || p.price < 0 || p.price > 100000) return `Pack of ${p.qty}: enter a price from 0 to 100,000`
    for (const k of ['en', 'ar']) {
      const d = p.desc?.[k]
      if (d !== undefined && d !== null && (typeof d !== 'string' || d.length > MAX_BUNDLE_DESC)) return `Pack of ${p.qty}: the description must be text of at most ${MAX_BUNDLE_DESC} characters`
    }
  }
  return null
}

// SOLD IN BUNDLES ONLY: checks the bundles of the product as it will be after saving (the body over the saved product)
// and sets the product price to the cheapest bundle (cards, sorting and "From QAR X"; never 0). Returns a message or null.
function bundleRules(body, current) {
  if (body.bundleOnly !== undefined && typeof body.bundleOnly !== 'boolean') return 'Sold in bundles only: not valid'
  const on = body.bundleOnly !== undefined ? body.bundleOnly : current?.bundleOnly === true
  if (!on) return productPacksProblem(body.packs)
  const next = {
    bundleOnly: true,
    packs: body.packs !== undefined ? body.packs : current?.packs || [],
    variants: body.variants !== undefined ? body.variants : current?.variants || [],
  }
  const bad = bundleOnlyProblem(next)
  if (bad) return bad
  body.price = cheapestBundle(next)
  return null
}

// "Maximum bundles of the same pack per order" of this product: empty (null) = the store's number, else a whole number 1-20
function maxBundlesProblem(body) {
  const v = body.maxBundles
  if (v === undefined || v === null) return null
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 20 ? null : 'Maximum bundles of the same pack: a whole number from 1 to 20, or empty'
}

// "Preselected bundle" of a bundle-only product and of each option: empty (null) = not set, else a whole number 0-100
// (0 = "First available"). A size that is not (or no longer) one of the bundles is harmless: the page opens on the
// first available bundle. Display only: the order is priced from the real bundle on the server.
function presetProblem(body) {
  const ok = (v) => v === undefined || v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100)
  if (!ok(body.presetBundle)) return 'Preselected bundle: not valid'
  if (Array.isArray(body.variants) && body.variants.some((v) => v && typeof v === 'object' && !ok(v.presetBundle))) return 'Preselected bundle of an option: not valid'
  return null
}

// fields the product form never sends: an operator ($set, $inc…), a dotted path or a counter in the body is dropped
// the weekly test fields are changed only by the /test-products routes (and testProduct below), never by the form body
const NEVER = new Set(['_id', '__v', 'createdAt', 'updatedAt', 'soldCount', 'ratingAvg', 'ratingCount',
  'isTest', 'testWeekStart', 'testAddedAt', 'testFrom', 'adsRunning', 'adsRunningAt', 'testResult', 'testResultAt', 'testResultBy',
  'prevVisibility', 'lifecycle', 'deleteAfter', 'deletingAt', 'archivedAt', 'testProduct',
  // Round 19: the purchases list is only changed on the Product costs page; the real / test switch is read below
  'purchases', 'purchaseCountsInCost'])

// Round 19: the product form's "Real purchase (I paid for this stock)" / "Test only (no money spent)" switch for its purchase
// (unit cost x units purchased). A boolean or nothing; real = no field (older products have none), test = false.
function purchaseFlagOf(body) {
  const v = body?.purchaseCountsInCost
  if (v === undefined) return undefined
  if (typeof v !== 'boolean') throw httpError(400, 'purchaseCountsInCost must be true or false')
  return v
}
const flagLog = (req, doc, old, v) => AuditLog.create({ action: 'cost.countsInCost', by: String(req.admin?.name || req.admin?.email || 'admin').slice(0, 120), product: doc._id, name: String(doc.name?.en || '').slice(0, 300), details: { changes: [{ target: 'main', id: 'main', old, new: v }], old: { countsInCost: old }, new: { countsInCost: v }, note: 'Product form' } })

// visibility from the form: isActive true / false and adsOnly true / false / null ("Hidden (ads only)"); the switch
// "New test product" (testProduct true / false). Anything else is refused.
function visibilityProblem(body) {
  if (body.isActive !== undefined && typeof body.isActive !== 'boolean') return 'Visibility: not valid'
  if (body.adsOnly !== undefined && body.adsOnly !== null && typeof body.adsOnly !== 'boolean') return 'Visibility: not valid'
  if (body.testProduct !== undefined && typeof body.testProduct !== 'boolean') return 'New test product: not valid'
  return null
}
function cleanBody(body, bundleOnly = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'Invalid product')
  const out = {}
  for (const [k, v] of Object.entries(body)) if (!k.startsWith('$') && !k.includes('.') && !NEVER.has(k)) out[k] = v
  if (Array.isArray(out.variants)) out.variants = cleanVariantPacks(out.variants, bundleOnly)
  if (Array.isArray(out.packs)) out.packs = [...out.packs].sort((a, b) => a.qty - b.qty).map((p) => cleanPack(p, bundleOnly))
  return out
}

router.post('/', protect, asyncHandler(async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw httpError(400, 'Invalid product')
  const bundleOnly = req.body.bundleOnly === true
  const bad = variantsProblem(req.body, bundleOnly) || optionTypesProblem(req.body) || variantCostProblem(req.body) || addonsProblem(req.body)
    || bundleRules(req.body, null) || maxBundlesProblem(req.body) || visibilityProblem(req.body) || presetProblem(req.body)
  if (bad) throw httpError(400, bad)
  const testProduct = req.body.testProduct === true
  const counts = purchaseFlagOf(req.body)
  const body = cleanBody(req.body, bundleOnly)
  if (counts === false) body.purchaseCountsInCost = false // real: no field, as every product before Round 19
  if (!bundleOnly || body.presetBundle === null) delete body.presetBundle
  if (body.adsOnly !== true) delete body.adsOnly // no field on a normal new product (as before)
  const slug = await uniqueSlug(Product, body.slug || body.name?.en)
  if (Array.isArray(body.addons)) body.addons = body.addons.length ? cleanAddons(body.addons) : undefined
  else delete body.addons
  const doc = await Product.create({ ...body, slug })
  if (counts === false) await flagLog(req, doc, true, false)
  // "New test product" switch ON: one of this week's test products (week start and time set by the server)
  if (testProduct) await attach(String(doc._id))
  invalidateSearch(); refreshBestSellers(); visibilityChanged()
  res.status(201).json(await adminView(doc._id))
}))

router.put('/:id', protect, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Product not found' })
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw httpError(400, 'Invalid product')
  const current = await Product.findById(req.params.id).select('bundleOnly packs variants lifecycle adsOnly +isTest +purchaseCountsInCost').lean()
  if (!current) return res.status(404).json({ message: 'Product not found' })
  const bundleOnly = req.body.bundleOnly !== undefined ? req.body.bundleOnly === true : current.bundleOnly === true
  const bad = variantsProblem(req.body, bundleOnly) || optionTypesProblem(req.body) || variantCostProblem(req.body) || addonsProblem(req.body)
    || bundleRules(req.body, current) || maxBundlesProblem(req.body) || visibilityProblem(req.body) || presetProblem(req.body)
  if (bad) throw httpError(400, bad)
  const testProduct = req.body.testProduct
  const counts = purchaseFlagOf(req.body)
  const update = cleanBody(req.body, bundleOnly)
  const countsBefore = current.purchaseCountsInCost !== false
  const countsChange = counts !== undefined && counts !== countsBefore
  // preselected bundle: null (or no longer bundle-only) clears it; not sent = unchanged
  const clearPreset = update.presetBundle === null || (!bundleOnly && update.presetBundle !== undefined)
  delete update.presetBundle
  if (bundleOnly && Number.isInteger(req.body.presetBundle)) update.presetBundle = req.body.presetBundle
  // pending deletion / archived: hidden whatever the body says (Restore on the Dashboard gives the visibility back)
  if (current.lifecycle) { delete update.isActive; delete update.adsOnly }
  // adsOnly: null clears it; false on a product that never had it is not written (older products stay as they are)
  if (update.adsOnly === null || (update.adsOnly === false && current.adsOnly === undefined)) {
    if (update.adsOnly === null) update.$unset = { adsOnly: 1 }
    delete update.adsOnly
  }
  if (clearPreset) update.$unset = { ...(update.$unset || {}), presetBundle: 1 }
  if (countsChange && counts === false) update.purchaseCountsInCost = false
  if (countsChange && counts === true) update.$unset = { ...(update.$unset || {}), purchaseCountsInCost: 1 } // back to exactly as before
  // the "New test product" switch: ON makes it one of this week's test products, OFF (a mistake) only while no result
  if (testProduct === true && !current.isTest) await attach(String(current._id))
  if (testProduct === false && current.isTest) await detach(String(current._id))
  // add-ons are only sent by the form when the product has (or had) some: other products are saved as before
  if (Array.isArray(update.addons)) update.addons = cleanAddons(update.addons)
  else delete update.addons
  if (update.slug) update.slug = await uniqueSlug(Product, update.slug, req.params.id)
  const doc = await Product.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after', runValidators: true })
  if (!doc) return res.status(404).json({ message: 'Product not found' })
  if (countsChange) await flagLog(req, doc, countsBefore, counts)
  invalidateSearch(); refreshBestSellers(); visibilityChanged()
  res.json(await adminView(doc._id))
}))

router.patch('/:id/stock', protect, asyncHandler(async (req, res) => {
  const doc = await Product.findByIdAndUpdate(
    req.params.id, { stock: Number(req.body.stock) }, { returnDocument: 'after', runValidators: true })
  if (!doc) return res.status(404).json({ message: 'Product not found' })
  res.json(await adminView(doc._id))
}))

router.delete('/:id', protect, asyncHandler(async (req, res) => {
  const doc = await Product.findByIdAndDelete(req.params.id).select(`name slug ${TEST_FIELDS}`)
  if (!doc) return res.status(404).json({ message: 'Product not found' })
  // a weekly test product: an audit entry (its week keeps its history; its slot says "Product removed")
  await auditDeleted(doc, req.admin)
  invalidateSearch(); refreshBestSellers(); visibilityChanged()
  res.json({ message: 'Deleted' })
}))

export default router