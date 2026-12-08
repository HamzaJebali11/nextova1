import { Router } from 'express'
import mongoose from 'mongoose'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { today, delivery, funnel, customers, stock } from './insights.js'
import InsightAlert from './insightAlert.model.js'

// Admin only (login token): Today panel, the 4 Insights tabs and the alerts (bell).
const router = Router()
router.use(protect)

router.get('/today', asyncHandler(async (req, res) => res.json(await today())))
router.get('/delivery', asyncHandler(async (req, res) => res.json(await delivery(req.query.from, req.query.to))))
router.get('/funnel', asyncHandler(async (req, res) => res.json(await funnel(req.query.from, req.query.to))))
router.get('/customers', asyncHandler(async (req, res) => res.json(await customers(req.query.from, req.query.to))))
router.get('/stock', asyncHandler(async (req, res) => res.json(await stock())))

router.get('/alerts', asyncHandler(async (req, res) => {
  const list = await InsightAlert.find().sort({ createdAt: -1 }).limit(30).lean()
  res.json({ unseen: list.filter((a) => !a.seen).length, items: list.map((a) => ({ id: a._id, kind: a.kind, text: a.text, link: a.link, seen: a.seen, at: a.createdAt })) })
}))
router.patch('/alerts/seen', asyncHandler(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((x) => mongoose.isValidObjectId(x)).slice(0, 100)
  const r = await InsightAlert.updateMany(ids.length ? { _id: { $in: ids } } : { seen: false }, { seen: true })
  res.json({ updated: r.modifiedCount })
}))

export default router
