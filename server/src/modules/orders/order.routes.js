import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import Order, { ORDER_STATUSES, FAIL_REASONS } from './order.model.js'
import Product from '../products/product.model.js'
import Settings from '../settings/settings.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { sendOrderEmail } from '../../utils/mailer.js'
import { MAX_LINE } from '../../utils/pricing.js'
import { isPooled, priceOrderRows, giftQuantities, deliveryFeeFor, isBundleOnly, bundleSnapshot, qtyRuleProblem } from '../../utils/orderPricing.js'
import { bundleFor } from '../../utils/pricing.js'
import { reserveStock, releaseStock } from '../../utils/stock.js'
import { comboDetails, comboProblem, ownCost } from '../../utils/options.js'
import { withRealCost } from '../../utils/realCost.js'
import { attributionFilter, adKeyOf } from '../../utils/attribution.js'
import { liveEvent } from '../events/event.routes.js'
import { qatarPhoneField } from '../../utils/phone.js'
import { orderFlags, isFlagged, FLAGGED } from '../../utils/orderFlags.js'
import { OVERDUE_MS } from '../../utils/deliveryRoute.js'
import { isActive, isLimited, reserveAddon, releaseAddon, retakeAddon, missingChoice, MAX_ADDON_QTY, MAX_ADDONS } from '../../utils/addons.js'
import { parseRange, rangeInfo } from '../../utils/dateRange.js'
import { notifyNewOrder } from '../push/push.service.js'
import { REACHABLE, isListed } from '../../utils/visibility.js'
import { archivedLabels } from '../../utils/visibility.js'
import { goalCheckSoon } from '../goals/goals.js'
import { resolveArea, withArea, areaFee, areaFilter } from '../../utils/areas.js'

const router = Router()

const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: { message: 'Too many orders from this device, please try again later' },
})

const addressCode = z.string().trim().regex(/^[0-9A-Za-z/-]{1,10}$/, 'Enter a valid number')

const txt = z.string().trim().max(300).optional()

const createSchema = z.object({
  customer: z.object({
    name: z.string().trim().min(2).max(80),
    phone: qatarPhoneField(), // +974XXXXXXXX (Qatar mobile, obvious fakes refused)
    area: z.string().trim().max(80).optional(), // older pages: ignored (the area name comes from the list below)
    // the delivery area (config/areas.js): a key of the list, or "other" with the typed area. Checked by resolveArea.
    areaKey: z.string().max(60).optional(),
    areaOther: z.string().max(300).optional(),
    zone: addressCode,
    street: addressCode,
    building: addressCode,
    address: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
  items: z.array(z.object({
    productId: z.string().length(24),
    variantName: z.string().max(100).optional(),
    qty: z.number().int().min(1).max(MAX_LINE), // bundle-only products: the NUMBER OF BUNDLES
    // bundle-only products: the size of the bundle chosen (it must be one of the product's / option's bundles)
    bundle: z.number().int().min(1).max(MAX_LINE).optional(),
    // paid add-ons for this line: only the id and quantity are used (price and name always come from the database)
    addons: z.array(z.object({
      id: z.string().regex(/^[a-f0-9]{24}$/i),
      qty: z.number().int().min(1).max(MAX_ADDON_QTY),
    })).max(MAX_ADDONS).optional(),
    // add-ons the customer said "Without" to (ids only)
    declined: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).max(MAX_ADDONS).optional(),
  })).min(1).max(30),
  offer: z.boolean().optional(), // the "leaving" discount (only works if you switched it on)
  source: z.enum(['website', 'whatsapp']).optional(), // accepted for older pages, ignored (always 'website')
  utm: z.object({
    source: z.string().max(100).optional(), medium: z.string().max(100).optional(), campaign: z.string().max(150).optional(),
  }).optional(),
  attribution: z.object({
    source: txt, medium: txt, campaign: txt, content: txt, term: txt,
    campaignId: txt, adsetId: txt, adId: txt, fbclid: txt, ttclid: txt, fbp: txt, fbc: txt,
    landing: txt, referrer: txt, visitorId: txt,
    firstSeenAt: z.number().int().positive().optional(),
  }).optional(),
  angle: z.object({
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,29}$/),
    product: z.string().length(24).optional(),
  }).optional(),
  website: z.string().max(200).optional(), // hidden "honeypot" field: real people leave it empty
})

const r2 = (n) => Math.round(n * 100) / 100

// what is stored on the order (visitorId is stored on its own; dates become real dates)
function attributionOf(a) {
  if (!a) return undefined
  const { visitorId, firstSeenAt, ...rest } = a
  const clean = Object.fromEntries(Object.entries(rest).filter(([, v]) => v))
  if (firstSeenAt) clean.firstSeenAt = new Date(firstSeenAt)
  return Object.keys(clean).length ? clean : undefined
}

