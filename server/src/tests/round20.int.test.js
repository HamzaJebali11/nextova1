// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 20: the yearly profit goal
//   - monthly profits against a 120,000 goal: Jan 8,200 (below), Feb 10,400 (above), Mar 10,000 (on), Apr 12,600,
//     May 11,100, Jun 13,400, July in progress (today = 15 July of a quiet past year, so no real data is involved)
//   - every status and label, the message, the marker, ahead, average, needed, forecast; one month compared with
//     Reports and Best periods (identical); a test-only ad entry never counts; a Qatar month edge (00:30 on 1 July)
//   - a goal change recalculates and restarts the alerts of THAT year only; the month-target alert fires once (and not
//     again on the next check / page load); the 50 / 80 / 100 % alerts; push in dry run only
//   - a negative purchase month, a returned order after delivery, no goal (empty), the older 'year:YYYY' goal adopted
//     without being changed, strict input (400), admin only
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> node --test src/tests/round20.int.test.js
// Refuses any other database. Every record is named TEST_R20 and removed at the end; other data is unchanged (hash).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R20'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }
// the years used (checked empty first): Y = the scenario, Y2 = another year (its flags must not change), Y3 = an older goal
const Y = 2011, Y2 = 2012, Y3 = 2013
const TODAY = `${Y}-07-15`
const GOAL_IDS = [`yearly:${Y}`, `yearly:${Y2}`, `yearly:${Y3}`, `year:${Y3}`]
const BY = `${T} Admin`

let base, server, token, M, G, Y_, clearCache, BP, RD
const ids = { orders: [], products: [] }
const PROFITS = { 1: 8200, 2: 10400, 3: 10000, 4: 12600, 5: 11100, 6: 13400 }
const MINUS = '\u2212'
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function http(method, path, body, auth = true) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, data: await res.json().catch(() => ({})) }
}
// one delivered order on a Qatar day (or an exact UTC time)
async function order(total, when) {
  const at = when instanceof Date ? when : new Date(`${when}T12:00:00+03:00`)
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455200000', zone: '55', street: '12', building: '7' },
    items: [{ product: ids.products[0], name: `${T} item`, price: total, qty: 1 }], subtotal: total, deliveryFee: 0, total, status: 'delivered', source: 'website',
  })
  await M.Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: at, updatedAt: at, deliveredAt: at } })
  ids.orders.push(o._id)
  return o._id
}
const setTotal = (id, total) => M.Order.collection.updateOne({ _id: id }, { $set: { total, subtotal: total, 'items.0.price': total } })
const view = async (today = TODAY, year = Y) => { clearCache(); return Y_.yearView(year, { today }) }

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  clearCache = (await import('../modules/analytics/charts.js')).clearChartsCache
  BP = await import('../utils/bestPeriods.js')
  RD = await import('../utils/reportData.js')
  Y_ = await import('../modules/goals/yearly.js')
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
    Alert: (await import('../modules/insights/insightAlert.model.js')).default,
    Audit: (await import('../modules/system/audit.model.js')).default,
  }
  G = (await import('../modules/goals/goal.model.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/v1', routes)
  app.use(notFound)
  app.use(errorHandler)
  server = app.listen(0)
  base = `http://127.0.0.1:${server.address().port}`
  // never touch a goal that is already there
  assert.equal(await G.countDocuments({ _id: { $in: GOAL_IDS } }), 0, `the test years ${Y}-${Y3} must have no goal in this database`)
  // the year must be quiet (no other orders, purchases or ad spend): every month 0
  const quiet = await Y_.monthsOf(Y, `${Y}-12-31`)
  assert.ok(quiet.every((m) => m.profit === 0), `${Y} must have no other data in this database`)
  ids.otherGoals = hash(await G.collection.find({}).sort({ _id: 1 }).toArray())
  ids.otherOrders = hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  const admin = await M.Admin.create({ name: BY, email: 'test_r20@example.com', password: 'x'.repeat(60), role: 'owner' })
  ids.admin = admin._id
  token = jwt.sign({ id: admin._id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })

  const p = await M.Product.create({ name: { en: `${T} item`, ar: 'اختبار' }, slug: 'test-r20-item', price: 100, costPrice: 0, isActive: true })
  ids.products.push(p._id)
  // a purchase in August: 15 x 1,000 (the whole batch counts the day it is bought)
  const b = await M.Product.create({ name: { en: `${T} batch`, ar: 'دفعة' }, slug: 'test-r20-batch', price: 2000, costPrice: 1000, unitsPurchased: 15, batchPurchasedOn: `${Y}-08-10`, stock: 15, isActive: true })
  ids.products.push(b._id)
  // one order per finished month (the amount set so the month's profit is exact, whatever the delivery cost setting)
  ids.month = {}
  for (const m of [1, 2, 3, 4, 5, 6]) ids.month[m] = await order(PROFITS[m], `${Y}-${String(m).padStart(2, '0')}-15`)
  // July: 1,000 delivered at 00:30 on 1 July Qatar time (21:30 UTC on 30 June) + the rest on 10 July
  ids.edge = await order(1000, new Date(Date.UTC(Y, 5, 30, 21, 30)))
  ids.month[7] = await order(3900, `${Y}-07-10`)
  // August: one small order (the purchase makes the month negative)
  ids.month[8] = await order(800, `${Y}-08-20`)
  // a test-only ad entry in May (never counted)
  await M.AdSpend.create({ startDate: new Date(`${Y}-05-05T00:00:00+03:00`), days: 1, amount: 5000, product: p._id, note: `${T} test ad`, countsInCost: false })
  clearCache()
  const raw = await Y_.monthsOf(Y, `${Y}-12-31`)
  const want = { ...PROFITS, 7: 4900, 8: -14200 }
  for (const m of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const delta = want[m] - raw[m - 1].profit
    if (Math.abs(delta) > 0.001) {
      const o = await M.Order.findById(ids.month[m]).lean()
      await setTotal(ids.month[m], Math.round((o.total + delta) * 100) / 100)
    }
  }
  clearCache()
})

