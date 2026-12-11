import { Router } from 'express'
import { z } from 'zod'
import Order, { ORDER_STATUSES } from './order.model.js'
import Product from '../products/product.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { reserveStock, releaseStock } from '../../utils/stock.js'
import { comboDetails, ownCost } from '../../utils/options.js'
import { liveEvent } from '../events/event.routes.js'
import { normalizeQatarPhone, PHONE_MESSAGE } from '../../utils/phone.js'
import { orderFlags, isFlagged } from '../../utils/orderFlags.js'
import Settings from '../settings/settings.model.js'
import { isLimited, reserveAddon, releaseAddon, missingChoice, MAX_ADDONS, MAX_ADDON_QTY } from '../../utils/addons.js'
import { isPooled, priceOrderRows, giftQuantities, deliveryFeeFor } from '../../utils/orderPricing.js'

const router = Router()
router.use(protect)

const r2 = (n) => Math.round(n * 100) / 100
const CLOSED = ['cancelled', 'returned']
const code = z.string().trim().max(10).regex(/^[0-9A-Za-z/-]*$/, 'Use letters, numbers, / or -').optional()

// Part 3: a price typed by hand (a whole line, or the whole order): a number, 0 or more, at most 2 decimals, at most
// QAR 100,000. Anything else is refused (never applied silently).
const MAX_OVERRIDE = 100000
const money2 = z.number().finite().min(0, 'A price cannot be negative').max(MAX_OVERRIDE, `At most QAR ${MAX_OVERRIDE}`)
  .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'Use at most 2 decimals')

const itemSchema = z.object({
  productId: z.string().length(24),
  variantName: z.string().max(100).optional(),
  qty: z.number().int().min(1).max(1000),
  // the price is ALWAYS calculated here (the storefront rules); a "price" sent by the page is ignored
  price: z.unknown().optional(),
  priceOverride: money2.optional(), // the line total you charged instead (needs a reason)
  cost: z.number().min(0).max(1000000).optional(),
  // paid add-ons of the product at their own price (as on the storefront; a sent price is ignored)
  addons: z.array(z.object({
    id: z.string().regex(/^[a-f0-9]{24}$/i),
    qty: z.number().int().min(1).max(MAX_ADDON_QTY),
    price: z.unknown().optional(),
  })).max(MAX_ADDONS).optional(),
  // "Without <add-on>" answers (the "customer must choose" rule)
  declined: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).max(MAX_ADDONS).optional(),
})

