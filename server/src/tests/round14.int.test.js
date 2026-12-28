// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 14: the Dashboard monthly and yearly GOAL.
//   - bars = running totals by Qatar day / month (delivered orders by delivered date), averages, needed, forecast
//   - 50 / 80 / 100 % alerts: exactly once (also with parallel checks), flags reset when the goal changes, a goal
//     lowered below the total = no alert, a return after delivery, zero sales, 23:30 / 00:30 month and year edges
//   - a delivered order triggers the check; bell entries; phone push in dry run only; admin only; strict input
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database. Every record is named TEST_R14 and removed at the end (listed first); the settings and
// any goal that existed for the current month / year are put back exactly; other data stays byte-identical.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R14'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }
process.env.GOAL_CHECK_DELAY_MS = '200' // the check after a delivered order runs 0.2 s later in the tests

let base, server, token, M, G, qToday
const ids = { orders: [] }
let ipN = 1
const ip = () => `10.114.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function http(method, path, body, { auth = true } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')
const at = (day, hm) => new Date(`${day}T${hm}:00+03:00`) // a Qatar time

// a delivered order written straight to the database: delivered `when` (Qatar time), total = price
async function delivered(when, total, { status = 'delivered' } = {}) {
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455140000', zone: '55', street: '12', building: '7' },
    items: [{ product: ids.product, name: `${T} Goal`, price: total, qty: 1, cost: 0 }], subtotal: total, deliveryFee: 0, total, status, source: 'website',
  })
  await M.Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: when, updatedAt: when, ...(status === 'delivered' ? { deliveredAt: when } : {}) } })
  ids.orders.push(o._id)
  return o._id
}
// bell entries of a goal; the key ends with the goal's creation time, left out here
const goalAlerts = async (id) => (await M.InsightAlert.find({ key: new RegExp(`^goal:${id.replace(/[-:]/g, (c) => `\\${c}`)}:`) }).sort({ key: 1 }).lean()).map((a) => ({ ...a, key: a.key.replace(/:\d+$/, '') }))

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  ;({ qToday } = await import('../utils/dateRange.js'))
  G = await import('../modules/goals/goals.js')
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    Goal: (await import('../modules/goals/goal.model.js')).default,
    InsightAlert: (await import('../modules/insights/insightAlert.model.js')).default,
    Push: (await import('../modules/push/push.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
  }
  await Promise.all(Object.values(M).map((m) => m.init().catch(() => {})))
  const app = express()
  app.set('trust proxy', 1)
  app.use(express.json())
  app.use('/api/v1', routes)
  app.use(notFound)
  app.use(errorHandler)
  server = app.listen(0)
  base = `http://127.0.0.1:${server.address().port}`
  const admin = await M.Admin.create({ name: `${T} Admin`, email: `${T.toLowerCase()}@example.com`, password: 'x'.repeat(60), role: 'owner' })
  ids.admin = admin._id
  token = jwt.sign({ id: admin._id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })
  ids.oldProducts = hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.oldOrders = hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.oldAlerts = hash(await M.InsightAlert.collection.find({}).sort({ _id: 1 }).toArray())
  ids.oldPush = hash(await M.Push.collection.find({}).sort({ _id: 1 }).toArray())
  ids.settingsExisted = !!(await M.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await M.Settings.collection.findOne({ key: 'main' })
  const today = qToday()
  ids.curGoals = await M.Goal.collection.find({ _id: { $in: [`month:${today.slice(0, 7)}`, `year:${today.slice(0, 4)}`] } }).toArray()
  ids.otherGoals = hash(await M.Goal.collection.find({ _id: { $nin: [`month:${today.slice(0, 7)}`, `year:${today.slice(0, 4)}`] } }).sort({ _id: 1 }).toArray())
  // known costs: no delivery costs; the push switch of the store ON (the push itself stays a dry run)
  await M.Settings.updateOne({ key: 'main' }, { $set: { deliveryCostPerOrder: 0, failedDeliveryCost: 0, pushOff: false } }, { upsert: true })
  const p = await M.Product.create({ name: { en: `${T} Goal`, ar: 'هدف' }, slug: 'test-r14-goal', price: 100, costPrice: 0, stock: 50, isActive: true, images: [{ url: 'https://example.com/r14.jpg' }] })
  ids.product = p._id
  // the sample years must be empty (else the exact numbers below would mix with other data)
  const { dailyFacts, sumDays } = await import('../utils/bestPeriods.js')
  const f = await dailyFacts('2022-01-01', '2023-12-31')
  const s = sumDays(f, '2022-01-01', '2023-12-31')
  assert.equal(s.revenue + s.adSpend + s.orders, 0, '2022 / 2023 must be empty in the test database')
  assert.equal(await M.Goal.countDocuments({ _id: { $in: ['month:2022-06', 'year:2022', 'month:2022-07', 'month:2022-12', 'month:2023-01', 'year:2023', 'month:2024-02'] } }), 0)
})