after(async () => {
  if (!SAFE) return
  server?.close()
  await (await import('../modules/goals/goals.js'))._goalCheckIdle()
  const nA = (await M.Alert.deleteMany({ key: new RegExp(`^yearly:(${Y}|${Y2}|${Y3}):`) })).deletedCount
  const nL = (await M.Audit.deleteMany({ action: 'goal.yearly', by: BY })).deletedCount
  const nG = (await G.deleteMany({ _id: { $in: GOAL_IDS } })).deletedCount
  const nAd = (await M.AdSpend.deleteMany({ product: { $in: ids.products } })).deletedCount
  await M.Order.deleteMany({ _id: { $in: ids.orders } })
  await M.Product.deleteMany({ _id: { $in: ids.products } })
  await M.Admin.deleteOne({ _id: ids.admin })
  clearCache()
  console.log(`[cleanup] ${T} records: ${ids.orders.length} orders, ${ids.products.length} products (test-r20-item, test-r20-batch), ${nAd} ad spend entry, ${nG} goals (${GOAL_IDS.join(', ')}), ${nA} alerts, ${nL} audit entries, 1 admin`)
  assert.equal(hash(await G.collection.find({}).sort({ _id: 1 }).toArray()), ids.otherGoals, 'goals back as before')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.otherOrders, 'orders back as before')
  await mongoose.disconnect()
})

test('1) no goal: an empty view (no statuses), the months still counted', opts, async () => {
  const v = await view()
  assert.equal(v.goal, null)
  assert.equal(v.message, null)
  assert.deepEqual(v.months.slice(0, 7).map((m) => m.profit), [8200, 10400, 10000, 12600, 11100, 13400, 4900])
  assert.ok(v.months.every((m) => m.label === ''))
})