// ---- public: place an order ----
router.post('/', orderLimiter, asyncHandler(async (req, res) => {
  // a clear answer for a wrong quantity (not a number, a decimal, below 1, above the line ceiling)
  if (Array.isArray(req.body?.items) && req.body.items.some((i) => !Number.isInteger(i?.qty) || i.qty < 1 || i.qty > MAX_LINE)) {
    throw httpError(400, 'Please choose a quantity of at least 1 piece.', 'يرجى اختيار كمية قطعة واحدة على الأقل.')
  }
  // a clear answer for a wrong add-on (not a list, unknown id format, quantity not a whole number from 1)
  const badAddon = (a) => !a || typeof a !== 'object' || Array.isArray(a) || typeof a.id !== 'string' || !/^[a-f0-9]{24}$/i.test(a.id)
    || !Number.isInteger(a.qty) || a.qty < 1 || a.qty > MAX_ADDON_QTY
  const badDeclined = (d) => d !== undefined && (!Array.isArray(d) || d.length > MAX_ADDONS || d.some((x) => typeof x !== 'string' || !/^[a-f0-9]{24}$/i.test(x)))
  if (Array.isArray(req.body?.items) && req.body.items.some((i) => (i?.addons !== undefined
    && (!Array.isArray(i.addons) || i.addons.length > MAX_ADDONS || i.addons.some(badAddon))) || badDeclined(i?.declined))) {
    throw httpError(400, 'One of the extras you chose is not valid. Please choose it again.', 'إحدى الإضافات التي اخترتها غير صالحة. يرجى اختيارها مرة أخرى.')
  }
  const data = createSchema.parse(req.body)
  if (data.website) return res.status(201).json({ orderNumber: 'NX-0000', total: 0 }) // bot: fake success

  const settings = (await Settings.findOne({ key: 'main' })) || {}
  // the delivery area: required, one of the list (switched on) or "other" with a text; names come from the server list
  if (!data.customer.areaKey) throw httpError(400, 'Choose your area', 'اختر منطقتك')
  data.customer = withArea(data.customer, resolveArea(settings, data.customer.areaKey, data.customer.areaOther))
  const reserved = []
  const lines = []
  const notes = []
  let order

  try {
    const ids = [...new Set(data.items.map((i) => i.productId))]
    const products = await Product.find({ _id: { $in: ids }, ...REACHABLE }).select('+costPrice +variants.cost +addons.cost')
    const byId = new Map(products.map((p) => [String(p._id), p]))

    // 1) check every line
    const rows = data.items.map((it) => {
      const product = byId.get(it.productId)
      if (!product) throw httpError(400, 'A product in your cart is no longer available. Please remove it from your cart and try again.', 'أحد المنتجات في سلتك لم يعد متوفراً. يرجى حذفه من السلة والمحاولة مرة أخرى.')
      let variant = null
      if (product.variants.length) {
        variant = product.variants.find((v) => v.name === it.variantName)
        // products with option types: every type chosen, the pair exists and is switched on
        const bad = comboProblem(product, variant, it.variantName)
        if (bad) throw httpError(bad.status, bad.en, bad.ar)
        if (!variant) throw httpError(400, `Please choose an option for ${product.name.en}`, `يرجى اختيار خيار لـ ${product.name.ar || product.name.en}`)
      }
      // paid add-ons: they must belong to this product and be switched on (stock is checked when it is taken)
      const extras = []
      for (const want of it.addons || []) {
        const a = (product.addons || []).find((x) => String(x._id) === want.id.toLowerCase())
        if (!a || !isActive(a)) {
          throw httpError(409, `Sorry, an extra for ${product.name.en} is no longer available. Please check your order.`,
            `عذراً، إحدى إضافات ${product.name.ar || product.name.en} لم تعد متوفرة. يرجى التحقق من طلبك.`)
        }
        const same = extras.find((x) => String(x.a._id) === String(a._id))
        if (same) same.qty += want.qty
        else extras.push({ a, qty: want.qty })
      }
      // "Without <add-on>": must belong to this product; never both with and without; no price, no stock
      const declined = []
      for (const id of new Set((it.declined || []).map((x) => x.toLowerCase()))) {
        const a = (product.addons || []).find((x) => String(x._id) === id)
        if (!a || extras.some((x) => String(x.a._id) === id)) {
          throw httpError(400, 'One of the extras you chose is not valid. Please choose it again.', 'إحدى الإضافات التي اخترتها غير صالحة. يرجى اختيارها مرة أخرى.')
        }
        if (isActive(a)) declined.push(a)
      }
      // bundle-only products: the bundle must belong to this product / option (sold only in bundles); a bundle sent for
      // any other product is refused (the cart is older than a change of the product)
      if (isBundleOnly(product) ? !bundleFor(product, variant, it.bundle) : it.bundle !== undefined) {
        throw httpError(400, `This offer of ${product.name.en} is no longer available. Please choose it again on the product page.`,
          `هذا العرض من ${product.name.ar || product.name.en} لم يعد متوفراً. يرجى اختياره مرة أخرى من صفحة المنتج.`)
      }
      // an option with its own price is priced alone with its own bundles (none = its price × quantity)
      return { it, product, variant, pooled: isPooled(variant), extras, declined }
    })

    // "Customer must choose": every such add-on answered (with or without) for its product
    const missing = missingChoice(rows)
    if (missing) throw httpError(400, missing.en, missing.ar)

    // each add-on: at most its "maximum quantity per order" (all lines of the order together)
    const addonQty = new Map()
    for (const r of rows) {
      for (const x of r.extras) {
        const k = String(x.a._id)
        addonQty.set(k, (addonQty.get(k) || 0) + x.qty)
        const max = x.a.maxQty || 1
        if (addonQty.get(k) > max) {
          throw httpError(400, `You can add at most ${max} × ${x.a.name.en} per order.`,
            `يمكنك إضافة ${max} × ${x.a.name.ar || x.a.name.en} كحد أقصى في الطلب الواحد.`)
        }
      }
    }

    // the price ALWAYS comes from the database (any price in the request is ignored): utils/orderPricing.js
    const priced = priceOrderRows(rows.map((r) => ({ product: r.product, variant: r.variant, qty: r.it.qty, bundle: r.it.bundle })))

    // 2) lines of the same product share the pack offers (1 red + 1 blue counts as 2 for "2 packs").
    // allQty = PIECES of each product (bundle lines: pieces included × bundles): free gifts and the stock use pieces
    const allQty = {}
    for (const [k, r] of rows.entries()) {
      const id = String(r.product._id)
      allQty[id] = (allQty[id] || 0) + (priced[k].bundle ? priced[k].pieces : r.it.qty)
    }
    // anti-spam quantity rule (utils/pricing.js, the same rule as the shop and the cart): "Maximum pieces per order"
    // (per product, all its options together) for the pieces a customer builds; your packs / bundles are always allowed,
    // at most "Maximum bundles of the same pack per order" of each. Checked on the database product, never the browser.
    const tooMany = qtyRuleProblem(rows.map((r) => ({ product: r.product, variant: r.variant, qty: r.it.qty, bundle: r.it.bundle })), settings, byId)
    if (tooMany) {
      const p = byId.get(tooMany.product)
      const ar = p.name.ar || p.name.en
      if (tooMany.code === 'bundles') {
        throw httpError(400, `You can order at most ${tooMany.cap} of the same bundle of ${p.name.en} in one order. For bigger orders please contact us on WhatsApp.`,
          `يمكنك طلب ${tooMany.cap} كحد أقصى من نفس العرض من ${ar} في الطلب الواحد. للطلبات الأكبر يرجى التواصل معنا عبر واتساب.`)
      }
      throw httpError(400, `You can order at most ${tooMany.limit} pieces of ${p.name.en} in one order (the bundles on the product page are always allowed). For bigger orders please contact us on WhatsApp.`,
        `يمكنك طلب ${tooMany.limit} قطع كحد أقصى من ${ar} في الطلب الواحد (العروض في صفحة المنتج متاحة دائماً). للطلبات الأكبر يرجى التواصل معنا عبر واتساب.`)
    }

    // 3) reserve stock and build the order lines (price always comes from the database)
    for (const [k, r] of rows.entries()) {
      // pieces that leave the stock: bundle lines = pieces included × number of bundles
      const pieces = priced[k].bundle ? priced[k].pieces : r.it.qty
      if (!(await reserveStock(r.product._id, r.variant?.name, pieces))) {
        const ar = comboDetails(r.product, r.variant).variantNameAr || r.variant?.name
        throw httpError(409, `Sorry, ${r.product.name.en}${r.variant ? ` (${r.variant.name})` : ''} is out of stock`,
          `عذراً، ${r.product.name.ar || r.product.name.en}${r.variant ? ` (${ar})` : ''} غير متوفر حالياً`)
      }
      reserved.push({ id: r.product._id, variantName: r.variant?.name, qty: pieces })
      // add-ons with a limited stock are taken together with the product (all or nothing: see the catch below)
      const addons = []
      for (const x of r.extras) {
        const tracked = isLimited(x.a)
        if (tracked) {
          if (!(await reserveAddon(r.product._id, x.a._id, x.qty))) {
            throw httpError(409, `Sorry, ${x.a.name.en} is sold out. Please remove it and order again.`,
              `عذراً، نفدت كمية ${x.a.name.ar || x.a.name.en}. يرجى إزالتها وإعادة الطلب.`)
          }
          reserved.push({ id: r.product._id, addonId: x.a._id, qty: x.qty })
        }
        addons.push({
          addon: x.a._id, name: x.a.name.en, nameAr: x.a.name.ar || undefined,
          price: x.a.price, cost: x.a.cost || 0, qty: x.qty, tracked: tracked || undefined,
        })
      }
      lines.push({
        ...(addons.length ? { addons } : {}),
        ...(r.declined.length ? { declined: r.declined.map((a) => ({ addon: a._id, name: a.name.en, nameAr: a.name.ar || undefined })) } : {}),
        product: r.product._id,
        name: r.product.name.en,
        variantName: r.variant?.name,
        ...comboDetails(r.product, r.variant), // options [{ type, value }] + Arabic name (products with option types)
        // bundle lines: the price PER PIECE (bundle price ÷ pieces included), so price × qty = the bundles' total
        price: priced[k].bundle ? priced[k].perPiece : priced[k].unit,
        autoPrice: priced[k].auto, // the automatic price of the whole line (snapshot)
        ...(priced[k].pack ? { pack: priced[k].pack } : {}), // the bundle used (snapshot), e.g. "3-pack + 1 piece"
        ...(priced[k].bundle ? { bundle: bundleSnapshot(priced[k].bundle, r.it.qty) } : {}), // never recalculated
        // a combination with its own cost uses it; otherwise the product cost, exactly as before (cost is PER PIECE)
        cost: ownCost(r.variant) ?? (r.product.costPrice || 0),
        qty: pieces,
        image: r.variant?.image || r.product.images?.[0]?.url,
      })
    }

    // 4) free gifts for buying a product
    const gifts = giftQuantities(allQty, byId) // gift product id -> total quantity (utils/orderPricing.js)
    for (const [giftId, qty] of gifts) {
      const gift = await Product.findOne({ _id: giftId, ...REACHABLE }).select('+costPrice')
      if (!gift || gift.variants.length || !(await reserveStock(gift._id, undefined, qty))) {
        notes.push(`Free gift not included (unavailable): ${gift?.name?.en || giftId} x${qty}`)
        continue
      }
      reserved.push({ id: gift._id, variantName: undefined, qty })
      lines.push({
        product: gift._id, name: `${gift.name.en} (free gift)`, price: 0,
        cost: gift.costPrice || 0, qty, image: gift.images?.[0]?.url,
      })
    }

    // 5) totals (the percentage offer works once per phone number and only if you switched it on)
    const subtotal = r2(lines.reduce((s, l) => s + l.price * l.qty, 0))
    let discount = 0
    let couponCode
    const offer = settings.exitOffer
    if (data.offer && offer?.enabled && offer.percent > 0) {
      const used = await Order.exists({
        'customer.phone': data.customer.phone, couponCode: 'EXIT_OFFER', status: { $ne: 'cancelled' },
      })
      if (!used) {
        discount = r2((subtotal * Math.min(50, offer.percent)) / 100)
        couponCode = 'EXIT_OFFER'
      }
    }
    const afterDiscount = r2(subtotal - discount)
    // paid add-ons: flat prices, never discounted; they count toward free delivery like any paid item
    const addonsTotal = r2(lines.reduce((s, l) => s + (l.addons || []).reduce((t, a) => t + a.price * a.qty, 0), 0))
    // utils/orderPricing.js: the free-delivery threshold, else the fee of the customer's area (Settings › Delivery areas)
    const deliveryFee = deliveryFeeFor(settings, afterDiscount, addonsTotal, areaFee(settings, data.customer.areaKey))

    // sales event label (display only: it is looked up after every price above is final and changes none of them)
    const live = await liveEvent().catch(() => null)

    // flags for you only (failed before / duplicate / blocked); the customer always gets the normal answer
    const flags = await orderFlags(data.customer.phone).catch(() => ({}))
    const hold = !!settings.holdFlagged && isFlagged(flags)

    order = await Order.create({
      event: live ? { id: live._id, name: live.name?.en } : undefined,
      customer: data.customer, items: lines, subtotal, discount, couponCode, deliveryFee,
      ...(addonsTotal > 0 || lines.some((l) => l.addons) ? { addonsTotal } : {}),
      total: r2(afterDiscount + addonsTotal + deliveryFee), shippingCost: Number(settings.shippingCostPerOrder) || 0,
      // an order placed on the website is always a website order: a "source" sent by the browser is ignored (it could
      // otherwise pass a website order off as a WhatsApp / manual one in the conversion rate)
      source: 'website', ip: req.ip,
      utm: data.utm || (data.attribution && {
        source: data.attribution.source, medium: data.attribution.medium, campaign: data.attribution.campaign,
      }),
      attribution: attributionOf(data.attribution),
      visitorId: data.attribution?.visitorId,
      // keep the angle only if its product is in this order
      angle: data.angle && (!data.angle.product || lines.some((l) => String(l.product) === data.angle.product))
        ? data.angle : undefined,
      adminNotes: notes.join('\n') || undefined,
      flags: { ...flags, held: hold },
      status: hold ? 'on_hold' : 'new',
    })
  } catch (err) {
    // only undo the stock if the order was NOT saved
    for (const r of reserved) {
      if (r.addonId) await releaseAddon(r.id, r.addonId, r.qty)
      else await releaseStock(r.id, r.variantName, r.qty)
    }
    throw err
  }

  sendOrderEmail(order, settings).catch((e) => console.error('Order email error:', e.message))
  notifyNewOrder(order) // web push to the admin's phone: fire and forget (never delays or breaks the order)
  res.status(201).json({ orderNumber: order.orderNumber, total: order.total })
}))

