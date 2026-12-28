import crypto from 'node:crypto'
import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import Order, { ORDER_STATUSES } from './order.model.js'
import Product from '../products/product.model.js'
import Lead from '../leads/lead.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { reserveStock, releaseStock } from '../../utils/stock.js'
import { liveEvent } from '../events/event.routes.js'
import { normalizeQatarPhone, PHONE_MESSAGE } from '../../utils/phone.js'
import { orderFlags, isFlagged } from '../../utils/orderFlags.js'
import Settings from '../settings/settings.model.js'
import { reserveAddon, releaseAddon, MAX_ADDONS, MAX_ADDON_QTY } from '../../utils/addons.js'
import { withRealCost } from '../../utils/realCost.js'
import { ADMIN_MAX_QTY } from '../../utils/pricing.js'
import { notifyNewOrder } from '../push/push.service.js'
import { resolveArea, withArea, areaFee } from '../../utils/areas.js'
import { goalCheckSoon } from '../goals/goals.js'
import {
  CLOSED, EDITABLE, LOCKED, MAX_LOG, money2, code, strictLine, strictCustomer, locationUrl,
  planLines, giftLine, totalsOf, finalLine, diffOrder, costsOf, isGiftLine,
} from './orderBuilder.js'

const router = Router()
router.use(protect)

