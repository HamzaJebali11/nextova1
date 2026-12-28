// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 13:
//   Part A: conversion rate (delivered) = delivered orders ÷ unique visitors, the "not delivered yet" hint
//   Part B: Best periods (Qatar months / quarters / weeks / days by delivered date), its Excel file
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database. Every record is named TEST_R13 and removed at the end (listed first); the settings
// are put back exactly as they were; orders, products, ad spend and visits that are not TEST_ stay byte-identical.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'
import ExcelJS from 'exceljs'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R13'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, M, clearCache, qToday
const ids = {}
let ipN = 1
const ip = () => `10.113.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`

async function http(method, path, body, { auth = true, raw = false } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) }
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')
const at = (day, hm) => new Date(`${day}T${hm}:00+03:00`) // a Qatar time

// an order written straight to the database (as an older order would be): created `when`, optional delivered date
async function order(source, when, { status = 'delivered', deliveredAt, qty = 1, price = 10, cost = 4, failureAt } = {}) {
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455130000', zone: '55', street: '12', building: '7' },
    items: [{ product: ids.product, name: `${T} Lock`, price, qty, cost }], subtotal: price * qty, deliveryFee: 0, total: price * qty, status, source,
  })
  const $set = { createdAt: when, updatedAt: deliveredAt || failureAt || when }
  if (status === 'delivered') $set.deliveredAt = deliveredAt || when
  if (failureAt) $set.failure = { reason: 'refused', at: failureAt, by: T }
  await M.Order.collection.updateOne({ _id: o._id }, { $set })
  clearCache()
  return o._id
}
const visits = async (day, n) => {
  await M.Visit.collection.insertMany(Array.from({ length: n }, (_, i) => ({ day, visitorId: `${T}-${day}-v${i}`, pageViews: 1, products: [], source: 'direct', device: 'mobile', createdAt: new Date() })))
  clearCache()
}
const best = (q) => http('GET', `/reports/best-periods?${q}`)