after(async () => {
  if (!SAFE) return
  await G?._goalCheckIdle?.()
  server?.close()
  const today = qToday()
  const orders = await M.Order.find({ _id: { $in: ids.orders } }).select('orderNumber').lean()
  const goals = await M.Goal.find({ updatedBy: new RegExp(`^${T}`) }).select('_id').lean()
  const testGoalIds = [...new Set([...goals.map((g) => g._id), 'month:2022-06', 'year:2022', 'month:2022-07', 'month:2022-12', 'month:2023-01', 'year:2023', 'month:2024-02', `month:${today.slice(0, 7)}`, `year:${today.slice(0, 4)}`])]
  const alerts = []
  const alertsMore = await M.InsightAlert.find({ key: new RegExp(`^goal:(month:2022|year:2022|month:2023|year:2023|month:${today.slice(0, 7)}:|year:${today.slice(0, 4)}:)`) }).select('key').lean()
  const allAlerts = [...new Map([...alerts, ...alertsMore].map((a) => [a.key, a])).values()]
  const pushN = await M.Push.countDocuments({ endpoint: /TEST_R14/ })
  console.log(`[cleanup] ${T} records: ${orders.length} orders (${orders.map((o) => o.orderNumber).join(', ')}), 1 product (test-r14-goal), ${testGoalIds.length} goal ids checked (${goals.length} test goals), ${allAlerts.length} bell entries (${allAlerts.map((a) => a.key).join(', ')}), ${pushN} push subscription, 1 admin; settings and current goals restored`)
  await M.Order.deleteMany({ _id: { $in: ids.orders } })
  await M.Product.deleteOne({ _id: ids.product })
  await M.Goal.deleteMany({ _id: { $in: testGoalIds } })
  if (ids.curGoals.length) await M.Goal.collection.insertMany(ids.curGoals)
  await M.InsightAlert.deleteMany({ key: { $in: allAlerts.map((a) => a.key) } })
  await M.Push.deleteMany({ endpoint: /TEST_R14/ })
  await M.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await M.Settings.collection.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await M.Settings.deleteOne({ key: 'main' })
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'products back as before')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'orders back as before')
  assert.equal(hash(await M.InsightAlert.collection.find({}).sort({ _id: 1 }).toArray()), ids.oldAlerts, 'bell entries back as before')
  assert.equal(hash(await M.Push.collection.find({}).sort({ _id: 1 }).toArray()), ids.oldPush, 'push subscriptions back as before')
  assert.equal(hash(await M.Goal.collection.find({ _id: { $nin: [`month:${today.slice(0, 7)}`, `year:${today.slice(0, 4)}`] } }).sort({ _id: 1 }).toArray()), ids.otherGoals, 'other goals untouched')
  await mongoose.disconnect()
})