const itemSchema = z.object({
  productId: z.string().length(24),
  variantName: z.string().max(100).optional(),
  // Register / Edit an order (trusted admin): NOT limited by the anti-spam limit, only a sane technical ceiling
  qty: z.number().int().min(1).max(ADMIN_MAX_QTY), // bundle-only products: the number of bundles
  bundle: z.number().int().min(1).max(100).optional(), // bundle-only products: the bundle size chosen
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
    // the delivery area (config/areas.js): a key of the list or "other" with the typed text (utils/areas.js resolveArea)
    areaKey: z.string().max(60).optional(),
    areaOther: z.string().max(300).optional(),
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

const whoOf = (req) => req.admin?.name || req.admin?.email || 'admin'
const isId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v) && /^[a-f0-9]{24}$/i.test(v)

// phone: normalised to +974XXXXXXXX; anything else only when you tick "use this number anyway"
function checkPhone(typed, phoneOverride) {
  if (!typed) return 'N/A'
  const n = normalizeQatarPhone(typed)
  if (n) return n
  if (phoneOverride) return typed.replace(/[^\d+]/g, '').slice(0, 20) || 'N/A'
  throw httpError(400, `${PHONE_MESSAGE} (or tick "Use this number anyway")`)
}

const overriddenOf = (data) => data.totalOverride !== undefined || data.items.some((i) => i.priceOverride !== undefined)
function checkOverrideReason(data) {
  const overridden = overriddenOf(data)
  if (overridden && (data.overrideReason || '').length < 3) throw httpError(400, 'Give a short reason for the price you changed by hand')
  return overridden
}

// creates one order from the admin (Register an order, Convert to order). Stock: all or nothing (given back if
// anything fails). extra: { source, recovered, status } for a converted unfinished checkout.
async function createManualOrder(data, extra = {}) {
  const past = !!data.date
  const overridden = checkOverrideReason(data)
  const closed = CLOSED.includes(data.status)
  const takeStock = data.takeStock && !closed
  const reserved = []

  try {
    const settings = (await Settings.findOne({ key: 'main' }).select('holdFlagged deliveryFee freeDeliveryThreshold areaSettings').lean()) || {}
    // the area (optional here): a key of the list or "other" with a text; the names come from the list
    if (data.customer.areaKey) data.customer = withArea(data.customer, resolveArea(settings, data.customer.areaKey, data.customer.areaOther))
    else delete data.customer.areaOther
    const plan = await planLines(data.items)
    const notes = [...plan.notes]

    // stock, line by line (the product, then its limited add-ons), then the free gifts
    const lines = []
    for (const [k, l] of plan.lines.entries()) {
      const row = plan.rows[k]
      if (takeStock) {
        if (!(await reserveStock(l.product, l.variantName, l.qty))) {
          throw httpError(409, `Not enough stock: ${row.product.name.en}${row.variant ? ` (${row.variant.name})` : ''}`)
        }
        reserved.push({ id: l.product, variantName: l.variantName, qty: l.qty })
        for (const a of l.addons || []) {
          if (!a._limited) continue
          if (!(await reserveAddon(l.product, a.addon, a.qty))) throw httpError(409, `Not enough stock: ${a.name} (add-on of ${row.product.name.en})`)
          reserved.push({ id: l.product, addonId: a.addon, qty: a.qty })
        }
      }
      lines.push(finalLine(l, takeStock))
    }
    for (const { gift, qty } of plan.gifts) {
      if (takeStock && !(await reserveStock(gift._id, undefined, qty))) {
        notes.push(`Free gift not included (unavailable): ${gift.name?.en} x${qty}`)
        continue
      }
      if (takeStock) reserved.push({ id: gift._id, variantName: undefined, qty })
      lines.push(giftLine(gift, qty))
    }

    const t = totalsOf({ lines, priced: plan.priced, rows: plan.rows, discount: data.discount, totalOverride: data.totalOverride, settings, areaFee: areaFee(settings, data.customer.areaKey) })
    if (overridden) notes.push(`Manual price: ${data.overrideReason} (automatic total QAR ${t.autoTotal}, charged QAR ${t.total})`)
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
      subtotal: t.subtotal,
      ...(lines.some((l) => l.addons) ? { addonsTotal: t.addonsTotal } : {}),
      discount: t.discount,
      deliveryFee: t.deliveryFee,
      total: t.total,
      ...(overridden ? { manualPrice: { on: true, reason: data.overrideReason, autoTotal: t.autoTotal, ...(data.totalOverride !== undefined ? { totalOverride: data.totalOverride } : {}) } } : {}),
      shippingCost: data.shippingCost,
      status: hold ? 'on_hold' : data.status,
      source: extra.source || data.source,
      ...(extra.recovered ? { recovered: extra.recovered } : {}),
      adminNotes: [data.adminNotes, ...notes].filter(Boolean).join('\n') || undefined,
      stockTaken: takeStock,
    })
    if (data.status === 'delivered') order.deliveredAt = when || new Date()
    order.$locals.skipNotify = true // you register it yourself: no automatic WhatsApp message
    await order.save()

    if (data.status === 'delivered') goalCheckSoon() // the Dashboard goal alerts
    // a past sale keeps its real date (so your charts and profit land on the right day)
    if (when) await Order.updateOne({ _id: order._id }, { createdAt: when, updatedAt: when }, { timestamps: false })

    // sales you did not take from stock still count as "sold"
    if (!takeStock && !closed) {
      for (const l of lines) await Product.updateOne({ _id: l.product }, { $inc: { soldCount: l.qty } })
    }
    return { order, autoTotal: t.autoTotal, overridden }
  } catch (err) {
    for (const r of reserved) {
      if (r.addonId) await releaseAddon(r.id, r.addonId, r.qty)
      else await releaseStock(r.id, r.variantName, r.qty)
    }
    throw err
  }
}

// register an order you took on WhatsApp / Messenger / phone, or a past sale
router.post('/', asyncHandler(async (req, res) => {
  const data = schema.parse(req.body)
  data.customer.phone = checkPhone(data.customer.phone, data.phoneOverride)
  if (!data.date && data.customer.phone === 'N/A') throw httpError(400, 'Enter the customer mobile number')
  const { order, autoTotal, overridden } = await createManualOrder(data)
  res.status(201).json({ id: order._id, orderNumber: order.orderNumber, total: order.total, autoTotal, manualPrice: !!overridden, flags: order.flags, status: order.status })
}))

