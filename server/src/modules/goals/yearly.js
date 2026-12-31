// YEARLY PROFIT GOAL in the database: the numbers of GET /goal, saving (PUT /goal) and its alerts.
//
// NUMBERS: the monthly profit is the Best periods / Reports profit (utils/bestPeriods.js dailyFacts = one aggregation
// per kind of fact over the whole year, grouped by Qatar day; buildMonths = the Qatar months of those days). Never a
// second formula and never one query per month. Only "real" purchases and ad spend count (the shared functions read
// countsInCost). The months are cached 45 s in the numbers cache (analytics/charts.js), which is emptied by every
// change to an order, a product or its purchases, ad spend or the settings, and by saving a goal.
// The rules (status, labels, totals, message, alert texts) live in yearGoal.js.
//
// STORAGE: one document per year in the goals collection, id 'yearly:YYYY'. The older 'month:...' / 'year:...' goals
// are never rewritten or deleted: when a year has no yearly goal but has an older 'year:YYYY' goal, its amount becomes
// the yearly goal's first value (a NEW document, from: 'year:YYYY').
import Goal from './goal.model.js'
import AuditLog from '../system/audit.model.js'
import InsightAlert from '../insights/insightAlert.model.js'
import PushSubscription from '../push/push.model.js'
import { pushState, deliver, dryRun } from '../push/push.service.js'
import { pendingOrdersCount } from '../counts/pending.js'
import { cached, clearChartsCache } from '../analytics/charts.js'
import { dailyFacts, buildMonths, monthEnd } from '../../utils/bestPeriods.js'
import { qToday } from '../../utils/dateRange.js'
import { httpError } from '../../utils/httpError.js'
import {
  DEFAULT_MARGIN, THRESHOLDS, yearTotals, messageOf, monthTarget, monthReached, parseYearGoal, yearAlertText, monthAlertText,
} from './yearGoal.js'

export const yearId = (y) => `yearly:${y}`
const pad = (n) => String(n).padStart(2, '0')
const yearOf = (today) => Number(today.slice(0, 4))
export const MIN_YEAR = 2000
export const maxYear = (today = qToday()) => yearOf(today) + 1

export function parseYearParam(v, today = qToday()) {
  if (v === undefined || v === '') return yearOf(today)
  if (typeof v !== 'string' || !/^\d{4}$/.test(v)) throw httpError(400, 'The year must be 4 digits, for example 2027')
  const y = Number(v)
  if (y < MIN_YEAR || y > maxYear(today)) throw httpError(400, `The year must be between ${MIN_YEAR} and ${maxYear(today)}`)
  return y
}

// the 12 Qatar months of the year: { month, profit, state: past | current | future } (cached 45 s)
export function monthsOf(y, today = qToday()) {
  return cached(`yeargoal:${y}:${today}`, async () => {
    const from = `${y}-01-01`, to = monthEnd(y, 12)
    if (from > today) return Array.from({ length: 12 }, (_, i) => ({ month: i + 1, profit: 0, state: 'future' }))
    const facts = await dailyFacts(from, to < today ? to : today)
    return buildMonths(facts, from, to, today).map((m) => ({ month: m.month, profit: m.profit, state: m.status }))
  })
}

const totalOf = (months) => months.filter((m) => m.state !== 'future').reduce((s, m) => s + m.profit, 0)
const curOf = (months) => months.find((m) => m.state === 'current') || null

// the flags already passed when a goal is set (recorded without an alert: setting or lowering a goal never alerts)
function silentFlags(amount, months, at) {
  const total = totalOf(months)
  const flags = {}
  for (const t of THRESHOLDS) if (total >= (amount * t) / 100) flags[`t${t}`] = { at, amount, total, silent: true }
  const monthFlags = {}
  const cur = curOf(months)
  if (cur && monthReached(cur.profit, monthTarget(amount))) monthFlags[pad(cur.month)] = { at, amount, total: cur.profit, silent: true }
  return { flags, monthFlags }
}

