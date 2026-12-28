import { Router } from 'express'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import mongoose from 'mongoose'
import Lead, { CONTACT_OUTCOMES } from './lead.model.js'
import Product from '../products/product.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { multi } from '../../utils/orderFilter.js'
import { protect } from '../../middleware/auth.js'

const router = Router()

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 40,
  message: { message: 'Too many requests, please try again later' },
})

import { qatarPhoneField } from '../../utils/phone.js'
import { REACHABLE } from '../../utils/visibility.js'
import { resolveArea } from '../../utils/areas.js'
import Settings from '../settings/settings.model.js'

const schema = z.object({
  phone: qatarPhoneField(),
  name: z.string().trim().max(80).optional(),
  area: z.string().trim().max(80).optional(),
  areaKey: z.string().max(60).optional(),
  areaOther: z.string().max(300).optional(),
  items: z.array(z.object({
    productId: z.string().length(24),
    variantName: z.string().max(100).optional(),
    qty: z.number().int().min(1).max(100), // = MAX_LINE (utils/pricing.js); bundle-only products: number of bundles
    bundle: z.number().int().min(1).max(100).optional(), // bundle-only products: the bundle size chosen
  })).min(1).max(30),
  total: z.number().min(0).max(1000000).optional(),
  utm: z.object({
    source: z.string().max(100).optional(),
    medium: z.string().max(100).optional(),
    campaign: z.string().max(100).optional(),
  }).optional(),
  angle: z.object({
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,29}$/),
    product: z.string().length(24).optional(),
  }).optional(),
  website: z.string().optional(), // hidden spam trap
})

// ---- public: remember an unfinished order ----
router.post('/', limiter, asyncHandler(async (req, res) => {
  const data = schema.parse(req.body)
  if (data.website) return res.status(204).end()

  // product names come from the database, never from the browser
  const products = await Product.find({ _id: { $in: data.items.map((i) => i.productId) }, ...REACHABLE })
    .select('name').lean()
  const nameOf = Object.fromEntries(products.map((p) => [String(p._id), p.name.en]))
  const items = data.items
    .filter((i) => nameOf[i.productId])
    .map((i) => ({ product: i.productId, name: nameOf[i.productId], variantName: i.variantName, qty: i.qty, ...(i.bundle ? { bundle: i.bundle } : {}) }))
  if (items.length === 0) return res.status(204).end()

  const set = { items, ip: req.ip }
  if (data.name) set.name = data.name
  if (data.area) set.area = data.area
  // the area: kept only when it is a real one (an unfinished checkout never fails because of it)
  if (data.areaKey) {
    try {
      const a = resolveArea(await Settings.findOne({ key: 'main' }).select('areaSettings').lean(), data.areaKey, data.areaOther)
      set.areaKey = a.areaKey
      set.area = a.area
      if (a.areaOther) set.areaOther = a.areaOther
    } catch { /* not a valid area: not saved */ }
  }
  if (data.total !== undefined) set.total = data.total
  if (data.utm) set.utm = data.utm
  if (data.angle) set.angle = data.angle

  // a customer who ordered before (or whose checkout you converted) and comes back unfinished becomes a new lead
  // again; a converted lead keeps its link to the order it became ("converted")
  await Lead.updateOne({ phone: data.phone, status: { $in: ['ordered', 'converted'] } }, { $set: { status: 'new' } })
  await Lead.findOneAndUpdate(
    { phone: data.phone },
    { $set: set, $setOnInsert: { status: 'new' } },
    { upsert: true, setDefaultsOnInsert: true })

  res.status(204).end()
}))

// ---- admin ----
const isId = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) && mongoose.isValidObjectId(v)
const LIST_STATUSES = ['new', 'contacted', 'ordered', 'ignored', 'converted']