test('2) monthly profit = the shared function: one month by hand against Reports and Best periods (identical); Qatar month edge; test ads never count', opts, async () => {
  const months = await Y_.monthsOf(Y, TODAY)
  const june = (await RD.profitReport({ from: `${Y}-06-01`, to: `${Y}-06-30` })).totals.net
  const facts = await BP.dailyFacts(`${Y}-06-01`, `${Y}-06-30`)
  assert.equal(months[5].profit, 13400)
  assert.equal(june, 13400, 'Reports')
  assert.equal(BP.sumDays(facts, `${Y}-06-01`, `${Y}-06-30`).profit, 13400, 'Best periods')
  // the 00:30 order of 1 July (Qatar) is in July, not June
  const july1 = await BP.dailyFacts(`${Y}-07-01`, `${Y}-07-01`)
  assert.equal(BP.sumDays(july1, `${Y}-07-01`, `${Y}-07-01`).revenue, 1000)
  assert.equal((await RD.profitReport({ from: `${Y}-05-01`, to: `${Y}-05-31` })).totals.net, 11100, 'the test-only ad entry is not counted')
})

test('3) set the goal 120,000: statuses, labels, totals, message; the 50 % already passed is recorded without an alert', opts, async () => {
  const g = await Y_.saveYearGoal({ year: Y, amount: '120,000', margin: 100 }, { by: BY, today: TODAY })
  assert.deepEqual([g.amount, g.margin, g.rev], [120000, 100, 0])
  const v = await view()
  assert.deepEqual(v.months.map((m) => m.kind), ['below', 'above', 'on', 'above', 'above', 'above', 'prog', 'none', 'none', 'none', 'none', 'none'])
  assert.deepEqual(v.months.slice(0, 7).map((m) => m.label), [`${MINUS}1.8k`, '+400', '±0', '+2.6k', '+1.1k', '+3.4k', '4.9k'])
  const t = v.totals
  assert.deepEqual([t.target, t.done, t.completed, t.total, t.pace, t.ahead, t.average, t.needed, t.forecast, t.pct, t.marker, t.reached],
    [10000, 6, 65700, 70600, 60000, 5700, 10950, 9050, 131400, 58.8, 0.5, false])
  assert.deepEqual(t.counts, { above: 4, on: 1, below: 1 })
  assert.equal(v.message.en, 'Congratulations! June profit was QAR 13,400, QAR 3,400 above the QAR 10,000 target. The extra stays in your yearly total.')
  assert.equal(v.message.tone, 'green')
  assert.match(v.message.ar, /يونيو/)
  const doc = await G.findById(`yearly:${Y}`).lean()
  assert.equal(doc.flags.t50.silent, true)
  assert.equal(await M.Alert.countDocuments({ key: new RegExp(`^yearly:${Y}:`) }), 0, 'setting a goal never alerts')
  const log = await M.Audit.findOne({ action: 'goal.yearly', by: BY }).lean()
  assert.deepEqual([log.details.year, log.details.old, log.details.new], [Y, null, { amount: 120000, margin: 100 }])
})

test('4) the month target alert fires once (not again on the next check or page load), in English and Arabic; push stays in dry run', opts, async () => {
  assert.deepEqual(await Y_.checkYearly({ today: TODAY }), [])
  // July passes its target: + 5,600
  const extra = await order(5600, `${Y}-07-12`)
  clearCache()
  await G.updateOne({ _id: `yearly:${Y}` }, { $set: { 'alerts.push': true } }) // push on: must stay a dry run
  const runs = await Promise.all([Y_.checkYearly({ today: TODAY }), Y_.checkYearly({ today: TODAY }), Y_.checkYearly({ today: TODAY })])
  assert.deepEqual(runs.flat(), [{ kind: 'month', month: 7 }], 'one alert, even with three checks at once')
  assert.deepEqual(await Y_.checkYearly({ today: TODAY }), [])
  const v = await view() // the page load (fallback check): nothing new
  const alerts = await M.Alert.find({ key: new RegExp(`^yearly:${Y}:`) }).lean()
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].text, 'July profit target reached: QAR 10,500 of QAR 10,000')
  assert.match(alerts[0].ar, /^تحقق هدف ربح يوليو/)
  assert.equal(alerts[0].link, '/admin/goal')
  const flag = (await G.findById(`yearly:${Y}`).lean()).monthFlags['07']
  assert.ok(['off', 'dry-run'].includes(flag.push), `push: ${flag.push} (never sent for real)`)
  assert.match(v.message.en, /July has already passed its target: QAR 10,500 so far, QAR 500 above QAR 10,000\.$/)
  await G.updateOne({ _id: `yearly:${Y}` }, { $set: { 'alerts.push': false } })
  ids.extra = extra
})

