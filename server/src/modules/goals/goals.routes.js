import { Router } from 'express'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { httpError } from '../../utils/httpError.js'
import { protect } from '../../middleware/auth.js'
import { goalSummary, saveGoal, removeGoal } from './goals.js'

// Admin only (login token, like the report endpoints): the Dashboard "Goal" card.
//   GET    /goals          this month and this year: goal, bars, stats (also the fallback alert check)
//   PUT    /goals/:period  set the goal of the current month / year { metric, amount, alerts }
//   DELETE /goals/:period  remove it
const router = Router()
router.use(protect)
const whoOf = (req) => req.admin?.name || req.admin?.email || 'admin'
const periodOf = (req) => {
  if (!['month', 'year'].includes(req.params.period)) throw httpError(400, 'The period is month or year')
  return req.params.period
}

router.get('/', asyncHandler(async (req, res) => {
  if (Object.keys(req.query).length) throw httpError(400, 'No parameters here')
  res.set('Cache-Control', 'no-store')
  res.json(await goalSummary())
}))
router.put('/:period', asyncHandler(async (req, res) => {
  res.json({ goal: await saveGoal(periodOf(req), req.body, { by: whoOf(req) }) })
}))
router.delete('/:period', asyncHandler(async (req, res) => {
  res.json(await removeGoal(periodOf(req)))
}))

export default router
