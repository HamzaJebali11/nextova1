import { Router } from 'express'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import PushSubscription from './push.model.js'
import Settings from '../settings/settings.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect, ownerOnly } from '../../middleware/auth.js'
import { validEndpoint, validKeys } from './push.crypto.js'
import { pushState, vapidConfig, deliver } from './push.service.js'
import { pendingOrdersCount } from '../counts/pending.js'

// Admin only. "Notifications on this phone" (Settings): subscribe / unsubscribe this device, send a test, and the
// store-wide on / off switch (owner). Nothing here is public; the keys of a subscription are never returned.
const router = Router()
router.use(protect)

const MAX_PER_ADMIN = 10 // devices per admin (the oldest is replaced)
const limiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests, wait a minute' } })
const testLimiter = rateLimit({ windowMs: 60 * 1000, limit: 3, standardHeaders: true, legacyHeaders: false, message: { message: 'Wait a minute before sending another test' } })

const b64 = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/).max(200)
const subSchema = z.object({
  endpoint: z.string().max(1000).refine(validEndpoint, 'Not a push service address'),
  expirationTime: z.number().nullable().optional(), // sent by browsers, not used
  keys: z.object({ p256dh: b64, auth: b64 }).strict(),
}).strict()
const endpointSchema = z.object({ endpoint: z.string().max(1000) }).strict()

// state for the Settings card (publicKey is public by design: the browser needs it to subscribe)
router.get('/config', asyncHandler(async (req, res) => {
  const s = await pushState()
  const cfg = vapidConfig()
  const mine = await PushSubscription.countDocuments({ admin: req.admin._id })
  res.set('Cache-Control', 'no-store')
  res.json({ ...s, publicKey: cfg ? cfg.publicKey : null, devices: mine, count: await pendingOrdersCount() })
}))

router.post('/subscribe', limiter, asyncHandler(async (req, res) => {
  if (!vapidConfig()) throw httpError(503, 'Notifications are not set up on the server')
  const data = subSchema.parse(req.body)
  if (!validKeys(data.keys.p256dh, data.keys.auth)) throw httpError(400, 'Invalid subscription keys')
  const userAgent = String(req.get('user-agent') || '').replace(/[^\x20-\x7e]/g, '').slice(0, 160)
  await PushSubscription.updateOne(
    { endpoint: data.endpoint },
    { $set: { admin: req.admin._id, keys: data.keys, userAgent } },
    { upsert: true },
  )
  // at most MAX_PER_ADMIN devices per admin: the oldest ones go
  const extra = await PushSubscription.find({ admin: req.admin._id }).sort({ updatedAt: -1 }).skip(MAX_PER_ADMIN).select('_id').lean()
  if (extra.length) await PushSubscription.deleteMany({ _id: { $in: extra.map((x) => x._id) } })
  res.status(201).json({ ok: true })
}))

router.post('/unsubscribe', limiter, asyncHandler(async (req, res) => {
  const { endpoint } = endpointSchema.parse(req.body)
  await PushSubscription.deleteOne({ endpoint, admin: req.admin._id })
  res.json({ ok: true })
}))

// a test notification to THIS admin's devices (or only the one given)
router.post('/test', testLimiter, asyncHandler(async (req, res) => {
  const s = await pushState()
  if (!s.configured) throw httpError(503, 'Notifications are not set up on the server')
  if (!s.on) throw httpError(409, 'Push notifications are switched off for the store')
  const { endpoint } = z.object({ endpoint: z.string().max(1000).optional() }).strict().parse(req.body || {})
  const subs = await PushSubscription.find({ admin: req.admin._id, ...(endpoint ? { endpoint } : {}) }).select('+keys.p256dh +keys.auth endpoint').lean()
  if (!subs.length) throw httpError(404, 'This device is not subscribed yet')
  const count = await pendingOrdersCount()
  const out = await deliver(subs, { title: 'Nextova admin: test', body: `Notifications work. New orders waiting: ${count}`, url: '/admin/settings#notifications', tag: 'test', count })
  res.json({ ...out, dryRun: s.dryRun })
}))

// store-wide switch (owner only)
router.put('/global', ownerOnly, asyncHandler(async (req, res) => {
  const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body)
  await Settings.updateOne({ key: 'main' }, { $set: { pushOff: !enabled } }, { upsert: true, setDefaultsOnInsert: true })
  res.json(await pushState())
}))

export default router