// ======================= EDIT ORDER =======================
// Every status before "Delivered" can be edited. Prices are recalculated here (the storefront rules); a price typed
// by hand needs a reason. Stock: the old lines are given back and the new lines taken in ONE transaction (all or
// nothing), only when the order took stock. version = the order's editVersion when the page was opened: a stale edit
// is refused ("this order changed, reload").
const editSchema = z.object({
  version: z.number().int().min(0),
  customer: strictCustomer,
  phoneOverride: z.boolean().default(false),
  location: z.object({ url: locationUrl }).strict().optional(),
  items: z.array(strictLine).min(1).max(50),
  discount: z.number().finite().min(0).max(1000000).default(0),
  totalOverride: money2.optional(),
  overrideReason: z.string().trim().max(200).optional(),
  editReason: z.string().trim().max(300).optional(),
  confirmOut: z.boolean().default(false), // "it is already out for delivery: save anyway"
}).strict()

const editLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many edits, wait a minute' } })
const conflict = () => httpError(409, 'This order changed since you opened it. Reload it and make your change again.')
const versionMatch = (v) => (v > 0 ? v : { $in: [null, 0] })
const releasedNow = (o) => o.stockReleased ?? (CLOSED.includes(o.status) && o.stockTaken !== false)

router.put('/:id', editLimiter, asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(404, 'Order not found')
  const data = editSchema.parse(req.body)
  const order = await Order.findById(req.params.id).lean()
  if (!order) throw httpError(404, 'Order not found')
  if (LOCKED.includes(order.status)) {
    throw httpError(409, `${order.orderNumber} is ${order.status === 'returned' ? 'failed / returned' : order.status}: it can no longer be edited. Use "Duplicate as new order" instead.`)
  }
  if ((order.editVersion || 0) !== data.version) throw conflict()
  if (order.status === 'out_for_delivery' && !data.confirmOut) {
    throw httpError(409, 'This order is already out for delivery. Confirm that you want to change it.')
  }
  data.customer.phone = checkPhone(data.customer.phone, data.phoneOverride)
  if (data.customer.phone === 'N/A') throw httpError(400, 'Enter the customer mobile number')
  const overridden = checkOverrideReason(data)

  const settings = (await Settings.findOne({ key: 'main' }).select('deliveryFee freeDeliveryThreshold areaSettings').lean()) || {}
  // the area: a key of the list (the order's own area stays valid even if it was switched off since) or "other";
  // without a key the order keeps the area text it has (older orders), exactly as before
  if (data.customer.areaKey) data.customer = withArea(data.customer, resolveArea(settings, data.customer.areaKey, data.customer.areaOther, { keep: order.customer?.areaKey }))
  else delete data.customer.areaOther
  const plan = await planLines(data.items, { keepCosts: costsOf(order.items) })
  const takesStock = order.stockTaken !== false && !releasedNow(order)
  const by = whoOf(req)
  let result

  const session = await mongoose.startSession()
  try {
    await session.withTransaction(async () => {
      // the order as it is NOW, inside the transaction (a status change or another edit in between = refused)
      const fresh = await Order.findOne({ _id: order._id, status: { $in: EDITABLE }, editVersion: versionMatch(data.version) }).session(session).lean()
      if (!fresh) throw conflict()
      const notes = [...plan.notes]
      const lines = []
      if (takesStock) {
        // 1) give back the old lines (products, their limited add-ons, free gifts)
        for (const it of fresh.items) {
          if (!it.product) continue
          await releaseStock(it.product, it.variantName, it.qty, session)
          for (const a of it.addons || []) if (a.tracked) await releaseAddon(it.product, a.addon, a.qty, session)
        }
      } else if (fresh.stockTaken === false) {
        // not taken from stock: "sold" still follows the lines (as when it was registered)
        for (const it of fresh.items) if (it.product) await Product.updateOne({ _id: it.product }, { $inc: { soldCount: -it.qty } }, { session })
      }
      // 2) take the new lines (refused, and everything undone, when a quantity is not available)
      for (const [k, l] of plan.lines.entries()) {
        const row = plan.rows[k]
        if (takesStock) {
          if (!(await reserveStock(l.product, l.variantName, l.qty, session))) {
            const left = row.variant ? row.variant.stock : row.product.stock
            throw httpError(409, `Not enough stock: ${row.product.name.en}${row.variant ? ` (${row.variant.name})` : ''}. Available with this order's own units given back: ${Math.max(0, await availableWithOwn(fresh, row, session, left))}.`)
          }
          for (const a of l.addons || []) {
            if (a._limited && !(await reserveAddon(l.product, a.addon, a.qty, session))) {
              throw httpError(409, `Not enough stock: ${a.name} (add-on of ${row.product.name.en})`)
            }
          }
        } else if (fresh.stockTaken === false) {
          await Product.updateOne({ _id: l.product }, { $inc: { soldCount: l.qty } }, { session })
        }
        lines.push(finalLine(l, takesStock))
      }
      for (const { gift, qty } of plan.gifts) {
        if (takesStock && !(await reserveStock(gift._id, undefined, qty, session))) {
          notes.push(`Free gift not included (unavailable): ${gift.name?.en} x${qty}`)
          continue
        }
        if (!takesStock && fresh.stockTaken === false) await Product.updateOne({ _id: gift._id }, { $inc: { soldCount: qty } }, { session })
        lines.push(giftLine(gift, qty))
      }

      const t = totalsOf({ lines, priced: plan.priced, rows: plan.rows, discount: data.discount, totalOverride: data.totalOverride, settings, areaFee: areaFee(settings, data.customer.areaKey) })
      const manualPrice = overridden ? { on: true, reason: data.overrideReason, autoTotal: t.autoTotal, ...(data.totalOverride !== undefined ? { totalOverride: data.totalOverride } : {}) } : undefined
      const hasAddons = lines.some((l) => l.addons)
      const customer = { ...data.customer }
      for (const k of Object.keys(customer)) if (customer[k] === '') delete customer[k]
      const urlNow = fresh.location?.url || ''
      const urlNext = data.location ? data.location.url : urlNow
      const after = {
        customer, items: lines, location: { url: urlNext },
        subtotal: t.subtotal, addonsTotal: hasAddons ? t.addonsTotal : undefined, discount: t.discount, deliveryFee: t.deliveryFee, total: t.total, manualPrice,
      }
      const changes = diffOrder(fresh, after)
      if (!changes.length && !data.editReason) throw httpError(400, 'Nothing changed.')

      const $set = { customer, items: lines, subtotal: t.subtotal, discount: t.discount, deliveryFee: t.deliveryFee, total: t.total }
      const $unset = {}
      if (hasAddons) $set.addonsTotal = t.addonsTotal
      else if (fresh.addonsTotal !== undefined) $unset.addonsTotal = 1
      if (manualPrice) $set.manualPrice = manualPrice
      else if (fresh.manualPrice) $unset.manualPrice = 1
      if (urlNext !== urlNow) {
        // a new link replaces the place received by WhatsApp (its old link stays in the edit log)
        if (urlNext) $set.location = { url: urlNext, receivedAt: new Date() }
        else $unset.location = 1
      }
      if (notes.length) $set.adminNotes = [fresh.adminNotes, ...notes].filter(Boolean).join('\n').slice(0, 2000)
      const entry = { at: new Date(), by, ...(data.editReason ? { reason: data.editReason } : {}), changes }

      const upd = await Order.updateOne(
        { _id: fresh._id, status: { $in: EDITABLE }, editVersion: versionMatch(data.version) },
        { $set, ...(Object.keys($unset).length ? { $unset } : {}), $inc: { editVersion: 1 }, $push: { editLog: { $each: [entry], $slice: -MAX_LOG } } },
        { session },
      )
      if (upd.matchedCount !== 1) throw conflict()
      result = { before: { total: fresh.total }, after: t, changes: changes.length }
    })
  } finally {
    await session.endSession()
  }

  const saved = await Order.findById(order._id).populate('items.product', 'slug isActive lifecycle').lean()
  res.json({ order: await withRealCost(saved), oldTotal: result.before.total, newTotal: saved.total, difference: Math.round((saved.total - (result.before.total || 0)) * 100) / 100 })
}))

