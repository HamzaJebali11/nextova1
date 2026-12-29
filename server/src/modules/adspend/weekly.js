import mongoose from 'mongoose'
import AdSpend from './adspend.model.js'
import AdSpendWeek from './adWeek.model.js'
import Product from '../products/product.model.js'
import Settings from '../settings/settings.model.js'
import AuditLog from '../system/audit.model.js'
import { httpError } from '../../utils/httpError.js'
import { archivedLabels } from '../../utils/visibility.js'
import { testSettings, weekOf, qatarDay, QATAR_MS } from '../../utils/testWeek.js'
import { profitReport, addDays } from '../../utils/reportData.js'
import { JobRun } from '../system/system.models.js'
import PushSubscription from '../push/push.model.js'
import { pushState, deliver } from '../push/push.service.js'

// WEEKLY AD SPEND REMINDER (Dashboard › Weekly routine › Ad spend).
// - Due from Sunday 00:00 Qatar time for the PREVIOUS week (the weekly card's week, Sunday to Saturday by default).
//   Missed weeks carry over (money accuracy matters): up to 8 weeks back, oldest first, each saved separately.
//   Weeks before the first visit are never listed (adSpendRemindFrom, set once).
// - Saving a week writes each product's weekly amount as 7 EXISTING ad spend entries (one per day, days: 1), flagged
//   source 'weekly' + week. The 7 parts are whole fils that add up EXACTLY to the amount (the rest on the last day).
//   Saving again replaces ONLY those flagged entries of that product and week: entries you added yourself on the
//   Ads and costs page are never read for writing, changed or deleted.
// - Nothing here changes how ad spend is counted: every report reads these entries like any other.

const DAY = 24 * 60 * 60 * 1000
export const MAX_WEEKS = 8
export const MAX_WEEK_AMOUNT = 100000 // QAR per product per week: anything above is a typing mistake
export const MAX_ROWS = 100
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const r2 = (n) => Math.round(n * 100) / 100

// the Qatar day key (YYYY-MM-DD) of a moment, and the moment a Qatar day starts
export const keyOf = (date) => new Date(new Date(date).getTime() + QATAR_MS).toISOString().slice(0, 10)
export const startOfKey = (k) => new Date(Date.parse(`${k}T00:00:00Z`) - QATAR_MS)

// "Sun 14 Dec - Sat 20 Dec"
export function shortWeekLabel(start) {
  const a = qatarDay(start.getTime())
  const b = qatarDay(start.getTime() + 6 * DAY)
  return `${SHORT_DAYS[a.wd]} ${a.d} ${SHORT_MONTHS[a.m]} - ${SHORT_DAYS[b.wd]} ${b.d} ${SHORT_MONTHS[b.m]}`
}

// a weekly amount in 7 daily parts, in whole fils, that add up EXACTLY to it (the leftover fils on the last day)
export function splitWeek(amount) {
  const fils = Math.round(Number(amount) * 100)
  const base = Math.floor(fils / 7)
  return Array.from({ length: 7 }, (_, i) => (i === 6 ? fils - base * 6 : base) / 100)
}