// ---- public: recent real orders for the "someone just ordered" popup ----
router.get('/recent', asyncHandler(async (req, res) => {
  // popup switched off in Settings: share nothing about customers
  const s = await Settings.findOne({ key: 'main' }).select('salesPopup').lean()
  if (s?.salesPopup === false) {
    res.set('Cache-Control', 'public, max-age=60')
    return res.json([])
  }
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000)
  const orders = await Order.find({ createdAt: { $gte: since }, status: { $nin: ['cancelled', 'returned'] } })
    .sort({ createdAt: -1 })
    .limit(15)
    .select('customer.name customer.area customer.areaKey customer.areaNameAr items createdAt')
    .populate('items.product', 'name slug isActive adsOnly lifecycle')
    .lean()

  const list = orders.map((o) => {
    const it = o.items?.[0]
    // only products that are in the shop: never a hidden (ads only), pending deletion, archived or deleted one
    if (!isListed(it?.product)) return null
    const firstName = (o.customer?.name || '').trim().split(/\s+/)[0]
    if (!it || !firstName) return null
    return {
      firstName,
      // an area the customer typed ("My area is not listed") is never shown to other visitors
      area: o.customer?.areaKey === 'other' ? undefined : o.customer?.area,
      ...(o.customer?.areaNameAr ? { areaAr: o.customer.areaNameAr } : {}),
      createdAt: o.createdAt,
      product: { name: it.product.name || { en: it.name }, slug: it.product.slug, image: it.image },
    }
  }).filter(Boolean)

  res.set('Cache-Control', 'public, max-age=60')
  res.json(list)
}))

