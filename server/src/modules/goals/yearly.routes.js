import { Router } from 'express'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { yearView, saveYearGoal, parseYearParam } from './yearly.js'

// Admin only (login token): the yearly profit goal (Dashboard card, /admin/goal, Settings > Goals).
//   GET /goal?year=YYYY   the goal, the 12 months (profit, status, label), the totals and the message
//   PUT /goal             { year, amount, margin }: set or change a year's goal (audit-logged; that year's alerts restart)
const router = Router()
router.use(protect)
const whoOf = (req) => req.admin?.name || req.admin?.email || 'admin'

router.get('/', asyncHandler(async (req, res) => {
  for (const k of Object.keys(req.query)) if (k !== 'year') throw httpError(400, `Unknown parameter ${String(k).slice(0, 20)}`)
  res.set('Cache-Control', 'no-store')
  res.json(await yearView(parseYearParam(req.query.year)))
}))
router.put('/', asyncHandler(async (req, res) => {
  res.json({ goal: await saveYearGoal(req.body, { by: whoOf(req) }) })
}))

export default router
