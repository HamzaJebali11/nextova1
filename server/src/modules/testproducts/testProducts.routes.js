import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { protect } from '../../middleware/auth.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { recordError } from '../../utils/errorLog.js'
import { cardData, lazyCleanup, setAds, markWin, undoWin, markLose, restore, catalog, choose } from './testProducts.js'

// ADMIN ONLY: the weekly test card (Dashboard and the "Tests 1/3" pill read the SAME answer) and its small actions.
// Every body is checked strictly: unknown fields, strings for booleans, arrays and objects are refused (400).
const router = Router()
router.use(protect)
router.use(rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests, wait a moment' } }))

const ID = /^[a-f0-9]{24}$/i
const empty = z.union([z.undefined(), z.object({}).strict()])
function body(schema, req) {
  const r = schema.safeParse(req.body && Object.keys(req.body).length ? req.body : undefined)
  if (!r.success) throw httpError(400, 'Invalid request')
  return r.data
}
const idOf = (req) => {
  if (!ID.test(String(req.params.id))) throw httpError(400, 'Invalid product')
  return String(req.params.id)
}

router.get('/week', asyncHandler(async (req, res) => {
  const keys = Object.keys(req.query)
  if (keys.length) throw httpError(400, 'Invalid request')
  // the first admin load after a restore window ended: archive / delete those products (never blocks the card)
  try { await lazyCleanup() } catch (e) { recordError({ source: 'server', message: `Test cleanup: ${e.message}`, route: 'test-products' }) }
  res.set('Cache-Control', 'no-store')
  res.json(await cardData())
}))

// "Choose from catalog": 20 per page, search by name. Only q (text, at most 100 characters) and page (1 to 1000);
// anything else (an object like q[$gt]=, an array, a longer text) is refused.
const catalogQuery = z.object({
  q: z.string().max(100).optional(),
  page: z.string().regex(/^[1-9]\d{0,3}$/).refine((v) => Number(v) <= 1000).optional(),
}).strict()
router.get('/catalog', asyncHandler(async (req, res) => {
  const r = catalogQuery.safeParse({ ...req.query })
  if (!r.success) throw httpError(400, 'Invalid request')
  res.set('Cache-Control', 'no-store')
  res.json(await catalog({ q: r.data.q || '', page: Number(r.data.page || 1) }))
}))

// one catalog product takes an empty slot ({ id }, plus retest: true after the "Test it again?" confirmation of a winner)
router.post('/choose', asyncHandler(async (req, res) => {
  const { id, retest } = body(z.object({ id: z.string().regex(ID), retest: z.literal(true).optional() }).strict(), req)
  res.json(await choose(id, { retest: retest === true }, req.admin))
}))

router.post('/:id/ads', asyncHandler(async (req, res) => {
  const id = idOf(req)
  const { on } = body(z.object({ on: z.boolean() }).strict(), req)
  res.json(await setAds(id, on))
}))

router.post('/:id/win', asyncHandler(async (req, res) => {
  const id = idOf(req)
  body(empty, req)
  res.json(await markWin(id, req.admin))
}))

router.post('/:id/win/undo', asyncHandler(async (req, res) => {
  const id = idOf(req)
  body(empty, req)
  res.json(await undoWin(id))
}))

// "Not winning": only with the confirmation ({ confirm: true }, sent by the "Yes, delete" button)
router.post('/:id/lose', asyncHandler(async (req, res) => {
  const id = idOf(req)
  body(z.object({ confirm: z.literal(true) }).strict(), req)
  res.json(await markLose(id, req.admin))
}))

router.post('/:id/restore', asyncHandler(async (req, res) => {
  const id = idOf(req)
  body(empty, req)
  res.json(await restore(id))
}))

export default router