// ---- admin ----
router.get('/stats', protect, asyncHandler(async (req, res) => {
  const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0)
  const [byStatus, today] = await Promise.all([
    Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, revenue: { $sum: '$total' } } }]),
    // today: orders placed today; revenue = orders DELIVERED today
    Order.aggregate([
      { $match: { $or: [{ createdAt: { $gte: startOfDay } }, { status: 'delivered', deliveredAt: { $gte: startOfDay } }] } },
      { $group: { _id: null, orders: { $sum: { $cond: [{ $gte: ['$createdAt', startOfDay] }, 1, 0] } }, revenue: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'delivered'] }, { $gte: ['$deliveredAt', startOfDay] }] }, '$total', 0] } } } },
    ]),
  ])
  res.json({ byStatus, today: today[0] || { orders: 0, revenue: 0 } })
}))

// ---- admin: website orders placed after a moment (for the "new order" toasts) ----
// Without ?after it only returns the server time, so the admin starts from "now" and never shows
// toasts for older orders. Orders you register yourself (manual sources) are not included.
router.get('/new-since', protect, asyncHandler(async (req, res) => {
  const now = new Date()
  const after = req.query.after ? new Date(String(req.query.after)) : null
  if (!after || Number.isNaN(after.getTime())) return res.json({ now, items: [] })
  const orders = await Order.find({ source: 'website', createdAt: { $gt: after, $lte: now } })
    .sort({ createdAt: 1 }).limit(10)
    .select('orderNumber customer.name customer.zone customer.area items.name items.qty items.price createdAt flags status')
    .lean()
  const items = orders.map((o) => {
    const paid = o.items.filter((i) => i.price > 0)
    const names = [...new Set(paid.map((i) => i.name))]
    return {
      id: o._id,
      orderNumber: o.orderNumber,
      firstName: String(o.customer?.name || '').trim().split(/\s+/)[0],
      units: paid.reduce((n, i) => n + (i.qty || 0), 0),
      product: names[0] || o.items[0]?.name,
      more: Math.max(0, names.length - 1),
      zone: o.customer?.zone,
      area: o.customer?.area,
      createdAt: o.createdAt,
      flags: o.flags,
      held: o.status === 'on_hold',
    }
  })
  res.json({ now, items })
}))

