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
import { isLimited, reserveAddon, releaseAddon, MAX_ADDONS, MAX_ADDON_QTY } from '../../utils/addons.js'

const router = Router()
router.use(protect)

const r2 = (n) => Math.round(n * 100) / 100
const CLOSED = ['cancelled', 'returned']
const code = z.string().trim().max(10).regex(/^[0-9A-Za-z/-]*$/, 'Use letters, numbers, / or -').optional()

const itemSchema = z.object({
  productId: z.string().length(24),
  variantName: z.string().max(100).optional(),
  qty: z.number().int().min(1).max(1000),
  price: z.number().min(0).max(1000000),
  cost: z.number().min(0).max(1000000).optional(),
  // paid add-ons of the product (price: what you charged; empty = the add-on price)
  addons: z.array(z.object({
    id: z.string().regex(/^[a-f0-9]{24}$/i),
    qty: z.number().int().min(1).max(MAX_ADDON_QTY),
    price: z.number().min(0).max(1000000).optional(),
  })).max(MAX_ADDONS).optional(),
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
  deliveryFee: z.number().min(0).max(100000).default(0),
  discount: z.number().min(0).max(1000000).default(0),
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

  const closed = CLOSED.includes(data.status)
  const takeStock = data.takeStock && !closed
  const reserved = []

  try {
    const ids = [...new Set(data.items.map((i) => i.productId))]
    const products = await Product.find({ _id: { $in: ids } }).select('+costPrice +variants.cost +addons.cost')
    const byId = new Map(products.map((p) => [String(p._id), p]))

    const lines = []
    for (const it of data.items) {
      const p = byId.get(it.productId)
      if (!p) throw httpError(400, 'A product was not found')

      let variant = null
      if (p.variants.length) {
        variant = p.variants.find((v) => v.name === it.variantName)
        if (!variant) throw httpError(400, `Choose an option for ${p.name.en}`)
      }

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
          addon: a._id, name: a.name.en, nameAr: a.name.ar || undefined, price: want.price ?? a.price,
          cost: a.cost || 0, qty: want.qty, tracked: tracked || undefined,
        })
      }

      lines.push({
        ...(addons.length ? { addons } : {}),
        product: p._id,
        name: p.name.en,
        variantName: variant?.name,
        ...comboDetails(p, variant),
        price: it.price,
        cost: it.cost ?? ownCost(variant) ?? p.costPrice ?? 0,
        qty: it.qty,
        image: variant?.image || p.images?.[0]?.url,
      })
    }

    const subtotal = r2(lines.reduce((s, l) => s + l.price * l.qty, 0))
    const discount = Math.min(data.discount, subtotal)
    const addonsTotal = r2(lines.reduce((s, l) => s + (l.addons || []).reduce((t, a) => t + a.price * a.qty, 0), 0))
    const when = past ? new Date(`${data.date}T12:00:00+03:00`) : null

    // orders taken now (not past sales) are labelled with the live sales event, if any (display only)
    const live = past ? null : await liveEvent().catch(() => null)
    // same flags as website orders (past sales are not checked); "Needs confirmation" only when you left the status on New
    const flags = past || data.customer.phone === 'N/A' ? {} : await orderFlags(data.customer.phone).catch(() => ({}))
    const settings = await Settings.findOne({ key: 'main' }).select('holdFlagged').lean()
    const hold = !past && data.status === 'new' && !!settings?.holdFlagged && isFlagged(flags)
    const order = new Order({
      flags: { ...flags, held: hold },
      event: live ? { id: live._id, name: live.name?.en } : undefined,
      customer: data.customer,
      items: lines,
      subtotal,
      ...(lines.some((l) => l.addons) ? { addonsTotal } : {}),
      discount,
      deliveryFee: data.deliveryFee,
      total: r2(subtotal - discount + addonsTotal + data.deliveryFee),
      shippingCost: data.shippingCost,
      status: hold ? 'on_hold' : data.status,
      source: data.source,
      adminNotes: data.adminNotes,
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

    res.status(201).json({ id: order._id, orderNumber: order.orderNumber, total: order.total, flags: order.flags, status: order.status })
  } catch (err) {
    for (const r of reserved) {
      if (r.addonId) await releaseAddon(r.id, r.addonId, r.qty)
      else await releaseStock(r.id, r.variantName, r.qty)
    }
    throw err
  }
}))

export default router