// the year's goal; a year without one takes its first value from the older 'year:YYYY' goal (if any)
export async function yearGoalDoc(y, months) {
  const g = await Goal.findById(yearId(y)).lean()
  if (g) return g
  const old = await Goal.findById(`year:${y}`).lean()
  if (!old || !(old.amount > 0)) return null
  const amount = Math.min(10000000, Math.max(1, Math.round(old.amount)))
  const { flags, monthFlags } = silentFlags(amount, months || await monthsOf(y), new Date())
  await Goal.updateOne({ _id: yearId(y) }, {
    $setOnInsert: { period: 'yearly', key: String(y), metric: 'profit', amount, margin: DEFAULT_MARGIN, alerts: { t50: true, t80: true, t100: true, push: false }, rev: 0, flags, monthFlags, from: old._id, updatedBy: 'the older yearly goal' },
  }, { upsert: true })
  return Goal.findById(yearId(y)).lean()
}

const publicYear = (g) => (g ? {
  year: Number(g.key), amount: g.amount, margin: g.margin ?? DEFAULT_MARGIN, rev: g.rev || 0, from: g.from || null,
  push: g.alerts?.push === true, createdAt: g.createdAt, updatedAt: g.updatedAt, updatedBy: g.updatedBy || null,
} : null)

// ---------------- GET /goal ----------------
export async function yearView(y, { today = qToday(), check = true } = {}) {
  const months = await monthsOf(y, today)
  if (check && y === yearOf(today)) await checkYearly({ today, months }) // the fallback check (also adopts an older goal)
  const g = await yearGoalDoc(y, months)
  const goal = g?.amount || 0
  const margin = g ? (g.margin ?? DEFAULT_MARGIN) : DEFAULT_MARGIN
  const view = yearTotals(months, goal, margin)
  // the most recent goal of an earlier year: the suggested amount when this year has none yet
  let suggestion = null
  if (!g) {
    const prev = await Goal.find({ period: { $in: ['yearly', 'year'] }, key: { $lt: String(y) } }).sort({ key: -1, period: -1 }).limit(1).lean()
    if (prev[0]) suggestion = { year: Number(prev[0].key), amount: Math.round(prev[0].amount) }
  }
  // months of this year before the goal was created (Qatar time): shown as they are, with a note on the detail page
  const created = g?.createdAt ? new Date(new Date(g.createdAt).getTime() + 3 * 3600 * 1000).toISOString() : null
  const cy = created ? Number(created.slice(0, 4)) : 0
  const beforeGoal = !created ? 0 : cy > y ? 12 : cy === y ? Number(created.slice(5, 7)) - 1 : 0
  const recent = g && y === yearOf(today)
    ? (await InsightAlert.find({ kind: 'goal', key: new RegExp(`^yearly:${y}:`), createdAt: { $gte: new Date(Date.now() - 6 * 3600 * 1000) } }).sort({ createdAt: -1 }).limit(3).lean())
      .map((a) => ({ id: String(a._id), text: a.text, ar: a.ar || a.text, at: a.createdAt, seen: a.seen }))
    : []
  return {
    year: y, today, currentYear: yearOf(today), currentMonth: y === yearOf(today) ? Number(today.slice(5, 7)) : null,
    goal: publicYear(g), margin, suggestion,
    months: view.months, totals: view.totals, message: messageOf(view, goal),
    beforeGoal,
    alerts: recent,
    rules: {
      target: 'Every month has the same target: yearly goal / 12.',
      status: 'Above = more than the margin above the target; on target = within the margin; below = more than the margin below. The current month is in progress and never counts as completed.',
      profit: 'Profit = delivered revenue - base cost of stock bought in the month (unit cost x units purchased, whole batch, real purchases only) - delivery costs - ad spend (real entries only). The same profit as Reports and Best periods, grouped by Qatar month.',
    },
  }
}