// the filters of the admin order list (also used for the product counts); skipProduct leaves the product
// filter out, so the product dropdown can show how many orders each product has in the current view
function listFilter(query, { skipProduct = false } = {}) {
  const { status, q, from, to, zone, source, campaign, ad, angle, event, product, reason, flagged, overdue, failedFrom, area } = query
  const filter = {}
  // delivery areas (several, comma separated): keys of the list, "other" (not in the list) and "none" (no area: older orders)
  if (area !== undefined) filter.$and = [...(filter.$and || []), areaFilter(area)]
  if (status) {
    const list = String(status).split(',').filter((x) => ORDER_STATUSES.includes(x))
    if (list.length) filter.status = list.length === 1 ? list[0] : { $in: list }
  }
  if (zone) filter['customer.zone'] = String(zone).trim()
  if (source === 'website') filter.source = 'website'
  else if (source === 'other') filter.source = { $ne: 'website' }
  if (q) {
    const rx = new RegExp(String(q).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    filter.$or = [{ orderNumber: rx }, { 'customer.phone': rx }, { 'customer.name': rx }]
  }
  if (from || to) {
    filter.createdAt = {}
    if (from) filter.createdAt.$gte = new Date(from)
    if (to) filter.createdAt.$lte = new Date(to)
  }
  const byAd = attributionFilter({ campaign, ad })
  if (byAd.length) filter.$and = [...(filter.$and || []), ...byAd]
  if (event && mongoose.isValidObjectId(event)) filter['event.id'] = event
  if (angle === 'none') filter['angle.slug'] = { $exists: false }
  else if (angle) filter['angle.slug'] = String(angle).toLowerCase()
  // failed-delivery reason ("any" = every failed order that has a reason)
  if (reason === 'any') filter['failure.reason'] = { $exists: true }
  else if (FAIL_REASONS.includes(String(reason))) filter['failure.reason'] = String(reason)
  if (flagged === '1') filter.$and = [...(filter.$and || []), FLAGGED]
  // Today panel: open orders older than the delivery promise (48 h, as the delivery sheet), failed since a day
  if (overdue === '1') {
    filter.status = { $in: ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery'] }
    filter.createdAt = { ...(filter.createdAt || {}), $lt: new Date(Date.now() - OVERDUE_MS) }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(failedFrom || ''))) {
    filter.status = 'returned'
    filter['failure.at'] = { $gte: new Date(`${failedFrom}T00:00:00+03:00`) }
  }
  // orders that contain the product in any line (any variant, pack or free gift line)
  if (!skipProduct && product && mongoose.isValidObjectId(String(product))) {
    filter['items.product'] = new mongoose.Types.ObjectId(String(product))
  }
  return filter
}

router.get('/', protect, asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, sort } = req.query
  const filter = listFilter(req.query)
  const p = Math.max(1, Number(page) || 1)
  const l = Math.min(100, Math.max(1, Number(limit) || 20))
  // sort: newest first (default), or by area A-Z / Z-A (the area text shown in the list), newest first inside an area
  const order = sort === 'area' ? { 'customer.area': 1, createdAt: -1 } : sort === '-area' ? { 'customer.area': -1, createdAt: -1 } : { createdAt: -1 }
  const [items, total] = await Promise.all([
    Order.find(filter).sort(order).skip((p - 1) * l).limit(l).populate('items.product', 'slug isActive lifecycle').lean(),
    Order.countDocuments(filter),
  ])
  res.json({ items: await withRealCost(items), total, page: p, pages: Math.ceil(total / l) })
}))