// what this line could have at most: the stock now (inside the transaction, after the order's own units went back)
async function availableWithOwn(fresh, row, session, fallback) {
  try {
    const p = await Product.findById(row.product._id).select('stock variants.name variants.stock').session(session).lean()
    if (!p) return fallback
    return row.variant ? (p.variants || []).find((v) => v.name === row.variant.name)?.stock ?? 0 : p.stock
  } catch {
    return fallback
  }
}

// ======================= CONVERT AN UNFINISHED CHECKOUT TO AN ORDER =======================
// The same checks and prices as "Register an order" (status New, stock taken, source "recovered"). The lead is claimed
// first (one atomic update): a second click or a second admin gets "already converted" with the order number.
const convertSchema = z.object({
  customer: strictCustomer,
  phoneOverride: z.boolean().default(false),
  items: z.array(strictLine).min(1).max(50),
  discount: z.number().finite().min(0).max(1000000).default(0),
  totalOverride: money2.optional(),
  overrideReason: z.string().trim().max(200).optional(),
  shippingCost: z.number().finite().min(0).max(100000).default(0),
  adminNotes: z.string().trim().max(500).optional(),
}).strict()

const CLAIM_MS = 2 * 60 * 1000 // a claim left by a crashed request is taken over after 2 minutes
const convertLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests, wait a minute' } })