test('month: cumulative bars by Qatar day, 23:30 / 00:30 edges, averages, needed, forecast', opts, async () => {
  const D = '2022-06-10' // "today" for the maths (a Friday)
  // the goal is set first (nothing delivered yet): no threshold is passed, so no silent flags
  const g = await G.saveGoal('month', { metric: 'revenue', amount: 1000 }, { by: `${T} admin`, today: D })
  assert.equal(g.id, 'month:2022-06')
  assert.deepEqual(g.flags, { 50: null, 80: null, 100: null }) // nothing passed yet: no silent flags
  await delivered(at('2022-05-31', '23:30'), 999) // still May (Qatar), never June
  await delivered(at('2022-06-01', '00:30'), 100) // June 1
  await delivered(at('2022-06-02', '12:00'), 150)
  await delivered(at('2022-06-02', '23:30'), 50) // June 2 (not June 3)
  await delivered(at('2022-06-05', '10:00'), 200)
  await delivered(at('2022-06-10', '09:00'), 70) // today: in the total, not in the average
  await delivered(at('2022-06-10', '21:00'), 30, { status: 'returned' }) // never counted
  const s = await G.goalSummary({ today: D })
  const m = s.month
  assert.equal(m.days, 30)
  assert.equal(m.slots.length, 30)
  assert.deepEqual(m.slots.slice(0, 10).map((x) => x.cum), [100, 300, 300, 300, 500, 500, 500, 500, 500, 570])
  assert.deepEqual(m.slots.slice(0, 2).map((x) => x.amount), [100, 200])
  assert.ok(m.slots.slice(10).every((x) => x.future && x.cum === null), 'days after today are empty future bars')
  assert.equal(m.stats.total, 570)
  assert.equal(m.stats.pct, 57)
  assert.equal(m.stats.fullSlots, 9)
  assert.equal(m.stats.average, Math.round((500 / 9) * 100) / 100) // 9 full days, today (70) not counted
  assert.equal(m.stats.left, 21)
  assert.equal(m.stats.needed, Math.round((430 / 21) * 100) / 100)
  // 500 + 55.56 a day reaches 1,000 after ceil(500 / 55.56) = 9 more days -> day 18
  assert.deepEqual(m.stats.forecast, { kind: 'on', n: 18 })
  assert.equal(s.weekday, 5) // Friday
  // the year view of the same day: Jan-Apr 0, May 999 (the 23:30 order), June so far 570
  assert.deepEqual(s.year.slots.slice(0, 6).map((x) => x.amount), [0, 0, 0, 0, 999, 570])
  assert.equal(s.year.stats.fullSlots, 5) // June (in progress) not in the average
})

