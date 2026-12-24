import { Router } from 'express'
import Settings from '../settings/settings.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect, ownerOnly } from '../../middleware/auth.js'
import { groupedAreas, cleanAreaSettings } from '../../utils/areas.js'

// DELIVERY AREAS (config/areas.js + Settings › Delivery areas). The storefront and the admin read the SAME list here.
const router = Router()
const settingsOf = async () => (await Settings.findOne({ key: 'main' }).select('deliveryFee freeDeliveryThreshold areaSettings').lean()) || {}

// public: the areas that are switched on, grouped by municipality, each with its delivery fee (before the free-delivery
// threshold, which is sent too). No query accepted.
router.get('/', asyncHandler(async (req, res) => {
  if (Object.keys(req.query).length) throw httpError(400, 'Invalid request')
  const s = await settingsOf()
  res.set('Cache-Control', 'public, max-age=60')
  res.json({ municipalities: groupedAreas(s), deliveryFee: Number(s.deliveryFee) || 0, freeDeliveryThreshold: Number(s.freeDeliveryThreshold) || 0 })
}))

// admin: every area, with "Delivery available" and the fee (ownFee = set for that area; else the store fee)
router.get('/admin', protect, asyncHandler(async (req, res) => {
  const s = await settingsOf()
  res.set('Cache-Control', 'no-store')
  res.json({ municipalities: groupedAreas(s, { enabledOnly: false }), deliveryFee: Number(s.deliveryFee) || 0 })
}))

// owner: save the whole table at once ({ areas: [{ key, enabled, fee | null }] }); only changed areas are stored
router.put('/admin', protect, ownerOnly, asyncHandler(async (req, res) => {
  const body = req.body
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'areas')) throw httpError(400, 'Invalid request')
  const areaSettings = cleanAreaSettings(body.areas)
  await Settings.updateOne({ key: 'main' }, { $set: { areaSettings } }, { upsert: true, setDefaultsOnInsert: true })
  const s = await settingsOf()
  res.json({ municipalities: groupedAreas(s, { enabledOnly: false }), deliveryFee: Number(s.deliveryFee) || 0 })
}))

export default router