// ---------------- PUT /goal ----------------
export async function saveYearGoal(body, { by, today = qToday() } = {}) {
  const p = parseYearGoal(body, { minYear: MIN_YEAR, maxYear: maxYear(today) })
  if (p.error) throw httpError(400, p.error)
  const id = yearId(p.year)
  const months = await monthsOf(p.year, today)
  const old = await yearGoalDoc(p.year, months)
  const at = new Date()
  if (old && old.amount === p.amount) {
    if ((old.margin ?? DEFAULT_MARGIN) !== p.margin) await Goal.updateOne({ _id: id }, { $set: { margin: p.margin, updatedBy: by } })
  } else {
    // a new amount: the targets of the whole year change, so that year's alert flags start again (only that year);
    // what the total already passed is recorded without an alert
    const { flags, monthFlags } = silentFlags(p.amount, months, at)
    const rev = old ? (old.rev || 0) + 1 : 0
    await Goal.updateOne({ _id: id }, {
      $set: { period: 'yearly', key: String(p.year), metric: 'profit', amount: p.amount, margin: p.margin, rev, flags, monthFlags, updatedBy: by },
      $setOnInsert: { alerts: { t50: true, t80: true, t100: true, push: false } },
    }, { upsert: true, runValidators: true })
  }
  if (!old || old.amount !== p.amount || (old.margin ?? DEFAULT_MARGIN) !== p.margin) {
    await AuditLog.create({ action: 'goal.yearly', by, details: { year: p.year, old: old ? { amount: old.amount, margin: old.margin ?? DEFAULT_MARGIN } : null, new: { amount: p.amount, margin: p.margin } } })
  }
  clearChartsCache()
  return publicYear(await Goal.findById(id).lean())
}

// ---------------- alerts ----------------
async function yearPush(g, title, text, tag) {
  const state = await pushState()
  if (!state.on) return 'off'
  const subs = await PushSubscription.find({}).select('+keys.p256dh +keys.auth endpoint').limit(50).lean()
  if (!subs.length) return 'off'
  const r = await deliver(subs, { title, body: text, url: '/admin/goal', tag, count: await pendingOrdersCount() })
  if (dryRun()) return 'dry-run'
  return r.sent ? 'sent' : 'failed'
}

// the current year's goal: 50 / 80 / 100 % of the yearly goal (once each) and "month target reached" (once per month).
// Each alert is claimed with ONE atomic update (the flag does not exist yet and the goal is still this version), so
// two requests can never alert twice; a bell entry (unique key) and, only if switched on, a phone push.
export async function checkYearly({ today = qToday(), months } = {}) {
  const y = yearOf(today)
  const list = months || await monthsOf(y, today)
  const g = await yearGoalDoc(y, list)
  if (!g || !(g.amount > 0)) return []
  const total = Math.round(totalOf(list) * 100) / 100
  const born = new Date(g.createdAt || 0).getTime()
  const fired = []
  const claim = async (path, flag, key, en, ar, title) => {
    const won = await Goal.updateOne({ _id: g._id, rev: g.rev || 0, amount: g.amount, [path]: { $exists: false } }, { $set: { [path]: flag } })
    if (!won.modifiedCount || flag.silent) return false
    await InsightAlert.create({ key, kind: 'goal', text: en, ar, link: '/admin/goal' }).catch(() => {})
    if (g.alerts?.push === true) {
      const push = await yearPush(g, title, en, key).catch(() => 'failed')
      await Goal.updateOne({ _id: g._id, rev: g.rev || 0 }, { $set: { [`${path}.push`]: push } })
    }
    return true
  }
  for (const t of THRESHOLDS) {
    if (g.flags?.[`t${t}`] || total < (g.amount * t) / 100) continue
    const on = g.alerts?.[`t${t}`] !== false
    const ok = await claim(`flags.t${t}`, { at: new Date(), amount: g.amount, total, silent: !on }, `yearly:${y}:${g.rev || 0}:${t}:${born}`,
      yearAlertText(y, t, total, g.amount, 'en'), yearAlertText(y, t, total, g.amount, 'ar'), t >= 100 ? 'Yearly goal reached' : `Yearly goal ${t}%`)
    if (ok) fired.push({ kind: 'year', threshold: t })
  }
  const cur = curOf(list)
  const target = monthTarget(g.amount)
  if (cur && monthReached(cur.profit, target) && !g.monthFlags?.[pad(cur.month)]) {
    const ok = await claim(`monthFlags.${pad(cur.month)}`, { at: new Date(), amount: g.amount, total: cur.profit, silent: false }, `yearly:${y}:${g.rev || 0}:m${pad(cur.month)}:${born}`,
      monthAlertText(cur.month, cur.profit, target, 'en'), monthAlertText(cur.month, cur.profit, target, 'ar'), 'Month target reached')
    if (ok) fired.push({ kind: 'month', month: cur.month })
  }
  return fired
}