test('5) a goal change recalculates everything and restarts the alerts of that year only', opts, async () => {
  // another year with its own flags: must not change
  await Y_.saveYearGoal({ year: Y2, amount: 50000, margin: 0 }, { by: BY, today: TODAY })
  await G.updateOne({ _id: `yearly:${Y2}` }, { $set: { 'flags.t50': { at: new Date(), amount: 50000, total: 1, silent: false } } })
  const other = await G.findById(`yearly:${Y2}`).lean()
  const g = await Y_.saveYearGoal({ year: Y, amount: 90000, margin: 100 }, { by: BY, today: TODAY })
  assert.equal(g.rev, 1)
  const v = await view()
  assert.equal(v.totals.target, 7500)
  assert.deepEqual(v.months.slice(0, 6).map((m) => m.kind), ['above', 'above', 'above', 'above', 'above', 'above'])
  assert.equal(v.months[0].label, '+700')
  // the thresholds already passed (76,200 >= 80 % of 90,000) and July's target: recorded without alerts
  const doc = await G.findById(`yearly:${Y}`).lean()
  assert.deepEqual([!!doc.flags.t50?.silent, !!doc.flags.t80?.silent, doc.flags.t100, doc.monthFlags['07'].silent], [true, true, undefined, true])
  assert.deepEqual(await Y_.checkYearly({ today: TODAY }), [])
  assert.deepEqual(await G.findById(`yearly:${Y2}`).lean(), other, 'the other year is untouched')
  // the margin alone: the flags stay
  await Y_.saveYearGoal({ year: Y, amount: 90000, margin: 1000 }, { by: BY, today: TODAY })
  assert.equal((await G.findById(`yearly:${Y}`).lean()).rev, 1)
  assert.equal((await view()).months[2].kind, 'above', 'Mar 10,000 vs 7,500: 2,500 > 1,000')
  // back to 120,000 (rev 2): 50 % passed silently, July reached silently, no alert
  await Y_.saveYearGoal({ year: Y, amount: 120000, margin: 100 }, { by: BY, today: TODAY })
  assert.deepEqual(await Y_.checkYearly({ today: TODAY }), [])
  assert.equal(await M.Alert.countDocuments({ key: new RegExp(`^yearly:${Y}:`) }), 1)
  // reaching 80 %: one alert
  const big = await order(20000, `${Y}-07-13`)
  clearCache()
  assert.deepEqual(await Y_.checkYearly({ today: TODAY }), [{ kind: 'year', threshold: 80 }])
  assert.deepEqual(await Y_.checkYearly({ today: TODAY }), [])
  assert.match((await M.Alert.findOne({ key: new RegExp(`^yearly:${Y}:2:80:`) }).lean()).text, /^Yearly profit goal 2011: 80% reached, QAR 96,200 of QAR 120,000$/)
  await M.Order.deleteOne({ _id: big })
  ids.orders = ids.orders.filter((x) => String(x) !== String(big))
})

