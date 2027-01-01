import { Router } from 'express'
import Settings from './settings.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { cleanPixelId, pixelIdProblem } from '../../utils/pixelId.js'
import { httpError } from '../../utils/httpError.js'
import { protect, ownerOnly } from '../../middleware/auth.js'
import { DEFAULT_RULES, RULES, parseRules, rulesOf } from '../../utils/scorecard.js'
import AuditLog from '../system/audit.model.js'
import { western } from '../adspend/purchaseEdit.js'

// Round 21: the settings that are a cost (Reports: delivered x per delivery + failed x per failed; new orders' own cost)
const COST_KEYS = ['deliveryCostPerOrder', 'failedDeliveryCost', 'shippingCostPerOrder']
const COST_NAMES = { deliveryCostPerOrder: 'Delivery cost per delivered order', failedDeliveryCost: 'Cost of a failed delivery', shippingCostPerOrder: 'Default delivery cost of a new order' }

const router = Router()

// READ ONLY: opening a page never creates or rewrites the settings document.
// When it does not exist yet, the schema defaults are returned (nothing is saved until you press Save).
const getSettings = async () =>
  (await Settings.findOne({ key: 'main' })) || new Settings({ key: 'main' })

// public: only what the storefront needs
router.get('/', asyncHandler(async (req, res) => {
  const s = await getSettings()
  res.json({
    storeName: s.storeName,
    legalName: s.legalName,
    crNumber: s.crNumber,
    logoUrl: s.logoUrl,
    currency: s.currency,
    whatsappNumber: s.whatsappNumber,
    deliveryFee: s.deliveryFee,
    freeDeliveryThreshold: s.freeDeliveryThreshold,
    salesPopup: s.salesPopup !== false,
    exitOffer: { enabled: !!s.exitOffer?.enabled, percent: s.exitOffer?.percent || 10 },
    announcementBar: s.announcementBar,
    announcements: (s.announcements || []).filter((a) => a.active !== false && (a.en || a.ar)).map((a) => ({ en: a.en, ar: a.ar })),
    announcementSeconds: s.announcementSeconds || 4,
    deliveryCountdown: s.deliveryCountdown !== false,
    deliveryCutoff: s.deliveryCutoff || '17:00',
    stockBarMax: s.stockBarMax || 15,
    maxPerOrder: s.maxPerOrder ?? 10,
    maxBundlesPerPack: s.maxBundlesPerPack ?? 3,
    deliveryInfo: s.deliveryInfo,
    returnsInfo: s.returnsInfo,
    social: s.social,
    // only a clean, valid ID ever reaches the storefront (an older value saved with spaces or invisible marks is
    // cleaned when it is read; the stored document is not rewritten)
    pixelId: (() => { const id = cleanPixelId(s.pixelId); return id && !pixelIdProblem(id) ? id : undefined })(),
        trust: s.trust,
        clarityId: s.clarityId,
  })
}))

// private: everything, including costs
router.get('/admin', protect, asyncHandler(async (req, res) => {
  res.json(await getSettings())
}))

// Product scorecard rules (Round 18): read with their defaults and limits; saved only here, validated (utils/scorecard.js)
const rulesOut = (s) => ({ rules: rulesOf(s?.scorecardRules), defaults: DEFAULT_RULES, limits: Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, { min: v.min, max: v.max, int: v.int }])) })
router.get('/scorecard-rules', protect, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json(rulesOut(await Settings.findOne({ key: 'main' }).select('scorecardRules').lean()))
}))
router.put('/scorecard-rules', protect, ownerOnly, asyncHandler(async (req, res) => {
  const rules = parseRules(req.body)
  const s = await Settings.findOneAndUpdate({ key: 'main' }, { $set: { scorecardRules: rules } },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true, projection: { scorecardRules: 1 } }).lean()
  res.json(rulesOut(s))
}))

router.put('/', protect, ownerOnly, asyncHandler(async (req, res) => {
  // scorecardRules: saved only by PUT /scorecard-rules (the page sends the whole settings it loaded: never overwrite them)
  const { key, _id, scorecardRules, ...update } = req.body
  // Meta Pixel ID: cleaned (spaces, invisible marks, "Pixel ID:" label, pasted base code), digits only, 8 to 20
  if ('pixelId' in update) {
    const id = cleanPixelId(update.pixelId)
    const bad = pixelIdProblem(id)
    if (bad) throw httpError(400, bad.en, bad.ar)
    update.pixelId = id
  }
  // Round 21: the delivery costs (they change the profit): a number 0 .. 100,000 with at most 2 decimals; every change
  // is logged with the old and new values (History in Settings)
  const costChange = {}
  for (const k of COST_KEYS) {
    if (!(k in update)) continue
    const raw = typeof update[k] === 'string' ? western(update[k]) : update[k]
    const n = raw === '' || raw === null ? 0 : Number(raw)
    if (!Number.isFinite(n) || n < 0 || n > 100000 || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) throw httpError(400, `${COST_NAMES[k]}: a number from 0 to 100,000 with at most 2 decimals`)
    update[k] = n
  }
  const before = await Settings.findOne({ key: 'main' }).select(COST_KEYS.join(' ')).lean()
  const s = await Settings.findOneAndUpdate({ key: 'main' }, { $set: update },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true })
  for (const k of COST_KEYS) if (k in update && (Number(before?.[k]) || 0) !== update[k]) costChange[k] = { old: Number(before?.[k]) || 0, new: update[k] }
  if (Object.keys(costChange).length) {
    await AuditLog.create({ action: 'settings.costs', by: String(req.admin?.name || req.admin?.email || 'admin').slice(0, 120),
      details: { old: Object.fromEntries(Object.entries(costChange).map(([k, v]) => [k, v.old])), new: Object.fromEntries(Object.entries(costChange).map(([k, v]) => [k, v.new])) } })
  }
  res.json(s)
}))

// Round 21: the last changes of the delivery costs (Settings > History)
router.get('/cost-history', protect, asyncHandler(async (req, res) => {
  const rows = await AuditLog.find({ action: 'settings.costs' }).sort({ at: -1 }).limit(20).lean()
  res.set('Cache-Control', 'no-store')
  res.json({ items: rows.map((l) => ({ id: String(l._id), action: l.action, by: l.by || '', at: l.at, details: l.details || {} })) })
}))

export default router