const schema = z.object({
  customer: z.object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().trim().max(40), // checked below (the admin can override the Qatar check)
    area: z.string().trim().max(80).optional(),
    zone: code,
    street: code,
    building: code,
    address: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
  items: z.array(itemSchema).min(1).max(50),
  deliveryFee: z.unknown().optional(), // ignored: the delivery fee follows the store rule (fee, free from the threshold)
  discount: z.number().min(0).max(1000000).default(0),
  totalOverride: money2.optional(), // the whole total you charged instead (needs a reason)
  overrideReason: z.string().trim().max(200).optional(),
  shippingCost: z.number().min(0).max(100000).default(0),
  status: z.enum(ORDER_STATUSES).default('new'),
  source: z.enum(['whatsapp', 'messenger', 'instagram', 'phone', 'other']).default('whatsapp'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // set for a past sale (Qatar date)
  takeStock: z.boolean().default(true),
  adminNotes: z.string().trim().max(500).optional(),
  phoneOverride: z.boolean().default(false), // keep a number that does not pass the Qatar check
})

// register an order you took on WhatsApp / Messenger / phone, or a past sale
router.post('/', asyncHandler(async (req, res) => {
  const data = schema.parse(req.body)
  const past = !!data.date
  // phone: normalised to +974XXXXXXXX; anything else only when you tick "use this number anyway"
  const typed = data.customer.phone
  if (!typed) data.customer.phone = 'N/A'
  else {
    const n = normalizeQatarPhone(typed)
    if (n) data.customer.phone = n
    else if (data.phoneOverride) data.customer.phone = typed.replace(/[^\d+]/g, '').slice(0, 20) || 'N/A'
    else throw httpError(400, `${PHONE_MESSAGE} (or tick "Use this number anyway")`)
  }
  if (!past && data.customer.phone === 'N/A') throw httpError(400, 'Enter the customer mobile number')

  const overridden = data.totalOverride !== undefined || data.items.some((i) => i.priceOverride !== undefined)
  if (overridden && (data.overrideReason || '').length < 3) throw httpError(400, 'Give a short reason for the price you changed by hand')

  const closed = CLOSED.includes(data.status)
  const takeStock = data.takeStock && !closed
  const reserved = []

  try {
    const settings = (await Settings.findOne({ key: 'main' }).select('holdFlagged deliveryFee freeDeliveryThreshold').lean()) || {}
    const notes = []
    const ids = [...new Set(data.items.map((i) => i.productId))]
    const products = await Product.find({ _id: { $in: ids } }).select('+costPrice +variants.cost +addons.cost')
    const byId = new Map(products.map((p) => [String(p._id), p]))

    // 1) the lines as on the storefront: option, pooled pack price, add-ons, "customer must choose"
    const rows = data.items.map((it) => {
      const p = byId.get(it.productId)
      if (!p) throw httpError(400, 'A product was not found')
      let variant = null
      if (p.variants.length) {
        variant = p.variants.find((v) => v.name === it.variantName)
        if (!variant) throw httpError(400, `Choose an option for ${p.name.en}`)
      }
      const extras = (it.addons || []).map((w) => {
        const a = (p.addons || []).find((x) => String(x._id) === w.id.toLowerCase())
        if (!a) throw httpError(400, `An add-on of ${p.name.en} was not found`)
        return { a }
      })
      const declined = (it.declined || []).map((id) => (p.addons || []).find((x) => String(x._id) === id.toLowerCase())).filter(Boolean)
      return { it, product: p, variant, qty: it.qty, pooled: isPooled(variant), extras, declined }
    })
    const missing = missingChoice(rows)
    if (missing) throw httpError(400, missing.en)
    const priced = priceOrderRows(rows) // the storefront's prices: product packs, or the option's own bundles (utils/orderPricing.js)

    const lines = []
    for (const [k, row] of rows.entries()) {
      const { it, variant } = row
      const p = row.product

      if (takeStock) {
        if (!(await reserveStock(p._id, variant?.name, it.qty))) {
          throw httpError(409, `Not enough stock: ${p.name.en}${variant ? ` (${variant.name})` : ''}`)
        }
        reserved.push({ id: p._id, variantName: variant?.name, qty: it.qty })
      }

      const addons = []
      for (const want of it.addons || []) {
        const a = (p.addons || []).find((x) => String(x._id) === want.id.toLowerCase())
        if (!a) throw httpError(400, `An add-on of ${p.name.en} was not found`)
        const tracked = takeStock && isLimited(a)
        if (tracked) {
          if (!(await reserveAddon(p._id, a._id, want.qty))) throw httpError(409, `Not enough stock: ${a.name.en} (add-on of ${p.name.en})`)
          reserved.push({ id: p._id, addonId: a._id, qty: want.qty })
        }
        addons.push({
          addon: a._id, name: a.name.en, nameAr: a.name.ar || undefined, price: a.price,
          cost: a.cost || 0, qty: want.qty, tracked: tracked || undefined,
        })
      }

      const { unit, auto: autoPrice, pack } = priced[k]
      const over = it.priceOverride
      lines.push({
        ...(addons.length ? { addons } : {}),
        ...(row.declined.length ? { declined: row.declined.map((a) => ({ addon: a._id, name: a.name.en, nameAr: a.name.ar || undefined })) } : {}),
        product: p._id,
        name: p.name.en,
        variantName: variant?.name,
        ...comboDetails(p, variant),
        price: over !== undefined ? over / it.qty : unit,
        autoPrice,
        ...(pack ? { pack } : {}), // the bundle used (snapshot)
        ...(over !== undefined ? { priceOverride: over } : {}),
        cost: it.cost ?? ownCost(variant) ?? p.costPrice ?? 0,
        qty: it.qty,
        image: variant?.image || p.images?.[0]?.url,
      })
    }

    // 2) free gifts for buying a product (the storefront rule); taken from stock only when you take stock
    const allQty = {}
    for (const row of rows) allQty[String(row.product._id)] = (allQty[String(row.product._id)] || 0) + row.it.qty
    for (const [giftId, qty] of giftQuantities(allQty, byId)) {
      const gift = await Product.findOne({ _id: giftId, isActive: true }).select('+costPrice')
      if (!gift || gift.variants.length || (takeStock && !(await reserveStock(gift._id, undefined, qty)))) {
        notes.push(`Free gift not included (unavailable): ${gift?.name?.en || giftId} x${qty}`)
        continue
      }
      if (takeStock) reserved.push({ id: gift._id, variantName: undefined, qty })
      lines.push({ product: gift._id, name: `${gift.name.en} (free gift)`, price: 0, autoPrice: 0, cost: gift.costPrice || 0, qty, image: gift.images?.[0]?.url })
    }

    // 3) totals: the storefront rules (paid add-ons never discounted; delivery free from the threshold)
    const addonsTotal = r2(lines.reduce((s, l) => s + (l.addons || []).reduce((t, a) => t + a.price * a.qty, 0), 0))
    // exact unit × pieces, rounded once (three lines of a shared 3-pack: 80, never 3 × 26.67 = 80.01)
    const autoSubtotal = r2(priced.reduce((s, x, k) => s + x.unit * rows[k].qty, 0))
    const subtotal = r2(lines.reduce((s, l) => s + l.price * l.qty, 0))
    const discount = Math.min(data.discount, subtotal)
    const deliveryFee = deliveryFeeFor(settings, r2(subtotal - discount), addonsTotal)
    const autoDiscount = Math.min(data.discount, autoSubtotal)
    const autoTotal = r2(autoSubtotal - autoDiscount + addonsTotal + deliveryFeeFor(settings, r2(autoSubtotal - autoDiscount), addonsTotal))
    const total = data.totalOverride !== undefined ? data.totalOverride : r2(subtotal - discount + addonsTotal + deliveryFee)
    if (overridden) notes.push(`Manual price: ${data.overrideReason} (automatic total QAR ${autoTotal}, charged QAR ${total})`)
    const when = past ? new Date(`${data.date}T12:00:00+03:00`) : null

    // orders taken now (not past sales) are labelled with the live sales event, if any (display only)
    const live = past ? null : await liveEvent().catch(() => null)
    // same flags as website orders (past sales are not checked); "Needs confirmation" only when you left the status on New
    const flags = past || data.customer.phone === 'N/A' ? {} : await orderFlags(data.customer.phone).catch(() => ({}))
    const hold = !past && data.status === 'new' && !!settings?.holdFlagged && isFlagged(flags)
    const order = new Order({
      flags: { ...flags, held: hold },
      event: live ? { id: live._id, name: live.name?.en } : undefined,
      customer: data.customer,
      items: lines,
      subtotal,
      ...(lines.some((l) => l.addons) ? { addonsTotal } : {}),
      discount,
      deliveryFee,
      total,
      ...(overridden ? { manualPrice: { on: true, reason: data.overrideReason, autoTotal, ...(data.totalOverride !== undefined ? { totalOverride: data.totalOverride } : {}) } } : {}),
      shippingCost: data.shippingCost,
      status: hold ? 'on_hold' : data.status,
      source: data.source,
      adminNotes: [data.adminNotes, ...notes].filter(Boolean).join('\n') || undefined,
      stockTaken: takeStock,
    })
    if (data.status === 'delivered') order.deliveredAt = when || new Date()
    order.$locals.skipNotify = true // you register it yourself: no automatic WhatsApp message
    await order.save()

    // a past sale keeps its real date (so your charts and profit land on the right day)
    if (when) await Order.updateOne({ _id: order._id }, { createdAt: when, updatedAt: when }, { timestamps: false })

    // sales you did not take from stock still count as "sold"
    if (!takeStock && !closed) {
      for (const l of lines) await Product.updateOne({ _id: l.product }, { $inc: { soldCount: l.qty } })
    }

    res.status(201).json({ id: order._id, orderNumber: order.orderNumber, total: order.total, autoTotal, manualPrice: !!overridden, flags: order.flags, status: order.status })
  } catch (err) {
    for (const r of reserved) {
      if (r.addonId) await releaseAddon(r.id, r.addonId, r.qty)
      else await releaseStock(r.id, r.variantName, r.qty)
    }
    throw err
  }
}))

export default router