// all products for the "Product" filter, with the number of orders each one has under the other filters
router.get('/product-options', protect, asyncHandler(async (req, res) => {
  const [products, counts] = await Promise.all([
    Product.find({}).select('name images isActive').sort({ 'name.en': 1 }).limit(2000).lean(),
    Order.aggregate([
      { $match: listFilter(req.query, { skipProduct: true }) },
      { $project: { p: { $setUnion: [{ $ifNull: ['$items.product', []] }, []] } } }, // each product once per order
      { $unwind: '$p' },
      { $group: { _id: '$p', orders: { $sum: 1 } } },
    ]),
  ])
  const countOf = new Map(counts.map((c) => [String(c._id), c.orders]))
  res.json(products.map((p) => ({
    id: String(p._id),
    name: p.name?.en || p.name?.ar || '(no name)',
    nameAr: p.name?.ar || '',
    image: p.images?.[0]?.url || '',
    active: p.isActive !== false,
    orders: countOf.get(String(p._id)) || 0,
  })))
}))

// orders and revenue per ad (and the values for the campaign / ad filter)
router.get('/by-ad', protect, asyncHandler(async (req, res) => {
  const r = parseRange(req.query) // Part 1: from / to; else the old days=N (last N x 24 h)
  const days = r ? r.days : Math.min(365, Math.max(1, Number(req.query.days) || 30))
  const since = r ? r.start : new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const until = r ? r.end : new Date(8.64e15)
  const orders = await Order.find({ createdAt: { $gte: since, $lt: until }, source: 'website' })
    .select('attribution utm total status').limit(20000).lean()

  const rows = new Map()
  for (const o of orders) {
    const k = adKeyOf(o)
    const id = [k.campaignId || k.campaign, k.adsetId || k.adset, k.adId || k.ad].join('|')
    // revenue = DELIVERED orders only; pending = orders still open (information only, never revenue)
    const r = rows.get(id) || { ...k, orders: 0, delivered: 0, cancelled: 0, revenue: 0, deliveredRevenue: 0, pending: 0 }
    r.orders += 1
    if (o.status === 'delivered') { r.delivered += 1; r.deliveredRevenue += o.total || 0; r.revenue += o.total || 0 }
    else if (['cancelled', 'returned'].includes(o.status)) r.cancelled += 1
    else r.pending += o.total || 0
    rows.set(id, r)
  }
  const list = [...rows.values()]
    .map((r) => ({ ...r, revenue: r2(r.revenue), deliveredRevenue: r2(r.deliveredRevenue), pending: r2(r.pending), noAd: !r.campaign && !r.campaignId && !r.ad && !r.adId }))
    .sort((a, b) => b.revenue - a.revenue)
  res.json({ days, rows: list, ...(r ? { range: rangeInfo(r, "by order date (website orders placed in the range; revenue = the delivered ones)") } : {}) })
}))

