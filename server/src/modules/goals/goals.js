// MONTHLY AND YEARLY GOALS: the numbers of the Dashboard "Goal" card and its 50 / 80 / 100 % alerts.
//
// NUMBERS: re-use the Best periods function (utils/bestPeriods.js dailyFacts + sumDays), so a goal's revenue and
// profit are exactly the Best periods / Reports numbers:
//   revenue = total of DELIVERED orders, on their delivered day (Qatar time)
//   profit  = delivered revenue - base cost of the stock bought in the days (whole batches, on the purchase date) - delivery costs (Settings) - ad spend of the days
// The database groups by Qatar day; months and years are sums of their days. Never a list of orders.
//
// AVERAGE RULE (one rule for both tabs): today / the current month is NOT counted in the average until it ends.
//   average per day   = total of the full days that ended (day 1 .. yesterday) / number of those days
//   average per month = total of the full months that ended (January .. last month) / number of those months
// The big number and "needed" use everything so far (today included). Needed = (goal - total so far) / days (months)
// left INCLUDING today (this month). Forecast = the first day (month) where the full-days total plus the average
// per day reaches the goal.
import Goal from './goal.model.js'
import { checkYearly } from './yearly.js'
import InsightAlert from '../insights/insightAlert.model.js'
import PushSubscription from '../push/push.model.js'
import { pushState, deliver, dryRun } from '../push/push.service.js'
import { pendingOrdersCount } from '../counts/pending.js'
import { dailyFacts, sumDays, monthStart, monthEnd } from '../../utils/bestPeriods.js'
import { qToday, addDays } from '../../utils/dateRange.js'
import { httpError } from '../../utils/httpError.js'

export const THRESHOLDS = [50, 80, 100]
export const MAX_AMOUNT = 10000000 // QAR 10 million: a sensible upper limit for one goal
export const METRICS = ['revenue', 'profit']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const pad = (n) => String(n).padStart(2, '0')