router.post('/from-lead/:leadId', convertLimiter, asyncHandler(async (req, res) => {
  if (!isId(req.params.leadId)) throw httpError(404, 'Unfinished order not found')
  const data = convertSchema.parse(req.body)
  data.customer.phone = checkPhone(data.customer.phone, data.phoneOverride)
  if (data.customer.phone === 'N/A') throw httpError(400, 'Enter the customer mobile number')
  checkOverrideReason(data)

  const token = crypto.randomUUID()
  const now = new Date()
  const lead = await Lead.findOneAndUpdate(
    { _id: req.params.leadId, status: { $ne: 'converted' }, $or: [{ converting: { $exists: false } }, { converting: null }, { 'converting.at': { $lt: new Date(now - CLAIM_MS) } }] },
    { $set: { converting: { token, at: now } } },
    // the claim is a lock, not a change of the record: "updated" (and the 30-day expiry) stay as they were
    { returnDocument: 'after', timestamps: false },
  ).lean()
  if (!lead) {
    const existing = await Lead.findById(req.params.leadId).select('status converted converting').lean()
    if (!existing) throw httpError(404, 'Unfinished order not found')
    if (existing.status === 'converted' && existing.converted?.order) {
      throw Object.assign(httpError(409, `Already converted to order ${existing.converted.orderNumber}.`), { payload: { order: { id: String(existing.converted.order), orderNumber: existing.converted.orderNumber } } })
    }
    throw httpError(409, 'Another admin is converting this unfinished order right now. Reload in a moment.')
  }

  let order
  try {
    const by = whoOf(req)
    ;({ order } = await createManualOrder(
      { ...data, status: 'new', takeStock: true, source: 'recovered' },
      { source: 'recovered', recovered: { lead: lead._id, at: now, by, ...(typeof lead.total === 'number' ? { checkoutTotal: lead.total } : {}) } },
    ))
    await Lead.updateOne(
      { _id: lead._id, 'converting.token': token },
      { $set: { status: 'converted', converted: { order: order._id, orderNumber: order.orderNumber, at: new Date(), by } }, $unset: { converting: 1 } },
    )
  } catch (err) {
    // nothing was created: the lead is free again, exactly as it was
    await Lead.updateOne({ _id: lead._id, 'converting.token': token }, { $unset: { converting: 1 } }, { timestamps: false }).catch(() => {})
    throw err
  }
  notifyNewOrder(order, 'recovered') // web push (fire and forget, never delays or breaks the answer)
  res.status(201).json({ id: order._id, orderNumber: order.orderNumber, total: order.total, status: order.status })
}))

export { isGiftLine }
export default router