// orders and revenue per ad angle (website orders)
router.get('/by-angle', protect, asyncHandler(async (req, res) => {
  const r = parseRange(req.query) // Part 1: from / to; else the old days=N (last N x 24 h)
  const days = r ? r.days : Math.min(365, Math.max(1, Number(req.query.days) || 30))
  const since = r ? r.start : new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const until = r ? r.end : new Date(8.64e15)
  const rows = await Order.aggregate([
    { $match: { createdAt: { $gte: since, $lt: until }, source: 'website' } },
    {
      $group: {
        _id: { slug: '$angle.slug', product: '$angle.product' },
        orders: { $sum: 1 },
        delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
        cancelled: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'returned']] }, 1, 0] } },
        revenue: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$total', 0] } }, // delivered only
        pending: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'cancelled', 'returned']] }, 0, '$total'] } },
      },
    },
    { $sort: { revenue: -1 } },
  ])
  const names = await Product.find({ _id: { $in: rows.map((r) => r._id.product).filter(Boolean) } }).select('name lifecycle').lean().then(archivedLabels)
  const nameOf = Object.fromEntries(names.map((p) => [String(p._id), p.name?.en]))
  res.json({
    days, ...(r ? { range: rangeInfo(r, "by order date (website orders placed in the range; revenue = the delivered ones)") } : {}),
    rows: rows.map((r) => ({
      slug: r._id.slug || null,
      product: r._id.product ? nameOf[String(r._id.product)] || 'Deleted product' : null,
      orders: r.orders, delivered: r.delivered, cancelled: r.cancelled, revenue: r2(r.revenue), pending: r2(r.pending),
    })),
  })
}))

// several orders at once (packing slips and labels), at most 200
router.get('/by-ids', protect, asyncHandler(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter((id) => mongoose.isValidObjectId(id)).slice(0, 200)
  res.json(await Order.find({ _id: { $in: ids } }).lean())
}))

router.get('/:id', protect, asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id).populate('items.product', 'slug isActive lifecycle').lean()
  if (!order) return res.status(404).json({ message: 'Order not found' })
  res.json(await withRealCost(order))
}))

// one status change (also used by the bulk change, so both behave the same)
//   opts.restock: when the order is closed (cancelled / failed), put its units back in stock (default yes)
//   opts.reason / opts.reasonNote: required for "Failed / returned"
// Units are never returned twice: order.stockReleased remembers whether they are back in stock.
const CLOSED = ['cancelled', 'returned']
const releasedNow = (o) => o.stockReleased ?? (CLOSED.includes(o.status) && o.stockTaken !== false) // older orders
export async function applyStatus(order, status, note, opts = {}) {
  const { restock = true, reason, reasonNote, by } = opts
  if (status === 'returned' && !FAIL_REASONS.includes(reason)) throw httpError(400, 'Choose why the delivery failed')
  const released = releasedNow(order)
  const toClosed = CLOSED.includes(status)
  // stock moved by THIS change (undone if the order was edited in the meantime: see the save below)
  const moved = []

  if (toClosed && order.stockTaken !== false && !released && restock) {
    for (const it of order.items) {
      if (!it.product) continue
      await releaseStock(it.product, it.variantName, it.qty) // put items back
      moved.push({ back: true, product: it.product, variantName: it.variantName, qty: it.qty })
      for (const a of it.addons || []) {
        if (!a.tracked) continue
        await releaseAddon(it.product, a.addon, a.qty) // and their add-ons
        moved.push({ back: true, product: it.product, addon: a.addon, qty: a.qty })
      }
    }
    order.stockReleased = true
  }
  // re-opening an order whose units went back to stock: take them again
  // (all or nothing; if something is no longer in stock the status is not changed)
  if (!toClosed && order.stockTaken !== false && released) {
    const taken = []
    const undo = async () => {
      for (const t of taken) {
        if (t.addon) await releaseAddon(t.product, t.addon, t.qty)
        else await releaseStock(t.product, t.variantName, t.qty)
      }
    }
    for (const it of order.items) {
      if (!it.product) continue
      if (!(await reserveStock(it.product, it.variantName, it.qty))) {
        await undo()
        throw httpError(409, `Not enough stock to re-open ${order.orderNumber}: ${it.name}${it.variantName ? ` (${it.variantName})` : ''}`)
      }
      taken.push({ product: it.product, variantName: it.variantName, qty: it.qty })
      for (const a of it.addons || []) {
        if (!a.tracked) continue
        const got = await retakeAddon(it.product, a.addon, a.qty)
        if (got === false) {
          await undo()
          throw httpError(409, `Not enough stock to re-open ${order.orderNumber}: ${a.name} (add-on)`)
        }
        if (got === 'taken') taken.push({ product: it.product, addon: a.addon, qty: a.qty })
      }
    }
    moved.push(...taken)
    order.stockReleased = false
  }
  if (toClosed && order.stockReleased === undefined) order.stockReleased = released

  if (status === 'returned') {
    order.failure = {
      reason, note: reasonNote ? String(reasonNote).slice(0, 300) : undefined,
      at: new Date(), by, restocked: !!order.stockReleased,
    }
  } else if (order.status === 'returned') {
    order.failure = undefined // no longer a failed delivery (the history keeps the old reason)
  }
  const label = status === 'returned' ? `Failed: ${reason}${reasonNote ? ` (${String(reasonNote).slice(0, 120)})` : ''}` : undefined
  order.status = status
  order.deliveredAt = status === 'delivered' ? new Date() : undefined
  order.statusHistory.push({ status, note: [note, label].filter(Boolean).join(' · ') || undefined, by })
  // saved only if the order was not edited since it was loaded (Edit order changes the lines and their stock):
  // otherwise the stock moved above is put back as it was and the change is refused ("reload")
  order.$where = { editVersion: order.editVersion > 0 ? order.editVersion : { $in: [null, 0] } }
  try {
    await order.save()
  } catch (e) {
    // edited meanwhile: the save filter (editVersion) matched nothing; Mongoose names it VersionError when the
    // status history array was changed too, DocumentNotFoundError otherwise
    if (e?.name !== 'DocumentNotFoundError' && e?.name !== 'VersionError') throw e
    for (const m of moved.reverse()) {
      if (m.back) {
        if (m.addon) await retakeAddon(m.product, m.addon, m.qty)
        else await reserveStock(m.product, m.variantName, m.qty)
      } else if (m.addon) await releaseAddon(m.product, m.addon, m.qty)
      else await releaseStock(m.product, m.variantName, m.qty)
    }
    throw httpError(409, `${order.orderNumber} was edited a moment ago. Reload it and change the status again.`)
  }
  // a delivered order: the Dashboard goal alerts (50 / 80 / 100 %) are checked shortly after
  if (status === 'delivered') goalCheckSoon()
}

