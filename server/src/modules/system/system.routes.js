import { Router } from 'express'
import mongoose from 'mongoose'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { recordError, countNoise, isNoise, tagOf, qatarDay } from '../../utils/errorLog.js'
import { ErrorLog, NoiseCount } from './system.models.js'
import Order from '../orders/order.model.js'

const router = Router()

// ---- public: browser errors (ErrorBoundary + window errors). Small, rate limited, de-duplicated. ----
const clientLimiter = rateLimit({ windowMs: 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many reports' } })
const clientSchema = z.object({
  message: z.string().max(500).default(''),
  page: z.string().max(200).optional(),
  kind: z.enum(['boundary', 'error', 'rejection', 'noise']).default('error'),
  build: z.string().max(40).regex(/^[\w.-]*$/).optional(), // Round 22: which build of the site
})
router.post('/client-errors', clientLimiter, asyncHandler(async (req, res) => {
  if (Number(req.headers['content-length'] || 0) > 4000) return res.status(413).json({ message: 'Too large' })
  const d = clientSchema.parse(req.body)
  // Android WebView noise: one more in today's counter, nothing else (Round 22, B1)
  if (d.kind === 'noise' || isNoise(d.message)) { await countNoise(); return res.status(204).end() }
  await recordError({ source: 'client', message: `${d.kind}: ${d.message}`, route: d.page || '', build: d.build })
  res.status(204).end()
}))

// ---- admin: System status ----
router.get('/status', protect, asyncHandler(async (req, res) => {
  const t0 = Date.now()
  let dbOk = false
  try { await mongoose.connection.db.admin().ping(); dbOk = true } catch { /* down */ }
  const dbMs = Date.now() - t0
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const [lastOrder, lastWebsiteOrder, count24, errors, grouped, noise] = await Promise.all([
    Order.findOne().sort({ createdAt: -1 }).select('orderNumber createdAt source').lean(),
    Order.findOne({ source: 'website' }).sort({ createdAt: -1 }).select('createdAt').lean(),
    ErrorLog.aggregate([{ $match: { lastAt: { $gte: since } } }, { $group: { _id: '$source', n: { $sum: '$count' } } }]),
    ErrorLog.find().sort({ lastAt: -1 }).limit(200).lean(),
    // Round 22 (B7): one line per kind of error (same fingerprint), with its total, first / last seen and last build
    ErrorLog.aggregate([
      { $sort: { lastAt: 1 } },
      { $group: { _id: '$fingerprint', source: { $last: '$source' }, message: { $last: '$message' }, route: { $last: '$route' }, count: { $sum: '$count' }, firstAt: { $min: '$createdAt' }, lastAt: { $max: '$lastAt' }, build: { $last: '$build' }, resolvedAt: { $max: '$resolvedAt' } } },
      { $sort: { lastAt: -1 } },
      { $limit: 200 },
    ]),
    NoiseCount.find({ day: { $gte: qatarDay(new Date(Date.now() - 6 * 86400000)) } }).sort({ day: -1 }).select('day n -_id').lean(),
  ])
  const groups = grouped.map((g) => ({
    fingerprint: g._id, source: g.source, message: g.message, route: g.route, count: g.count, firstAt: g.firstAt, lastAt: g.lastAt,
    build: g.build || null, tag: tagOf(g.message), resolved: !!(g.resolvedAt && g.resolvedAt >= g.lastAt),
  }))
  const by = Object.fromEntries(count24.map((c) => [c._id, c.n]))
  res.json({
    db: { ok: dbOk, ms: dbMs, state: mongoose.connection.readyState },
    server: { uptimeSec: Math.round(process.uptime()), node: process.version, time: new Date() },
    lastOrder: lastOrder ? { orderNumber: lastOrder.orderNumber, at: lastOrder.createdAt, source: lastOrder.source } : null,
    lastWebsiteOrderAt: lastWebsiteOrder?.createdAt || null,
    errors24h: { server: by.server || 0, client: by.client || 0, total: (by.server || 0) + (by.client || 0) },
    errors,
    groups,
    noise: { today: noise.find((x) => x.day === qatarDay())?.n || 0, days: noise },
  })
}))

// Round 22 (B7): mark one kind of error as resolved (or open it again). A newer repeat shows it again by itself.
router.post('/errors/:fp/resolve', protect, asyncHandler(async (req, res) => {
  const fp = String(req.params.fp)
  if (!/^[a-f0-9]{16}$/.test(fp)) return res.status(400).json({ message: 'Unknown error kind' })
  const on = req.body?.resolved !== false
  const r = await ErrorLog.updateMany({ fingerprint: fp }, on ? { $set: { resolvedAt: new Date() } } : { $unset: { resolvedAt: 1 } })
  if (!r.matchedCount) return res.status(404).json({ message: 'Not found' })
  res.json({ ok: true, resolved: on })
}))

router.delete('/errors', protect, asyncHandler(async (req, res) => {
  const r = await ErrorLog.deleteMany({})
  res.json({ deleted: r.deletedCount })
}))

export default router