// the sample years: far in the past, checked empty before the test starts
const CY = '2020' // conversion
const Y = 2021 // best periods

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  ;({ clearChartsCache: clearCache } = await import('../modules/analytics/charts.js'))
  ;({ qToday } = await import('../utils/dateRange.js'))
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
    Visit: (await import('../modules/stats/stats.model.js')).default,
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
  ids.oldAdSpend = hash(await M.AdSpend.collection.find({}).sort({ _id: 1 }).toArray())
  ids.oldVisits = hash(await M.Visit.collection.find({ visitorId: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.settingsExisted = !!(await M.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await M.Settings.collection.findOne({ key: 'main' })
  // known costs: no delivery costs (Settings), so profit = revenue - base cost - ad spend here
  await M.Settings.updateOne({ key: 'main' }, { $set: { deliveryCostPerOrder: 0, failedDeliveryCost: 0 } }, { upsert: true })
  clearCache()
  const p = await M.Product.create({ name: { en: `${T} Lock`, ar: 'قفل' }, slug: 'test-r13-lock', price: 10, costPrice: 4, stock: 50, isActive: true, images: [{ url: 'https://example.com/r13.jpg' }] })
  ids.product = p._id
  // the sample years must be empty (else the exact numbers below would mix with other data)
  for (const y of [CY, String(Y)]) {
    const r = await best(`view=year&year=${y}`)
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.equal(r.data.empty, true, `${y} has delivered orders already: the test needs it empty`)
    assert.equal(r.data.totals.adSpend, 0, `${y} has ad spend already`)
  }
  const c = await http('GET', `/insights/conversion?from=${CY}-02-01&to=${CY}-02-29`)
  assert.equal(c.data.visitors + c.data.all + c.data.notDeliveredAll, 0, `${CY}-02 has visits or orders already`)
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const orders = await M.Order.find({ 'customer.name': new RegExp(`^${T}`) }).select('orderNumber').lean()
  const spend = await M.AdSpend.countDocuments({ product: ids.product })
  const visitsN = await M.Visit.countDocuments({ visitorId: new RegExp(`^${T}`) })
  console.log(`[cleanup] ${T} records: ${orders.length} orders (${orders.map((o) => o.orderNumber).join(', ')}), 1 product (test-r13-lock), ${spend} ad spend entries, ${visitsN} visits, 1 admin; settings restored`)
  await M.Order.deleteMany({ _id: { $in: orders.map((x) => x._id) } })
  await M.AdSpend.deleteMany({ product: ids.product })
  await M.Visit.deleteMany({ visitorId: new RegExp(`^${T}`) })
  await M.Product.deleteOne({ _id: ids.product })
  await M.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await M.Settings.collection.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await M.Settings.deleteOne({ key: 'main' })
  assert.equal(await M.Order.countDocuments({ 'customer.name': new RegExp(`^${T}`) }), 0)
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'old products unchanged')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'old orders unchanged')
  assert.equal(hash(await M.AdSpend.collection.find({}).sort({ _id: 1 }).toArray()), ids.oldAdSpend, 'ad spend back as before')
  assert.equal(hash(await M.Visit.collection.find({ visitorId: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldVisits, 'old visits unchanged')
  await mongoose.disconnect()
})

// ======================= PART A: conversion rate (delivered) =======================
const D = `${CY}-02-10`
test('conversion: 10 visitors, 3 delivered, 1 returned, 1 failed, 1 cancelled, 2 pending -> 30%, hint 2', opts, async () => {
  await visits(D, 10)
  // delivered on another day (Feb 12): the rate still uses the ORDER day, like the visitors
  ids.cw1 = await order('website', at(D, '10:00'), { deliveredAt: at(`${CY}-02-12`, '12:00') })
  ids.cw2 = await order('website', at(D, '11:00'), { deliveredAt: at(`${CY}-02-12`, '13:00') })
  ids.cm1 = await order('whatsapp', at(D, '23:59'), { deliveredAt: at(`${CY}-02-12`, '14:00') }) // 23:59 Qatar: still D
  await order('website', at(D, '12:00'), { status: 'returned', failureAt: at(`${CY}-02-11`, '10:00') }) // returned
  await order('whatsapp', at(D, '12:30'), { status: 'returned', failureAt: at(`${CY}-02-11`, '11:00') }) // failed delivery
  await order('website', at(D, '13:00'), { status: 'cancelled' })
  await order('website', at(D, '14:00'), { status: 'new' })
  await order('whatsapp', at(D, '15:00'), { status: 'confirmed' })
  await order('website', at(`${CY}-02-11`, '00:01'), { status: 'delivered' }) // the next Qatar day: not in D
  const r = await http('GET', `/insights/conversion?from=${D}&to=${D}`)
  assert.equal(r.status, 200)
  assert.equal(r.data.visitors, 10)
  assert.equal(r.data.orders, 3)
  assert.equal(r.data.rate, 30)
  assert.equal(r.data.notDelivered, 2) // "+ 2 orders not delivered yet (not counted)"
  assert.equal(r.data.name, 'Conversion rate (delivered)')
  assert.equal(r.data.tip, 'Delivered orders divided by unique visitors.')
  console.log(`[A] ${D}: rate ${r.data.rate}% (${r.data.orders} delivered ÷ ${r.data.visitors} visitors), + ${r.data.notDelivered} not delivered yet`)
})

test('conversion: switch OFF (website only) excludes manual orders, in the rate and in the hint', opts, async () => {
  const r = await http('GET', `/insights/conversion?from=${D}&to=${D}&sources=website`)
  assert.equal(r.data.orders, 2)
  assert.equal(r.data.rate, 20)
  assert.equal(r.data.notDelivered, 1)
  assert.equal(r.data.websiteRate, 20)
})

test('conversion: compare with the previous period still works; every screen shows the same rate', opts, async () => {
  const r = await http('GET', `/insights/conversion?from=${CY}-02-11&to=${CY}-02-11&compare=previous`)
  assert.equal(r.status, 200)
  assert.equal(r.data.range.prev.from, D)
  assert.equal(r.data.previous.rate, 30)
  assert.equal(r.data.rate, null) // no visitors on Feb 11: n/a, never NaN
  assert.equal(r.data.all, 1)
  const q = `from=${D}&to=${D}`
  const [charts, funnel, vis, health, rep] = await Promise.all([
    http('GET', `/analytics/charts?${q}`), http('GET', `/insights/funnel?${q}`), http('GET', `/stats/visitors?${q}`),
    http('GET', `/business-health?${q}`), http('GET', `/reports/profit?${q}`),
  ])
  assert.equal(charts.data.conversion.rate, 30)
  assert.equal(charts.data.daily.find((x) => x.day === D).orders, 3)
  assert.equal(funnel.data.conversion.rate, 30)
  assert.equal(funnel.data.conversion.notDelivered, 2)
  assert.equal(funnel.data.branch[0].n, 1) // WhatsApp delivered
  assert.equal(funnel.data.branch[0].placed, 3) // WhatsApp placed (delivered + returned + confirmed)
  assert.equal(funnel.data.steps.find((s) => s.step === 'Orders placed').n, 4) // website placed, not cancelled
  assert.equal(vis.data.totals.conversion, 30)
  assert.equal(health.data.conversion.rate, 30)
  assert.equal(health.data.funnel.websiteOrders, 4)
  assert.equal(health.data.funnel.websiteDelivered, 2)
  assert.equal(rep.data.conversion.current.allRate, 30)
  // Excel (Reports): the delivered rate and the hint row
  const x = await http('GET', `/reports/profit.xlsx?${q}`, undefined, { raw: true })
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(x.buf)
  const cells = []
  wb.getWorksheet('Summary').eachRow((row) => cells.push(row.values.slice(1).map(String)))
  assert.equal(cells.find((c) => c[0] === 'Conversion rate (delivered), all sources')[1], '30%')
  assert.equal(cells.find((c) => c[0] === 'Orders not delivered yet (not counted), all sources')[1], '2')
})

// ======================= PART B: best periods =======================
test('best periods: setup (orders at month / week / quarter edges, losses, ties, an empty month)', opts, async () => {
  const y = Y
  const dl = (day, hm, extra) => order('website', at(day, '09:00'), { deliveredAt: at(day, hm), ...extra })
  await dl(`${y}-01-31`, '23:30') // January (20:30 UTC: the server timezone would also say Jan 31)
  await dl(`${y}-02-01`, '00:30') // February (21:30 UTC on Jan 31: UTC grouping would put it in January)
  await dl(`${y}-03-31`, '23:30') // Q1
  await dl(`${y}-04-01`, '00:30') // Q2
  await dl(`${y}-05-15`, '23:30') // Saturday: week May 9-15
  await dl(`${y}-05-16`, '00:30', { qty: 2 }) // Sunday 00:30: week May 16-22 (2 pieces)
  for (let i = 0; i < 3; i++) await dl(`${y}-08-1${i}`, '12:00') // August: 3 orders
  for (let i = 0; i < 3; i++) await dl(`${y}-10-0${i + 4}`, '12:00') // October: 3 orders (a tie in orders)
  // not counted: returned / failed, cancelled, pending (dated in March)
  await order('website', at(`${y}-03-10`, '10:00'), { status: 'returned', failureAt: at(`${y}-03-12`, '10:00') })
  await order('website', at(`${y}-03-10`, '11:00'), { status: 'cancelled' })
  await order('whatsapp', at(`${y}-03-10`, '12:00'), { status: 'out_for_delivery' })
  // a manual order delivered in June counts once (not twice)
  await order('whatsapp', at(`${y}-06-02`, '10:00'), { deliveredAt: at(`${y}-06-03`, '10:00') })
  // ad spend: September only ads (a loss), October 5 (October profit 30 - 5 = 25)
  // Round 17: base cost = the whole batch on its PURCHASE day. The test product's batch was bought today (no purchase
  // date: the day it was added), so none of these months carries a base cost (before: QAR 4 per delivered piece).
  await M.AdSpend.create({ startDate: at(`${y}-09-01`, '00:00'), days: 30, amount: 100, product: ids.product, note: T })
  await M.AdSpend.create({ startDate: at(`${y}-10-01`, '00:00'), days: 1, amount: 5, product: ids.product, note: T })
  clearCache()
})

test('best periods: months, quarters, statuses, Qatar midnight', opts, async () => {
  const r = await best(`view=year&year=${Y}`)
  assert.equal(r.status, 200, JSON.stringify(r.data))
  const m = Object.fromEntries(r.data.periods.months.map((p) => [p.month, p]))
  assert.equal(r.data.periods.months.length, 12) // empty months are there too
  assert.deepEqual([m[1].orders, m[2].orders, m[3].orders, m[4].orders, m[5].orders, m[6].orders], [1, 1, 1, 1, 2, 1])
  assert.equal(m[3].orders, 1) // returned, cancelled and pending orders of March are not counted
  assert.equal(m[5].pieces, 3)
  assert.equal(m[11].orders, 0) // November: an empty bar
  assert.equal(m[11].profit, 0)
  assert.equal(m[9].profit, -100) // September: ads only, a loss
  assert.equal(m[10].profit, 25) // 3 x 10 - 5 ads (before Round 17: 13)
  assert.equal(m[8].profit, 30) // 3 x 10 (before: 18)
  const q = r.data.periods.quarters
  assert.deepEqual(q.map((x) => x.orders), [3, 4, 3, 3]) // Q1: Jan, Feb, Mar 31 · Q2: Apr 1, May x2, Jun
  // every period is in the past: none in progress
  assert.ok(r.data.periods.months.every((p) => p.status === 'past'))
})

test('best periods: highlight cards (best, weakest, average, ties, vs previous)', opts, async () => {
  const r = await best(`view=year&year=${Y}`)
  const H = r.data.highlights
  // May (2 orders, 3 pieces: 30) and August (3 x 10 = 30) tie: the first in time wins (no base cost in these months)
  assert.equal(H.profit.hide.bestMonth.period.key, `${Y}-05`)
  assert.equal(H.profit.hide.bestMonth.value, 30)
  assert.deepEqual(H.profit.hide.bestMonth.tieWith, [`August ${Y}`])
  assert.equal(H.profit.hide.bestMonth.previous.value, 10) // April
  assert.equal(H.profit.hide.bestMonth.change, 200) // +200% vs April
  assert.equal(H.revenue.hide.bestMonth.period.key, `${Y}-05`) // QAR 30 (10 + 20), tie with August and October (3 x 10)
  assert.deepEqual(H.revenue.hide.bestMonth.tieWith, [`August ${Y}`, `October ${Y}`])
  assert.equal(H.profit.hide.weakestMonth.period.key, `${Y}-09`) // -100: the lowest
  assert.equal(H.profit.hide.weakestMonth.value, -100)
  assert.equal(H.profit.hide.weakestMonth.previous.value, 30) // vs August
  assert.equal(H.profit.hide.weakestMonth.change, -433.3) // down: red on screen
  assert.equal(H.orders.hide.bestMonth.period.key, `${Y}-08`) // 3 orders, the first in time
  assert.deepEqual(H.orders.hide.bestMonth.tieWith, [`October ${Y}`])
  assert.equal(H.orders.hide.bestQuarter.period.key, `${Y}-Q2`) // 4 orders
  // the average month: over the months from the first data day of the store (never months before it)
  const avg = H.revenue.hide.averageMonth
  assert.ok(avg.period.months >= 1 && avg.period.months <= 12)
  // vs previous: October (25) vs September (-100)
  const t = await best(`view=month&month=${Y}-10`)
  assert.equal(t.status, 200)
})

test('best periods: month view, weeks cut at the month edge, Saturday / Sunday, days, weekdays', opts, async () => {
  const r = await best(`view=month&month=${Y}-05`)
  assert.equal(r.status, 200)
  const w = r.data.periods.weeks
  assert.deepEqual([w[0].from, w[0].to, w[0].partial, w[0].label], [`${Y}-05-01`, `${Y}-05-01`, true, 'May 1']) // May 1 2021 is a Saturday
  const sat = w.find((x) => x.from === `${Y}-05-09`)
  const sun = w.find((x) => x.from === `${Y}-05-16`)
  assert.deepEqual([sat.to, sat.orders, sun.to, sun.orders], [`${Y}-05-15`, 1, `${Y}-05-22`, 1])
  const last = w[w.length - 1]
  assert.deepEqual([last.from, last.to, last.partial], [`${Y}-05-30`, `${Y}-05-31`, true])
  assert.equal(r.data.periods.days.length, 31)
  const H = r.data.highlights.pieces.hide
  assert.equal(H.bestDay.period.key, `${Y}-05-16`) // 2 pieces
  assert.equal(H.bestWeek.period.key, `${Y}-05-16`)
  assert.equal(H.bestWeekday.weekday, 0) // Sunday
  assert.equal(r.data.periods.weekdays.hide[6].orders, 1) // Saturday
})

test('best periods: same profit as Reports for the same dates (one formula)', opts, async () => {
  const [b, rep] = await Promise.all([best(`view=year&year=${Y}`), http('GET', `/reports/profit?from=${Y}-01-01&to=${Y}-12-31`)])
  assert.equal(rep.status, 200)
  const sum = (k) => Math.round(b.data.periods.months.reduce((s, p) => s + p[k], 0) * 100) / 100
  assert.equal(sum('profit'), rep.data.totals.net)
  assert.equal(sum('revenue'), rep.data.totals.revenue)
  assert.equal(sum('orders'), rep.data.totals.delivered)
  assert.equal(b.data.totals.profit, rep.data.totals.net)
  console.log(`[B] ${Y}: profit ${b.data.totals.profit} = Reports net ${rep.data.totals.net}; revenue ${b.data.totals.revenue}; orders ${b.data.totals.orders}`)
})

test('best periods: the month in progress and "hide periods in progress"', opts, async () => {
  const today = qToday()
  // a huge delivered order today: the current month would be "best" when it is not hidden
  await order('website', new Date(), { deliveredAt: new Date(), price: 999999, qty: 1, cost: 1 })
  clearCache()
  const r = await best(`view=year&year=${today.slice(0, 4)}`)
  const cur = r.data.periods.months.find((p) => p.status === 'current')
  assert.equal(cur.key, today.slice(0, 7))
  assert.equal(r.data.highlights.revenue.show.bestMonth.period.key, today.slice(0, 7))
  assert.notEqual(r.data.highlights.revenue.hide.bestMonth?.period?.key, today.slice(0, 7))
  assert.ok(r.data.periods.months.filter((p) => p.from > today).every((p) => p.status === 'future' && p.orders === 0))
})

test('best periods: Excel export matches the screen (Months, Quarters, Weeks, Days)', opts, async () => {
  const [j, x] = await Promise.all([best(`view=year&year=${Y}`), http('GET', `/reports/best-periods.xlsx?view=year&year=${Y}`, undefined, { raw: true })])
  assert.equal(x.status, 200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(x.buf)
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Months', 'Quarters', 'Weeks', 'Days'])
  const rows = []
  wb.getWorksheet('Months').eachRow((row, n) => { if (n > 2) rows.push(row.values.slice(1)) })
  for (const p of j.data.periods.months) {
    const row = rows.find((r) => r[1] === p.from)
    assert.ok(row, p.from)
    assert.deepEqual([row[4], row[5], row[6], row[7]], [p.revenue, p.profit, p.orders, p.pieces])
  }
  let days = 0
  wb.getWorksheet('Days').eachRow((row, n) => { if (n > 2 && /^\d{4}-/.test(String(row.values[2]))) days++ })
  assert.equal(days, 365)
})

test('best periods: all time, empty year, strict query, admin only', opts, async () => {
  const all = await best('view=all')
  assert.equal(all.status, 200)
  assert.ok(all.data.periods.years.some((p) => p.year === Y))
  assert.ok(all.data.highlights.profit.hide.bestYear)
  assert.equal(all.data.periods.days, undefined) // the page gets the cards, not every day
  const e = await best('view=year&year=2003')
  assert.equal(e.status, 200)
  assert.equal(e.data.empty, true)
  assert.ok(e.data.periods.months.every((p) => p.profit === 0 && Number.isFinite(p.revenue)))
  for (const q of ['view=week', 'year=03', 'view=month&month=2021-13', 'evil=1', 'year=2021&year=2022']) assert.equal((await best(q)).status, 400, q)
  assert.equal((await http('GET', '/reports/best-periods?view=all', undefined, { auth: false })).status, 401)
  assert.equal((await http('GET', '/reports/best-periods.xlsx?view=all', undefined, { auth: false, raw: true })).status, 401)
})