// an amount typed by the admin: digits, at most 2 decimals, 0 to MAX_WEEK_AMOUNT. Returns the number or null.
export function parseAmount(raw) {
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : ''
  if (!/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 && n <= MAX_WEEK_AMOUNT ? n : null
}

// the 8 completed weeks that can be saved, newest first: [{ start, next, key }]
export function savableWeeks(now, weekStartsOn) {
  const cur = weekOf(now, weekStartsOn).start.getTime()
  return Array.from({ length: MAX_WEEKS }, (_, i) => {
    const start = new Date(cur - (i + 1) * 7 * DAY)
    return { start, next: new Date(start.getTime() + 7 * DAY), key: keyOf(start) }
  })
}

// "Remind me tomorrow": the next Qatar midnight
export const tomorrowStart = (now) => new Date(weekOf(now, qatarDay(now).wd).start.getTime() + DAY)

const who = (admin) => String(admin?.name || admin?.email || 'admin').slice(0, 120)

async function readSettings() {
  return (await Settings.findOne({ key: 'main' }).select('testWeekStartsOn adSpendRemindFrom adSpendSnoozeUntil adSpendPush').lean()) || {}
}

// ---------------------------------------------------------------- the state (card, pill, push)
// { due, pending: [{ key, label }] oldest first, snoozedUntil, push }
export async function weeklyState(now = Date.now()) {
  const s = await readSettings()
  const cfg = testSettings(s)
  const weeks = savableWeeks(now, cfg.weekStartsOn)
  let from = s.adSpendRemindFrom ? new Date(s.adSpendRemindFrom) : null
  if (!from) {
    // the first visit: only the week that just ended can be due (older weeks were entered on the Ads and costs page)
    from = weeks[0].start
    await Settings.updateOne({ key: 'main', adSpendRemindFrom: { $exists: false } }, { $set: { adSpendRemindFrom: from } })
  }
  const open = weeks.filter((w) => w.start.getTime() >= from.getTime())
  const saved = open.length
    ? new Set((await AdSpendWeek.find({ weekStart: { $in: open.map((w) => w.start) }, savedAt: { $exists: true } }).select('weekStart').lean())
      .map((d) => new Date(d.weekStart).getTime()))
    : new Set()
  const pending = open.filter((w) => !saved.has(w.start.getTime())).reverse()
    .map((w) => ({ key: w.key, label: shortWeekLabel(w.start) }))
  const snoozed = s.adSpendSnoozeUntil && new Date(s.adSpendSnoozeUntil).getTime() > now ? new Date(s.adSpendSnoozeUntil) : null
  return {
    due: pending.length > 0 && !snoozed,
    pending,
    snoozedUntil: pending.length && snoozed ? snoozed : null,
    lastWeek: { key: weeks[0].key, label: shortWeekLabel(weeks[0].start) },
    push: s.adSpendPush === true,
  }
}

// a week key the admin may open or save: one of the last 8 completed weeks
function weekFor(key, now, weekStartsOn) {
  const w = typeof key === 'string' ? savableWeeks(now, weekStartsOn).find((x) => x.key === key) : null
  if (!w) throw httpError(400, 'Choose one of the last 8 weeks')
  return w
}

// spend per product and per Qatar day of the entries that touch [from, to) (an entry covers `days` days from its start)
async function spendTouching(from, to, extra = {}) {
  const list = await AdSpend.find({ product: { $ne: null }, startDate: { $lt: to, $gte: new Date(from.getTime() - 366 * DAY) }, ...extra })
    .select('startDate days amount product source week').lean()
  const out = [] // { product, day (ms of the Qatar midnight), amount, weekly (flagged entry of week ms) }
  for (const a of list) {
    const start = startOfKey(keyOf(a.startDate)).getTime()
    const days = Math.max(1, Number(a.days) || 1)
    const per = (Number(a.amount) || 0) / days
    for (let i = 0; i < days; i++) {
      const day = start + i * DAY
      if (day < from.getTime() || day >= to.getTime()) continue
      out.push({ product: String(a.product), day, amount: per, weekly: a.source === 'weekly' ? new Date(a.week).getTime() : null })
    }
  }
  return out
}

// ---------------------------------------------------------------- one week's rows
export async function weekRows(key, now = Date.now()) {
  const cfg = testSettings(await readSettings())
  const w = weekFor(key, now, cfg.weekStartsOn)
  const prev = w.start.getTime() - 7 * DAY
  const recentFrom = new Date(w.start.getTime() - 28 * DAY)

  const [parts, running, mark] = await Promise.all([
    spendTouching(recentFrom, w.next),
    // (a) products with "Ads running" ticked during that week (ticked before it ended and still ticked, or decided in it)
    Product.find({ isTest: true, adsRunningAt: { $lt: w.next }, $or: [{ adsRunning: true }, { testResultAt: { $gte: w.start } }] })
      .select('_id').lean(),
    AdSpendWeek.findOne({ weekStart: w.start }).select('savedAt savedBy total').lean(),
  ])
  const by = new Map()
  const row = (id) => by.get(id) || by.set(id, { lastWeek: 0, saved: 0, manual: 0, savedAny: false, ads: false, recent: false }).get(id)
  for (const x of parts) {
    const r = row(x.product)
    r.recent = true // (b) ad spend in the last 4 weeks (this week included)
    if (x.day >= prev && x.day < w.start.getTime()) r.lastWeek += x.amount
    if (x.day >= w.start.getTime()) {
      if (x.weekly === w.start.getTime()) { r.saved += x.amount; r.savedAny = true } else r.manual += x.amount
    }
  }
  for (const p of running) row(String(p._id)).ads = true

  const ids = [...by.keys()].filter((id) => mongoose.isValidObjectId(id))
  const products = archivedLabels(await Product.find({ _id: { $in: ids } }).select('name images lifecycle').lean())
  const rows = products.map((p) => {
    const r = by.get(String(p._id))
    return {
      id: String(p._id),
      name: p.name?.en || p.name?.ar || '(no name)',
      image: p.images?.[0]?.url || '',
      lastWeek: r2(r.lastWeek),
      amount: r.savedAny ? r2(r.saved) : null, // what the reminder saved for this week (null = nothing yet)
      manual: r2(r.manual),                    // entries you added yourself that fall in this week
      adsRunning: r.ads,
    }
  }).sort((a, b) => (b.adsRunning - a.adsRunning) || (b.lastWeek - a.lastWeek) || a.name.localeCompare(b.name))

  return {
    week: { key: w.key, label: shortWeekLabel(w.start), from: w.key, to: addDays(w.key, 6) },
    rows,
    saved: mark?.savedAt ? { at: mark.savedAt, total: mark.total ?? 0 } : null,
  }
}

// "Add another product": 20 products by name (a literal, case-insensitive search), never pending deletion
const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export async function searchProducts(q) {
  const text = String(q || '').trim().slice(0, 100)
  const filter = { lifecycle: { $nin: ['pending_delete', 'deleting'] } }
  if (text) {
    const rx = new RegExp(escapeRx(text), 'i')
    filter.$or = [{ 'name.en': rx }, { 'name.ar': rx }]
  }
  const list = archivedLabels(await Product.find(filter).sort({ createdAt: -1 }).limit(20).select('name images lifecycle').lean())
  return list.map((p) => ({ id: String(p._id), name: p.name?.en || p.name?.ar || '(no name)', image: p.images?.[0]?.url || '' }))
}

// ---------------------------------------------------------------- save one week
// rows: [{ product, amount }] (amount a text such as "120.50"); noAds: true = "No ads this week" (every weekly amount
// of that week becomes 0). confirmManual: true after "Save anyway".
export async function saveWeek(key, { rows = [], noAds = false, confirmManual = false } = {}, admin, now = Date.now()) {
  const cfg = testSettings(await readSettings())
  const w = weekFor(key, now, cfg.weekStartsOn)

  // 1) the amounts (each product once, a valid amount)
  const list = []
  const seen = new Set()
  for (const r of rows) {
    const id = String(r?.product || '')
    if (!mongoose.isValidObjectId(id) || !/^[a-f0-9]{24}$/i.test(id)) throw httpError(400, 'Invalid product')
    if (seen.has(id)) throw httpError(400, 'A product is in the list twice')
    seen.add(id)
    const amount = noAds ? 0 : parseAmount(r.amount)
    if (amount === null) throw httpError(400, `Enter an amount from 0 to ${MAX_WEEK_AMOUNT.toLocaleString('en-US')} QAR, with at most 2 decimals`)
    list.push({ product: id, amount })
  }
  const products = await Product.find({ _id: { $in: list.map((x) => x.product) } }).select('name').lean()
  if (products.length !== list.length) throw httpError(400, 'A product in the list no longer exists. Reload the list.')
  const nameOf = new Map(products.map((p) => [String(p._id), p.name?.en || p.name?.ar || '']))

  // 2) manual entries for a product that gets an amount: the admin decides first ("Save anyway" / "Cancel")
  if (!confirmManual) {
    const paid = new Set(list.filter((x) => x.amount > 0).map((x) => x.product))
    const manual = new Map()
    if (paid.size) {
      for (const x of await spendTouching(w.start, w.next, { product: { $in: [...paid].map((id) => new mongoose.Types.ObjectId(id)) }, source: { $ne: 'weekly' } })) {
        manual.set(x.product, (manual.get(x.product) || 0) + x.amount)
      }
    }
    const found = [...manual].filter(([, a]) => a > 0).map(([id, a]) => ({ product: id, name: nameOf.get(id), amount: r2(a) }))
    if (found.length) {
      const e = httpError(409, 'You already have manual ad spend for this product this week. Saving will add the weekly amount on top.')
      e.payload = { code: 'MANUAL', manual: found }
      throw e
    }
  }

  // 3) one save per week at a time (a second click or tab gets a clear answer, nothing is written twice)
  const lockUntil = new Date(now + 30 * 1000)
  try {
    await AdSpendWeek.findOneAndUpdate(
      { weekStart: w.start, $or: [{ lockUntil: { $exists: false } }, { lockUntil: { $lte: new Date(now) } }] },
      { $set: { lockUntil } },
      { upsert: true },
    )
  } catch (e) {
    if (e?.code === 11000) throw httpError(409, 'This week is being saved already. Wait a moment.')
    throw e
  }

  try {
    // 4) replace ONLY the flagged entries of that week (all products for "No ads", else the products in the list)
    const flagged = { source: 'weekly', week: w.start }
    if (noAds) await AdSpend.deleteMany(flagged)
    for (const x of list) {
      const pid = new mongoose.Types.ObjectId(x.product)
      // Round 19: a week you marked "Test only" stays test only when it is saved again (its entries are replaced)
      const before = noAds ? [] : await AdSpend.find({ ...flagged, product: pid }).select('countsInCost').lean()
      const test = before.length > 0 && before.every((a) => a.countsInCost === false)
      if (!noAds) await AdSpend.deleteMany({ ...flagged, product: pid })
      if (x.amount <= 0) continue
      await AdSpend.insertMany(splitWeek(x.amount).map((amount, i) => ({
        startDate: new Date(w.start.getTime() + i * DAY), days: 1, amount, product: pid,
        note: 'Weekly reminder', source: 'weekly', week: w.start, ...(test ? { countsInCost: false } : {}),
      })))
    }
    const total = r2(list.reduce((s, x) => s + x.amount, 0))
    await AdSpendWeek.updateOne({ weekStart: w.start }, {
      $set: { savedAt: new Date(now), savedBy: who(admin), total, products: list.filter((x) => x.amount > 0).length },
      $unset: { lockUntil: 1 },
    })
    await AuditLog.create({
      action: 'adspend.weekly', by: who(admin), week: w.start,
      details: { rows: list.map((x) => ({ product: x.product, name: String(nameOf.get(x.product) || '').slice(0, 200), amount: x.amount })), total, noAds: !!noAds, confirmManual: !!confirmManual },
    })

    // 5) the one-line profit check, read with the existing report (nothing in it changes)
    let profit = null
    try {
      const t = (await profitReport({ kind: 'custom', from: w.key, to: addDays(w.key, 6) })).totals
      profit = { revenue: t.revenue, fullCost: r2(t.baseCost + t.deliveryCost + t.adSpend), profit: t.net }
    } catch { /* the check is optional */ }

    return { saved: true, week: { key: w.key, label: shortWeekLabel(w.start) }, total, profit, state: await weeklyState(now) }
  } catch (e) {
    await AdSpendWeek.updateOne({ weekStart: w.start }, { $unset: { lockUntil: 1 } }).catch(() => {})
    throw e
  }
}

// "Remind me tomorrow": the due state hides until the next Qatar midnight (nothing is lost)
export async function snooze(now = Date.now()) {
  const until = tomorrowStart(now)
  await Settings.updateOne({ key: 'main' }, { $set: { adSpendSnoozeUntil: until } }, { upsert: true, setDefaultsOnInsert: true })
  return weeklyState(now)
}

// Sunday 10:00 Qatar time phone reminder (Settings › Notifications), once per week, only while due
export function pushMessage(state) {
  const n = state.pending.length
  return {
    title: 'Weekly ad spend',
    body: n > 1 ? `${n} weeks to enter, oldest ${state.pending[0].label}` : `Enter last week's ad spend (${state.pending[0].label})`,
    url: '/admin?tab=adspend',
    tag: 'adspend-weekly',
  }
}

// called by the scheduler on Sunday from 10:00 Qatar time when the switch is on: one push per week (a JobRun record
// claims it first, so a restart or a second server copy never sends it twice), only while ad spend is due.
// PUSH_DRY_RUN=1 prepares it without sending (tests).
export async function adSpendPushReminder(now = Date.now()) {
  const state = await weeklyState(now)
  if (!state.due) return 'not-due'
  try { await JobRun.create({ key: `adspend-push:${state.lastWeek.key}` }) } catch { return 'already' }
  const push = await pushState()
  if (!push.on) return 'push-off'
  const subs = await PushSubscription.find({}).select('+keys.p256dh +keys.auth endpoint').limit(50).lean()
  if (!subs.length) return 'no-device'
  const out = await deliver(subs, pushMessage(state))
  await JobRun.updateOne({ key: `adspend-push:${state.lastWeek.key}` }, { result: push.dryRun ? 'dry-run' : `sent ${out.sent}` })
  return push.dryRun ? 'dry-run' : 'sent'
}