const statusBody = z.object({
  status: z.enum(ORDER_STATUSES),
  note: z.string().max(300).optional(),
  reason: z.enum(FAIL_REASONS).optional(),
  reasonNote: z.string().trim().max(300).optional(),
  restock: z.boolean().default(true),
})
const whoOf = (req) => req.admin?.name || req.admin?.email || 'admin'

// change the status of several orders at once (one failed reason for all)
router.patch('/bulk-status', protect, asyncHandler(async (req, res) => {
  const { ids } = req.body
  const body = statusBody.parse(req.body)
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200) throw httpError(400, 'Choose between 1 and 200 orders')
  if (body.status === 'returned' && !body.reason) throw httpError(400, 'Choose why the delivery failed')
  const valid = ids.map(String).filter((id) => mongoose.isValidObjectId(id))
  const orders = await Order.find({ _id: { $in: valid } })
  let changed = 0
  const failed = []
  for (const order of orders) {
    if (order.status === body.status) continue
    try {
      await applyStatus(order, body.status, body.note || 'Bulk change', { ...body, by: whoOf(req) })
      changed += 1
    } catch (e) {
      if (e.status !== 409) throw e
      failed.push(e.message)
    }
  }
  res.json({ changed, skipped: orders.length - changed - failed.length, failed })
}))

router.patch('/:id/status', protect, asyncHandler(async (req, res) => {
  const body = statusBody.parse(req.body)
  const order = await Order.findById(req.params.id)
  if (!order) return res.status(404).json({ message: 'Order not found' })

  await applyStatus(order, body.status, body.note, { ...body, by: whoOf(req) })
  await order.populate('items.product', 'slug isActive lifecycle')
  res.json(await withRealCost(order.toObject()))
}))

router.patch('/:id/notes', protect, asyncHandler(async (req, res) => {
  const order = await Order.findByIdAndUpdate(
    req.params.id, { adminNotes: String(req.body.adminNotes || '') }, { returnDocument: 'after' })
  if (!order) return res.status(404).json({ message: 'Order not found' })
  await order.populate('items.product', 'slug isActive lifecycle')
  res.json(await withRealCost(order.toObject()))
}))

// what delivery cost you for this order
router.patch('/:id/costs', protect, asyncHandler(async (req, res) => {
  const shippingCost = Number(req.body.shippingCost)
  if (!Number.isFinite(shippingCost) || shippingCost < 0) throw httpError(400, 'Invalid shipping cost')
  const order = await Order.findByIdAndUpdate(req.params.id, { shippingCost }, { returnDocument: 'after' })
  if (!order) return res.status(404).json({ message: 'Order not found' })
  await order.populate('items.product', 'slug isActive lifecycle')
  res.json(await withRealCost(order.toObject()))
}))

export default router