test('alerts: 50 / 80 / 100 % each exactly once, also with parallel checks; bell entries; push in dry run only', opts, async () => {
  const D = '2022-06-10'
  if (process.env.PUSH_DRY_RUN !== '1') throw new Error('PUSH_DRY_RUN=1 is required (no real push in tests)')
  // a test subscription with valid-looking keys and a push-service address: prepared, signed, NEVER sent (dry run)
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  await M.Push.create({ admin: ids.admin, endpoint: `https://fcm.googleapis.com/fcm/send/${T}-device`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') }, userAgent: T })
  await G.saveGoal('month', { metric: 'revenue', amount: 1000, alerts: { t50: true, t80: true, t100: true, push: true } }, { by: `${T} admin`, today: D })
  // 57 %: the 50 % alert was already sent by the Dashboard's fallback check (goalSummary in the previous test);
  // the same amount saved again keeps the flags, and 6 checks at the same time send nothing more
  assert.deepEqual((await goalAlerts('month:2022-06')).map((a) => a.key), ['goal:month:2022-06:0:50'])
  const runs = await Promise.all(Array.from({ length: 6 }, () => G.checkGoals({ today: D })))
  assert.deepEqual(runs.flat().filter((x) => x.id === 'month:2022-06'), [])
  await delivered(at('2022-06-10', '10:00'), 250) // 820 -> 82 %
  const r80 = await Promise.all([G.checkGoals({ today: D }), G.checkGoals({ today: D }), G.checkGoals({ today: D })])
  assert.deepEqual(r80.flat().filter((x) => x.id === 'month:2022-06').map((x) => x.threshold), [80])
  await delivered(at('2022-06-10', '11:00'), 180) // 1,000 -> 100 %
  assert.deepEqual((await G.checkGoals({ today: D })).filter((x) => x.id === 'month:2022-06').map((x) => x.threshold), [100])
  assert.deepEqual(await G.checkGoals({ today: D }), [])
  const list = await goalAlerts('month:2022-06')
  assert.deepEqual(list.map((a) => a.key), ['goal:month:2022-06:0:100', 'goal:month:2022-06:0:50', 'goal:month:2022-06:0:80'])
  assert.ok(list.every((a) => a.kind === 'goal' && !/\+974|Customer/.test(a.text)), 'no customer data in the bell')
  assert.match(list.find((a) => a.key.endsWith(':100')).text, /^Monthly goal \(June 2022 revenue\) reached: QAR 1,000 of QAR 1,000$/)
  const goal = (await G.goalSummary({ today: D })).month
  assert.equal(goal.stats.reached, true)
  assert.equal(goal.stats.reachedOn, 10)
  assert.deepEqual(goal.stats.forecast, { kind: 'reached', n: 10 })
  // the phone push: switched on, but only prepared (dry run) or off (no keys configured); never sent
  const { vapidConfig } = await import('../modules/push/push.service.js')
  assert.equal(goal.goal.flags[50].push, null) // sent while the push switch was still off
  for (const t of [80, 100]) assert.equal(goal.goal.flags[t].push, vapidConfig() ? 'dry-run' : 'off', `push ${t}`)
  assert.equal(goal.goal.flags[100].silent, false)
})

test('goal changed: flags reset (passed thresholds silently), new alerts once; goal lowered below the total: no alert', opts, async () => {
  const D = '2022-06-10'
  const before = (await goalAlerts('month:2022-06')).length
  // 2,000: the total (1,000) is already at 50 % -> recorded silently, no alert for it
  const g = await G.saveGoal('month', { metric: 'revenue', amount: 2000, alerts: { t50: true, t80: true, t100: true, push: false } }, { by: `${T} admin`, today: D })
  assert.equal(g.rev, 1)
  assert.equal(g.flags[50].silent, true)
  assert.equal(g.flags[80], null)
  assert.deepEqual(await G.checkGoals({ today: D }), [])
  await delivered(at('2022-06-10', '12:00'), 650) // 1,650 -> 82.5 %
  const r = await Promise.all([G.checkGoals({ today: D }), G.checkGoals({ today: D })])
  assert.deepEqual(r.flat().map((x) => x.threshold), [80])
  assert.equal((await goalAlerts('month:2022-06')).length, before + 1)
  // only the alert switches change: the flags stay
  const sameAmount = await G.saveGoal('month', { metric: 'revenue', amount: 2000, alerts: { t50: false, t80: true, t100: true, push: false } }, { by: `${T} admin`, today: D })
  assert.equal(sameAmount.rev, 1)
  assert.ok(sameAmount.flags[80] && !sameAmount.flags[80].silent)
  // lowered below the total: reached at once, every threshold recorded silently, NO alert
  const low = await G.saveGoal('month', { metric: 'revenue', amount: 500 }, { by: `${T} admin`, today: D })
  assert.equal(low.rev, 2)
  assert.ok([50, 80, 100].every((t) => low.flags[t]?.silent === true))
  assert.deepEqual(await G.checkGoals({ today: D }), [])
  assert.equal((await goalAlerts('month:2022-06')).length, before + 1)
  const s = (await G.goalSummary({ today: D })).month.stats
  assert.equal(s.reached, true)
  assert.equal(s.needed, null)
  // an alert switched OFF is recorded silently when crossed (switching it on later never sends an old alert)
  await G.saveGoal('month', { metric: 'revenue', amount: 3000, alerts: { t50: true, t80: false, t100: true, push: false } }, { by: `${T} admin`, today: D })
  await delivered(at('2022-06-10', '13:00'), 900) // 2,550 -> 85 %
  assert.deepEqual(await G.checkGoals({ today: D }), [])
  const off = (await G.goalSummary({ today: D })).month.goal
  assert.equal(off.flags[80].silent, true)
  assert.equal((await goalAlerts('month:2022-06')).length, before + 1)
})

test('a return after delivery: the total goes down, the alert already sent stays (not revoked)', opts, async () => {
  const D = '2022-06-10'
  await G.saveGoal('month', { metric: 'revenue', amount: 2500 }, { by: `${T} admin`, today: D }) // 2,550 passed: silent
  const id = await delivered(at('2022-06-10', '14:00'), 400) // 2,950
  await G.saveGoal('month', { metric: 'revenue', amount: 2900 }, { by: `${T} admin`, today: D }) // passed already: silent
  await M.Order.collection.updateOne({ _id: id }, { $set: { status: 'returned', deliveredAt: null, failure: { reason: 'refused', at: at('2022-06-10', '18:00'), by: T } } })
  const s = (await G.goalSummary({ today: D })).month
  assert.equal(s.stats.total, 2550) // the real number
  assert.equal(s.stats.reached, false)
  assert.ok(s.goal.flags[100], 'the flag stays: no second alert when the total passes again')
  await delivered(at('2022-06-10', '15:00'), 400)
  assert.deepEqual(await G.checkGoals({ today: D }), [])
})

test('zero sales: averages 0, forecast "add sales", needed = goal / days left, no NaN', opts, async () => {
  const D = '2022-07-15'
  await G.saveGoal('month', { metric: 'profit', amount: 5000 }, { by: `${T} admin`, today: D })
  const s = (await G.goalSummary({ today: D })).month
  assert.equal(s.days, 31)
  assert.equal(s.stats.total, 0)
  assert.equal(s.stats.average, 0)
  assert.deepEqual(s.stats.forecast, { kind: 'add-sales' })
  assert.equal(s.stats.needed, Math.round((5000 / 17) * 100) / 100)
  assert.ok(JSON.stringify(s).indexOf('NaN') === -1 && JSON.stringify(s).indexOf('Infinity') === -1)
  // no goal for the next month: last month's goal is offered, never applied by itself
  const aug = (await G.goalSummary({ today: '2022-08-03' })).month
  assert.equal(aug.goal, null)
  assert.deepEqual({ metric: aug.suggestion.metric, amount: aug.suggestion.amount }, { metric: 'profit', amount: 5000 })
  assert.equal(await M.Goal.countDocuments({ _id: 'month:2022-08' }), 0)
})

test('year: 12 cumulative months, the current month not in the average, needed per month, forecast', opts, async () => {
  const D = '2022-06-10'
  await G.saveGoal('year', { metric: 'revenue', amount: 12000 }, { by: `${T} admin`, today: D })
  const y = (await G.goalSummary({ today: D })).year
  assert.equal(y.slots.length, 12)
  const june = 100 + 200 + 200 + 70 + 250 + 180 + 650 + 900 + 400 // delivered in June so far (returns excluded)
  assert.equal(y.slots[5].amount, june)
  assert.equal(y.slots[4].cum, 999)
  assert.equal(y.slots[5].cum, 999 + june)
  assert.ok(y.slots.slice(6).every((s) => s.future))
  assert.equal(y.stats.fullSlots, 5)
  assert.equal(y.stats.average, Math.round((999 / 5) * 100) / 100)
  assert.equal(y.stats.left, 7) // June .. December
  assert.equal(y.stats.needed, Math.round(((12000 - 999 - june) / 7) * 100) / 100)
  // 999 + 199.8 a month never reaches 12,000 this year
  assert.deepEqual(y.stats.forecast, { kind: 'after-end' })
})

test('year and month edges at 23:30 / 00:30 Qatar time; leap February', opts, async () => {
  await delivered(at('2022-12-31', '23:30'), 300) // 2022, December
  await delivered(at('2023-01-01', '00:30'), 40) // 2023, January 1
  const dec = await G.goalSummary({ today: '2022-12-31' })
  assert.equal(dec.month.slots[30].amount, 300)
  assert.equal(dec.month.stats.total, 300)
  assert.equal(dec.year.slots[11].amount, 300)
  assert.equal(dec.year.stats.fullSlots, 11)
  const jan = await G.goalSummary({ today: '2023-01-01' })
  assert.equal(jan.month.stats.total, 40)
  assert.equal(jan.month.slots[0].amount, 40)
  assert.equal(jan.year.stats.total, 40)
  assert.equal(jan.year.stats.fullSlots, 0)
  assert.equal(jan.year.stats.average, null) // January: no full month yet
  assert.equal(jan.month.stats.average, null) // day 1: no full day yet
  // the year's suggestion: last year's goal
  assert.equal(jan.year.suggestion.amount, 12000)
  const feb = await G.goalSummary({ today: '2024-02-10' })
  assert.equal(feb.month.days, 29)
  assert.equal(feb.month.dates.at(-1), '2024-02-29')
})

test('a delivered order (status change) checks the goals by itself; GET /goals: admin only, strict input', opts, async () => {
  assert.equal((await http('GET', '/goals', undefined, { auth: false })).status, 401)
  assert.equal((await http('PUT', '/goals/month', { metric: 'revenue', amount: 5 }, { auth: false })).status, 401)
  assert.equal((await http('GET', '/goals?x=1')).status, 400)
  for (const bad of [{ metric: 'orders', amount: 5 }, { metric: 'revenue', amount: 0 }, { metric: 'revenue', amount: -3 }, { metric: 'revenue', amount: 'abc' },
    { metric: 'revenue', amount: 10000001 }, { metric: 'revenue', amount: 5, x: 1 }, { metric: 'revenue', amount: { $gt: 1 } }, { metric: 'revenue', amount: 5, alerts: { t50: 'on' } }]) {
    const r = await http('PUT', '/goals/month', bad)
    assert.equal(r.status, 400, JSON.stringify(bad))
  }
  assert.equal((await http('PUT', '/goals/week', { metric: 'revenue', amount: 5 })).status, 400)
  // the current month (real today): the goal just above the total now
  const now = await http('GET', '/goals')
  assert.equal(now.status, 200)
  const total = now.data.month.stats.total
  const amount = Math.max(1, Math.round((Math.max(0, total) + 100) * 100) / 100)
  const put = await http('PUT', '/goals/month', { metric: 'revenue', amount })
  assert.equal(put.status, 200, JSON.stringify(put.data))
  // an order marked Delivered through the admin: the check runs by itself (0.2 s later in the tests)
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455140001', zone: '55', street: '12', building: '7' },
    items: [{ product: ids.product, name: `${T} Goal`, price: 150, qty: 1, cost: 0 }], subtotal: 150, deliveryFee: 0, total: 150, status: 'out_for_delivery', source: 'website', stockTaken: false,
  })
  ids.orders.push(o._id)
  const st = await http('PATCH', `/orders/${o._id}/status`, { status: 'delivered' })
  assert.equal(st.status, 200, JSON.stringify(st.data))
  await sleep(600)
  await G._goalCheckIdle()
  const bell = await http('GET', '/insights/alerts')
  const mine = bell.data.items.filter((a) => a.kind === 'goal' && a.text.startsWith('Monthly goal'))
  assert.ok(mine.some((a) => /reached: QAR/.test(a.text)), 'the 100 % alert is in the bell')
  const after = await http('GET', '/goals')
  assert.equal(after.data.month.goal.flags[100].silent, false)
  assert.ok(after.data.month.stats.reached)
  // GET /goals again (the fallback check): nothing new
  const again = await http('GET', '/insights/alerts')
  assert.equal(again.data.items.filter((a) => a.kind === 'goal').length, bell.data.items.filter((a) => a.kind === 'goal').length)
  // remove
  assert.equal((await http('DELETE', '/goals/month')).data.removed, 1)
  assert.equal((await http('GET', '/goals')).data.month.goal, null)
})