test('6) a negative purchase month; a returned order after delivery changes a past month', opts, async () => {
  let v = await view(`${Y}-09-10`)
  assert.equal(v.months[7].profit, -14200)
  assert.equal(v.months[7].kind, 'below')
  assert.equal(v.months[7].label, `${MINUS}24.2k`)
  assert.equal(v.message.en, 'August was QAR 24,200 below the QAR 10,000 target. The monthly target stays the same; your yearly total keeps counting.')
  assert.ok(Number.isFinite(v.totals.forecast) && Number.isFinite(v.totals.needed))
  // February's order is returned: February drops to 0 (red), the totals follow
  await M.Order.collection.updateOne({ _id: ids.month[2] }, { $set: { status: 'returned' } })
  v = await view()
  assert.deepEqual([v.months[1].profit <= 0, v.months[1].kind], [true, 'below'])
  assert.equal(v.totals.counts.below, 2)
  await M.Order.collection.updateOne({ _id: ids.month[2] }, { $set: { status: 'delivered' } })
  v = await view()
  assert.equal(v.months[1].kind, 'above')
})

test('7) year edges: 1 January (progress 0, nothing completed), a finished year, a future year', opts, async () => {
  const jan = await view(`${Y}-01-01`)
  assert.deepEqual([jan.totals.done, jan.totals.marker, jan.totals.forecast, jan.months[0].kind], [0, 0, null, 'prog'])
  const after = await view(`${Y + 1}-01-01`, Y)
  assert.deepEqual([after.totals.done, after.totals.left, after.totals.needed, after.currentMonth], [12, 0, null, null])
  assert.equal(after.message.month, 12)
  const before = await view(`${Y - 1}-12-31`, Y)
  assert.ok(before.months.every((m) => m.kind === 'none'))
})

test('8) the older yearly goal: its amount becomes the first value, the old document is not changed', opts, async () => {
  await G.collection.insertOne({ _id: `year:${Y3}`, period: 'year', key: String(Y3), metric: 'revenue', amount: 60000.5, rev: 0, alerts: { t50: true, t80: true, t100: true, push: false }, flags: {}, updatedBy: BY, createdAt: new Date(), updatedAt: new Date() })
  const before = hash(await G.collection.findOne({ _id: `year:${Y3}` }))
  const v = await view(`${Y3}-03-01`, Y3)
  assert.deepEqual([v.goal.amount, v.goal.from, v.margin], [60001, `year:${Y3}`, 100])
  assert.equal(hash(await G.collection.findOne({ _id: `year:${Y3}` })), before, 'the older goal is untouched')
})

test('9) the API: admin only, strict input (400), the current year by default', opts, async () => {
  assert.equal((await http('GET', '/goal', undefined, false)).status, 401)
  assert.equal((await http('PUT', '/goal', { year: Y, amount: 1 }, false)).status, 401)
  for (const q of ['?year=abcd', '?year=1999', '?year=99999', '?foo=1', `?year=${new Date().getFullYear() + 5}`]) assert.equal((await http('GET', `/goal${q}`)).status, 400, q)
  for (const b of [{ year: Y, amount: 0 }, { year: Y, amount: 1.5 }, { year: Y, amount: 10000001 }, { year: Y, amount: 5, margin: 1001 }, { year: '20x1', amount: 5 }, { year: Y, amount: 5, x: 1 }, []]) {
    const r = await http('PUT', '/goal', b)
    assert.equal(r.status, 400, JSON.stringify(b))
    assert.ok(r.data.message, 'a clear message')
  }
  const r = await http('GET', `/goal?year=${Y}`)
  assert.equal(r.status, 200)
  assert.equal(r.data.goal.amount, 120000)
  assert.equal(r.data.months.length, 12)
  // the current year by default (only when this database has no older goal for it: reading it would copy that goal)
  const now = Number(new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 4))
  if (!(await G.exists({ _id: { $in: [`year:${now}`, `yearly:${now}`] } }))) {
    const cur = await http('GET', '/goal')
    assert.equal(cur.status, 200)
    assert.equal(cur.data.year, cur.data.currentYear)
    assert.equal(cur.data.year, now)
  }
  assert.equal(r.data.beforeGoal, 12, 'a goal for an earlier year: its months are shown as they are')
})