router.get('/', protect, asyncHandler(async (req, res) => {
  const { status = 'new', q, page = 1, limit = 20 } = req.query
  // "new" (To follow up) = the active list: converted ones leave it (the "Converted" filter keeps them visible)
  const filter = status === 'all' ? {} : LIST_STATUSES.includes(String(status)) ? { status: String(status) } : { status: 'new' }
  // contact outcomes (Round 16: several, comma separated or repeated; 'none' = not contacted yet). Unknown value: 400.
  const outcomes = multi(req.query, 'outcome', 20)
  if (outcomes.some((o) => o !== 'none' && !CONTACT_OUTCOMES.includes(o))) throw httpError(400, 'outcome: unknown value')
  if (outcomes.length) {
    const named = outcomes.filter((o) => o !== 'none')
    const or = [...(named.length ? [{ 'contact.outcome': { $in: named } }] : []), ...(outcomes.includes('none') ? [{ 'contact.outcome': { $exists: false } }] : [])]
    filter.$and = [or.length === 1 ? or[0] : { $or: or }] // $and: the name / phone search below uses $or
  }
  if (q && String(q).trim()) {
    const rx = new RegExp(String(q).trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    filter.$or = [{ name: rx }, { phone: rx }]
  }
  const p = Math.max(1, Number(page) || 1)
  const l = Math.min(100, Math.max(1, Number(limit) || 20))

  const [items, total, newCount] = await Promise.all([
    Lead.find(filter).sort({ updatedAt: -1 }).skip((p - 1) * l).limit(l).select('-ip -converting').lean(),
    Lead.countDocuments(filter),
    Lead.countDocuments({ status: 'new' }),
  ])
  res.json({ items, total, page: p, pages: Math.ceil(total / l), newCount })
}))

// one unfinished order, with what "Convert to order" needs: the products as they are NOW (price, options, add-ons)
router.get('/:id', protect, asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(404, 'Unfinished order not found')
  const lead = await Lead.findById(req.params.id).select('-ip -converting').lean()
  if (!lead) throw httpError(404, 'Unfinished order not found')
  const ids = (lead.items || []).map((i) => i.product).filter(Boolean)
  const products = await Product.find({ _id: { $in: ids } }).select('name isActive').lean()
  const found = new Map(products.map((p) => [String(p._id), p]))
  res.json({
    ...lead,
    items: (lead.items || []).map((i) => ({
      ...i,
      // deleted product: cannot be converted as is (choose another product); switched off: still possible from the admin
      missing: !i.product || !found.has(String(i.product)),
      inactive: found.get(String(i.product))?.isActive === false,
    })),
  })
}))

router.patch('/:id/status', protect, asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(404, 'Lead not found')
  const { status } = req.body || {}
  // "converted" is set only by Convert to order; a converted lead keeps its status
  if (!['new', 'contacted', 'ordered', 'ignored'].includes(status)) throw httpError(400, 'Invalid status')
  const lead = await Lead.findOneAndUpdate({ _id: req.params.id, status: { $ne: 'converted' } }, { status }, { returnDocument: 'after' }).select('-ip -converting')
  if (!lead) {
    if (await Lead.exists({ _id: req.params.id })) throw httpError(409, 'This unfinished order was converted to an order: its status stays "Converted".')
    return res.status(404).json({ message: 'Lead not found' })
  }
  res.json(lead)
}))

// "Contacted" mark: when, the outcome and a short note (also moves a lead "To follow up" to "Contacted")
const contactSchema = z.object({
  outcome: z.enum(CONTACT_OUTCOMES),
  note: z.string().trim().max(200).optional(),
}).strict()
router.patch('/:id/contact', protect, asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(404, 'Lead not found')
  const data = contactSchema.parse(req.body)
  const contact = { at: new Date(), by: req.admin?.name || req.admin?.email || 'admin', outcome: data.outcome, ...(data.note ? { note: data.note } : {}) }
  const lead = await Lead.findById(req.params.id).select('status')
  if (!lead) return res.status(404).json({ message: 'Lead not found' })
  const $set = { contact }
  if (lead.status === 'new') $set.status = 'contacted'
  const updated = await Lead.findByIdAndUpdate(req.params.id, { $set }, { returnDocument: 'after' }).select('-ip -converting')
  res.json(updated)
}))

router.delete('/:id', protect, asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Lead not found' })
  const lead = await Lead.findByIdAndDelete(req.params.id)
  if (!lead) return res.status(404).json({ message: 'Lead not found' })
  res.json({ message: 'Deleted' })
}))

export default router