export const monthKeyOf = (day) => day.slice(0, 7) // 'YYYY-MM'
export const yearKeyOf = (day) => day.slice(0, 4) // 'YYYY'
export const goalId = (period, key) => `${period}:${key}`
export function previousKey(period, key) {
  if (period === 'year') return String(Number(key) - 1)
  const [y, m] = key.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`
}
export const daysInMonth = (y, m) => Number(monthEnd(y, m).slice(8, 10))

// ---------------- pure maths (unit tested) ----------------

// one bar per day of the month (or per month of the year): the period's own amount and the running total.
// values: amount of each slot (index 0 = day 1 / January); `now` = the 1-based slot of today / this month.
export function cumulative(values, now) {
  let cum = 0
  return values.map((v, i) => {
    const future = i + 1 > now
    if (!future) cum = r2(cum + (Number(v) || 0))
    return { n: i + 1, amount: future ? 0 : r2(v), cum: future ? null : cum, future }
  })
}

// the three stat boxes and the header. slots: the result of cumulative(); now: today's slot (1-based); goal: amount
// or null. Never NaN or Infinity: a missing average is null and the forecast says why.
export function goalStats(slots, now, goal) {
  const last = slots.length
  const total = now >= 1 ? slots[Math.min(now, last) - 1].cum : 0
  const fullSlots = Math.max(0, Math.min(now, last + 1) - 1) // the slots that ENDED (today / this month not counted)
  const fullTotal = fullSlots ? slots[fullSlots - 1].cum : 0
  const average = fullSlots ? r2(fullTotal / fullSlots) : null
  const left = Math.max(0, last - now + 1) // today / this month included
  const out = { total: r2(total), fullSlots, fullTotal: r2(fullTotal), average, left, pct: null, reached: false, reachedOn: null, needed: null, forecast: null, projected: null }
  if (!(goal > 0)) return out
  out.pct = Math.round((total / goal) * 1000) / 10
  out.reached = total >= goal
  if (out.reached) {
    // the first slot whose running total reached the goal (a return can move the total down again later: then the
    // goal is no longer "reached" and this is null)
    const hit = slots.find((s) => !s.future && s.cum >= goal)
    out.reachedOn = hit ? hit.n : now
    out.forecast = { kind: 'reached', n: out.reachedOn }
    return out
  }
  out.needed = left ? r2((goal - total) / left) : null
  if (average === null) out.forecast = { kind: 'wait' } // day 1 / January: no full day (month) yet
  else if (average <= 0) out.forecast = { kind: 'add-sales' } // zero sales (or a loss) so far: no date can be given
  else {
    const n = fullSlots + Math.ceil((goal - fullTotal) / average)
    out.forecast = n > last ? { kind: 'after-end' } : { kind: 'on', n }
  }
  // "at this pace": the full-days total + the average for every slot left (today / this month included)
  if (average !== null) out.projected = r2(fullTotal + average * left)
  return out
}

// the period's facts by day -> { month: values per day, year: values per month }
function seriesValues(facts, y, m, metric, today) {
  const L = daysInMonth(y, m)
  const month = []
  for (let d = 1; d <= L; d++) {
    const k = `${y}-${pad(m)}-${pad(d)}`
    month.push(k > today ? 0 : sumDays(facts, k, k)[metric])
  }
  const year = []
  for (let mm = 1; mm <= 12; mm++) {
    const from = monthStart(y, mm)
    if (from > today) { year.push(0); continue }
    const to = monthEnd(y, mm) < today ? monthEnd(y, mm) : today
    year.push(sumDays(facts, from, to)[metric])
  }
  return { month, year }
}

// ---------------- goals in the database ----------------

const publicGoal = (g) => (g ? {
  id: g._id, period: g.period, key: g.key, metric: g.metric, amount: g.amount, rev: g.rev || 0,
  alerts: { t50: g.alerts?.t50 !== false, t80: g.alerts?.t80 !== false, t100: g.alerts?.t100 !== false, push: g.alerts?.push === true },
  flags: Object.fromEntries(THRESHOLDS.map((t) => [t, g.flags?.[`t${t}`] ? { at: g.flags[`t${t}`].at, silent: !!g.flags[`t${t}`].silent, push: g.flags[`t${t}`].push || null } : null])),
  updatedAt: g.updatedAt,
} : null)

// strict body: metric revenue | profit, amount a number > 0 and <= 10 million (2 decimals), alerts booleans
export function parseGoalBody(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  for (const k of Object.keys(b)) if (!['metric', 'amount', 'alerts'].includes(k)) throw httpError(400, `Unknown field ${String(k).slice(0, 20)}`)
  if (!METRICS.includes(b.metric)) throw httpError(400, 'Choose Revenue or Profit')
  const amount = typeof b.amount === 'number' ? b.amount : typeof b.amount === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(b.amount) ? Number(b.amount) : NaN
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'The goal must be a number above 0')
  if (amount > MAX_AMOUNT) throw httpError(400, `The goal can be at most QAR ${MAX_AMOUNT.toLocaleString('en-US')}`)
  const a = b.alerts === undefined ? {} : b.alerts
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw httpError(400, 'Alerts must be on / off switches')
  for (const k of Object.keys(a)) {
    if (!['t50', 't80', 't100', 'push'].includes(k)) throw httpError(400, `Unknown alert ${String(k).slice(0, 20)}`)
    if (typeof a[k] !== 'boolean') throw httpError(400, 'Alerts must be on / off switches')
  }
  return { metric: b.metric, amount: r2(amount), alerts: { t50: a.t50 !== false, t80: a.t80 !== false, t100: a.t100 !== false, push: a.push === true } }
}

// the period's total so far (today included), for the alerts and the "silent" flags
async function totalsNow(today, facts) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
  const f = facts || await dailyFacts(`${y}-01-01`, today)
  const month = sumDays(f, monthStart(y, m), today)
  const year = sumDays(f, `${y}-01-01`, today)
  return { month, year, facts: f }
}

// SET A GOAL (the current month or year only). A new amount or metric starts a new version: its flags are rebuilt,
// and the thresholds the total ALREADY passed are recorded silently (lowering a goal below the total shows "Reached"
// at once but never sends an alert for it). Changing only the alert switches keeps the flags.
export async function saveGoal(period, body, { by, today = qToday() } = {}) {
  if (!['month', 'year'].includes(period)) throw httpError(400, 'The period is month or year')
  const g = parseGoalBody(body)
  const key = period === 'month' ? monthKeyOf(today) : yearKeyOf(today)
  const id = goalId(period, key)
  const old = await Goal.findById(id).lean()
  const same = old && old.amount === g.amount && old.metric === g.metric
  if (same) {
    await Goal.updateOne({ _id: id }, { $set: { alerts: g.alerts, updatedBy: by } })
  } else {
    const { [period]: t } = await totalsNow(today)
    const total = t[g.metric]
    const at = new Date()
    const flags = {}
    for (const th of THRESHOLDS) if (total >= (g.amount * th) / 100) flags[`t${th}`] = { at, amount: g.amount, total, silent: true }
    const rev = old ? (old.rev || 0) + 1 : 0
    await Goal.updateOne({ _id: id }, { $set: { period, key, metric: g.metric, amount: g.amount, alerts: g.alerts, rev, flags, updatedBy: by } }, { upsert: true, runValidators: true })
  }
  return publicGoal(await Goal.findById(id).lean())
}

export async function removeGoal(period, { today = qToday() } = {}) {
  if (!['month', 'year'].includes(period)) throw httpError(400, 'The period is month or year')
  const key = period === 'month' ? monthKeyOf(today) : yearKeyOf(today)
  const r = await Goal.deleteOne({ _id: goalId(period, key) })
  return { removed: r.deletedCount }
}

const money = (n) => `QAR ${(Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
const periodName = (g) => (g.period === 'month' ? `${MONTHS[Number(g.key.slice(5, 7)) - 1]} ${g.key.slice(0, 4)}` : g.key)
const metricName = (m) => (m === 'profit' ? 'profit' : 'revenue')
export function alertText(g, t, total) {
  const what = `${g.period === 'month' ? 'Monthly' : 'Yearly'} goal (${periodName(g)} ${metricName(g.metric)})`
  return t >= 100 ? `${what} reached: ${money(total)} of ${money(g.amount)}` : `${what}: ${t}% reached, ${money(total)} of ${money(g.amount)}`
}

async function goalPush(g, t, total) {
  const state = await pushState()
  if (!state.on) return 'off'
  const subs = await PushSubscription.find({}).select('+keys.p256dh +keys.auth endpoint').limit(50).lean()
  if (!subs.length) return 'off'
  const count = await pendingOrdersCount()
  const r = await deliver(subs, { title: t >= 100 ? 'Goal reached' : `Goal ${t}%`, body: alertText(g, t, total), url: '/admin', tag: `goal-${g._id}-${g.rev || 0}-${t}`, count })
  if (dryRun()) return 'dry-run'
  return r.sent ? 'sent' : 'failed'
}

// CHECK THE GOALS (after an order is delivered, on Dashboard load, after a goal is saved). For each goal of the current
// month and year and each threshold reached: ONE atomic claim of the flag (filter: flag missing + same version). Only
// the request that wins the claim alerts: a bell entry (unique key), and a phone push if switched on.
export async function checkGoals({ today = qToday(), totals } = {}) {
  const goals = await Goal.find({ _id: { $in: [goalId('month', monthKeyOf(today)), goalId('year', yearKeyOf(today))] } }).lean()
  if (!goals.length) return []
  const t = totals || await totalsNow(today)
  const fired = []
  for (const g of goals) {
    const total = t[g.period][g.metric]
    for (const th of THRESHOLDS) {
      if (g.flags?.[`t${th}`] || total < (g.amount * th) / 100) continue
      const on = g.alerts?.[`t${th}`] !== false
      const flag = { at: new Date(), amount: g.amount, total, silent: !on }
      const won = await Goal.updateOne({ _id: g._id, rev: g.rev || 0, amount: g.amount, [`flags.t${th}`]: { $exists: false } }, { $set: { [`flags.t${th}`]: flag } })
      if (!won.modifiedCount || !on) continue
      fired.push({ id: g._id, threshold: th })
      // the key: goal, version, threshold and when this goal was created (a goal removed and set again gets new keys)
      await InsightAlert.create({ key: `goal:${g._id}:${g.rev || 0}:${th}:${new Date(g.createdAt || 0).getTime()}`, kind: 'goal', text: alertText(g, th, total), link: '/admin' }).catch(() => {})
      if (g.alerts?.push === true) {
        const push = await goalPush(g, th, total).catch(() => 'failed')
        await Goal.updateOne({ _id: g._id, rev: g.rev || 0 }, { $set: { [`flags.t${th}.push`]: push } })
      }
    }
  }
  return fired
}

// after an order is delivered: checked shortly after (many orders marked together = one check). Never throws, never
// delays the order.
let timer = null
let running = Promise.resolve()
export function goalCheckSoon(delay = Number(process.env.GOAL_CHECK_DELAY_MS) || 1500) {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    // the older monthly / yearly goals (kept as they were) and the yearly profit goal (Round 20)
    running = running.then(() => checkGoals()).then(() => checkYearly()).catch((e) => console.warn(`[goals] check failed: ${String(e?.message || e).slice(0, 120)}`))
  }, delay)
  timer.unref?.()
}
export const _goalCheckIdle = () => running

// ---------------- the Dashboard answer ----------------

function view(period, goal, suggestion, values, now, extra) {
  const slots = cumulative(values, now)
  return { period, ...extra, goal: publicGoal(goal), suggestion: !goal && suggestion ? { metric: suggestion.metric, amount: suggestion.amount, alerts: publicGoal(suggestion).alerts, key: suggestion.key } : null, slots, now, stats: goalStats(slots, now, goal?.amount ?? null) }
}

export async function goalSummary({ today = qToday() } = {}) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), d = Number(today.slice(8, 10))
  const mk = monthKeyOf(today), yk = yearKeyOf(today)
  const facts = await dailyFacts(`${y}-01-01`, today)
  const totals = await totalsNow(today, facts)
  await checkGoals({ today, totals }) // the fallback check (an order delivered while the check did not run)
  const ids = [goalId('month', mk), goalId('year', yk), goalId('month', previousKey('month', mk)), goalId('year', previousKey('year', yk))]
  const found = new Map((await Goal.find({ _id: { $in: ids } }).lean()).map((g) => [g._id, g]))
  const mg = found.get(ids[0]) || null, yg = found.get(ids[1]) || null
  const metricOf = (g, s) => (g || s)?.metric || 'revenue'
  const mMetric = metricOf(mg, found.get(ids[2])), yMetric = metricOf(yg, found.get(ids[3]))
  const mv = seriesValues(facts, y, m, mMetric, today).month
  const yv = seriesValues(facts, y, m, yMetric, today).year
  const L = daysInMonth(y, m)
  return {
    today, weekday: new Date(`${today}T00:00:00Z`).getUTCDay(),
    month: view('month', mg, found.get(ids[2]), mv, d, { key: mk, year: y, month: m, days: L, metric: mMetric, dates: Array.from({ length: L }, (_, i) => `${mk}-${pad(i + 1)}`) }),
    year: view('year', yg, found.get(ids[3]), yv, m, { key: yk, year: y, metric: yMetric }),
    rules: {
      average: 'Today (this month) is not counted in the average until it ends: average = total of the full days (months) that ended / their number.',
      needed: 'Needed = (goal - total so far, today included) / days (months) left, today (this month) included.',
      forecast: 'Forecast = the first day (month) where the full days total + the average per day reaches the goal.',
      profit: 'Profit = delivered revenue - base cost of the stock bought in the days (unit cost x units purchased, on the purchase date) - delivery costs (Settings) - ad spend of the days. The same profit as Best periods and Reports.',
    },
  }
}

// for the tests: the next month of a key, and today's last day
export const _internal = { seriesValues, totalsNow, addDays }
