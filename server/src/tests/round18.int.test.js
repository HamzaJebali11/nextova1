// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 18: the Product scorecard
//   - one TEST_ product per verdict: Stop (spend 2.5x the price, 0 delivered), Stop (12 of 30 returned), Stop (ads per
//     order above the margin), Scale, Restock (3 left, 1 sold a day), Keep testing (2 delivered), Add purchase cost
//   - every column by hand, the same numbers as the Product costs page (Batch tracker), sorting with n/a last, chips
//     (counts), filters, search, archived, ranges (All time, a range without the activity), Excel, the badge, the
//     widget summary, a changed threshold, an order returned after delivery, strict parameters, 300 products (speed)
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> node --test src/tests/round18.int.test.js
// Refuses any other database. Every record is named TEST_R18 and removed at the end (listed first); other data stays
// byte-identical (checked by hash).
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
const T = 'TEST_R18'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, M, F, clearCache
const ids = { orders: [], products: [], perf: [] }
const P = {} // name -> product id
let ipN = 1
const ip = () => `10.118.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')

async function http(method, path, body) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const type = res.headers.get('content-type') || ''
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer())
  return { status: res.status, data, type }
}
const get = async (p) => {
  const r = await http('GET', p)
  assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data).slice(0, 300)}`)
  return r.data
}

async function product(key, { price, unitCost = 0, units = 0, stock = 0, isTest = false, lifecycle } = {}) {
  const p = await M.Product.create({
    name: { en: `${T} ${key}`, ar: `اختبار ${key}` }, slug: `test-r18-${key}`, price, costPrice: unitCost, unitsPurchased: units,
    batchPurchasedOn: ids.D0, stock, isActive: !lifecycle, ...(isTest ? { isTest: true } : {}), ...(lifecycle ? { lifecycle } : {}),
    images: [{ url: 'https://example.com/r18.jpg' }],
  })
  ids.products.push(p._id)
  P[key] = String(p._id)
  return P[key]
}
// an order on a Qatar day (noon): delivered, or failed / returned (status 'returned', failure.at that day)
async function order(pid, { qty = 1, price, day, status = 'delivered' }) {
  const when = new Date(`${day}T12:00:00+03:00`)
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455180000', zone: '55', street: '12', building: '7' },
    items: [{ product: pid, name: `${T} item`, price, qty }], subtotal: qty * price, deliveryFee: 0, total: qty * price, status, source: 'website',
    ...(status === 'returned' ? { failure: { reason: 'refused', at: when } } : {}),
  })
  await M.Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: when, updatedAt: when, ...(status === 'delivered' ? { deliveredAt: when } : {}) } })
  ids.orders.push(o._id)
  return o._id
}
const ads = async (pid, amount) => {
  const r = await http('POST', `/adspend/product/${pid}/ads`, { from: ids.adDay, to: ids.adDay, amount, platform: 'meta', note: `${T} ads` })
  assert.equal(r.status, 201, JSON.stringify(r.data))
}
const day = (n) => F.addDays(ids.today, -n)
const rowOf = (list, key) => list.find((x) => x.id === P[key])
const ours = (q = '') => get(`/scorecard?q=${T}&limit=500${q}`)

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  F = await import('../utils/dateRange.js')
  clearCache = (await import('../modules/analytics/charts.js')).clearChartsCache
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
    Audit: (await import('../modules/system/audit.model.js')).default,
    Visit: (await import('../modules/stats/stats.model.js')).default,
  }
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
  ids.oldAds = hash(await M.AdSpend.collection.find({ note: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.oldVisits = hash(await M.Visit.collection.find({ visitorId: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.settingsExisted = !!(await M.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await M.Settings.collection.findOne({ key: 'main' })
  // the default rules for the test (the saved ones come back at the end)
  await M.Settings.updateOne({ key: 'main' }, { $unset: { scorecardRules: 1 } }, { upsert: true })
  ids.today = F.qToday()
  ids.D0 = day(20) // the purchase day of every batch
  ids.adDay = day(19)

  // (1) Stop: ad spend 2.5x the price, 0 delivered
  await product('stop-spend', { price: 40, unitCost: 10, units: 50, stock: 50 })
  // (2) Stop: 30 closed orders, 12 returned (40%)
  await product('stop-returns', { price: 30, unitCost: 5, units: 100, stock: 82 })
  for (let i = 0; i < 18; i++) await order(P['stop-returns'], { price: 30, day: day(i % 14) })
  for (let i = 0; i < 12; i++) await order(P['stop-returns'], { price: 30, day: day(i % 14), status: 'returned' })
  // (3) Stop: ads QAR 20 per order, a piece earns 40 - 25 = 15
  await product('stop-margin', { price: 40, unitCost: 25, units: 20, stock: 14 })
  for (let i = 0; i < 6; i++) await order(P['stop-margin'], { price: 40, day: day(i) })
  // (4) Scale: 19 delivered + 1 returned (5%), revenue 1,140 / full cost 950 (900 + 50) = 120%, ads QAR 2.63 per order
  await product('scale', { price: 60, unitCost: 9, units: 100, stock: 81 })
  for (let i = 0; i < 19; i++) await order(P.scale, { price: 60, day: day(i % 14) })
  await order(P.scale, { price: 60, day: day(3), status: 'returned' })
  // (5) Restock: a winner with 3 pieces left, 1 delivered a day over the last 14 days
  await product('restock', { price: 50, unitCost: 10, units: 20, stock: 3 })
  for (let i = 0; i < 14; i++) await order(P.restock, { price: 50, day: day(i) })
  // (6) Keep testing: 2 delivered orders (a Test product)
  await product('keep', { price: 30, unitCost: 10, units: 50, stock: 48, isTest: true })
  for (let i = 0; i < 2; i++) await order(P.keep, { price: 30, day: day(i + 1) })
  // (7) no purchase record
  await product('no-purchase', { price: 55, unitCost: 0, units: 0, stock: 0 })
  // (8) an archived product (hidden unless "Include archived")
  await product('archived', { price: 20, unitCost: 5, units: 10, stock: 10, lifecycle: 'archived' })

  // ads through the API (as the admin does it): this also empties the numbers cache
  await ads(P['stop-spend'], 100)
  await ads(P['stop-margin'], 120)
  await ads(P.scale, 50)
  await ads(P.keep, 20)
  await ads(P['no-purchase'], 60)
  // 50 unique visitors on the Scale product page (one of them on two days: still one visitor)
  const visits = []
  for (let i = 0; i < 50; i++) visits.push({ day: day(i % 10), visitorId: `${T}_v${i}`, pageViews: 1, products: ['test-r18-scale'], createdAt: new Date() })
  visits.push({ day: day(12), visitorId: `${T}_v0`, pageViews: 1, products: ['test-r18-scale'], createdAt: new Date() })
  await M.Visit.insertMany(visits)
  clearCache() // the orders and visits above were written straight into the database (not through the API)
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const pids = [...ids.products, ...ids.perf]
  const orders = await M.Order.find({ _id: { $in: ids.orders } }).select('orderNumber').lean()
  const perfOrders = await M.Order.countDocuments({ 'customer.name': `${T} Perf` })
  const adN = await M.AdSpend.countDocuments({ product: { $in: pids } })
  const visitN = await M.Visit.countDocuments({ visitorId: /^TEST_R18_/ })
  const auditN = await M.Audit.countDocuments({ $or: [{ product: { $in: pids } }, { by: `${T} Admin` }] })
  console.log(`[cleanup] ${T} records: ${orders.length} orders (${orders[0]?.orderNumber}..${orders.at(-1)?.orderNumber}), ${perfOrders} speed-test orders, ${ids.products.length} products (test-r18-*), ${ids.perf.length} speed-test products (test-r18-perf-*), ${adN} ad spend entries, ${visitN} visits, ${auditN} audit entries, 1 admin`)
  await M.Order.deleteMany({ $or: [{ _id: { $in: ids.orders } }, { 'customer.name': `${T} Perf` }] })
  await M.AdSpend.deleteMany({ product: { $in: pids } })
  await M.Visit.deleteMany({ visitorId: /^TEST_R18_/ })
  await M.Audit.deleteMany({ $or: [{ product: { $in: pids } }, { by: `${T} Admin` }] })
  await M.Product.deleteMany({ _id: { $in: pids } })
  await M.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await M.Settings.collection.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await M.Settings.deleteOne({ key: 'main' })
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'products back as before')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'orders back as before')
  assert.equal(hash(await M.AdSpend.collection.find({ note: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldAds, 'ad spend back as before')
  assert.equal(hash(await M.Visit.collection.find({ visitorId: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldVisits, 'visits back as before')
  await mongoose.disconnect()
})

test('each TEST_ product gets its verdict and the reason with the real numbers', opts, async () => {
  const d = await ours()
  const want = {
    'stop-spend': ['stop', 'Spent QAR 100 (2.5x the price) with 0 delivered orders'],
    'stop-returns': ['stop', 'Return rate is 40% (12 of 30 orders)'],
    'stop-margin': ['stop', 'Ads cost QAR 20 per order, more than the QAR 15 you earn per piece'],
    scale: ['scale', 'Recovered 120%, returns 5%, ads QAR 2.6 per order'],
    restock: ['restock', 'Winner with about 3 days of stock left'],
    keep: ['keep', 'Not enough data yet (2 delivered orders)'],
    'no-purchase': ['add_cost', 'No purchase recorded, so cost and profit cannot be judged'],
  }
  for (const [k, [verdict, reason]] of Object.entries(want)) {
    const r = rowOf(d.rows, k)
    assert.ok(r, `${k} listed`)
    assert.equal(r.verdict, verdict, `${k}: ${r.reason.en}`)
    assert.equal(r.reason.en, reason, k)
    assert.ok(r.reason.ar.length > 5, `${k}: Arabic reason`)
  }
  assert.equal(rowOf(d.rows, 'archived'), undefined, 'archived hidden by default')
  assert.deepEqual(d.counts, { stop: 3, restock: 1, scale: 1, keep: 1, add_cost: 1 })
  assert.equal(d.total, 7)
})

test('every column by hand (Scale product) and the same numbers as the Product costs page', opts, async () => {
  const r = rowOf((await ours()).rows, 'scale')
  // whole batch: base 9 x 100 = 900, ads 50, full cost 950, delivered revenue 19 x 60 = 1,140, profit 190
  assert.equal(r.batchProfit, 190)
  assert.equal(r.profitPerPiece, 1.9) // 190 / 100 units purchased
  assert.equal(r.recoveredPct, 120) // 1,140 / 950
  assert.equal(r.returnRate, 5) // 1 / (19 + 1)
  assert.equal(r.returnedOrders, 1)
  assert.equal(r.closedOrders, 20)
  assert.equal(r.conversion, 38) // 19 delivered orders / 50 unique visitors
  assert.equal(r.visitors, 50)
  assert.equal(r.adPerOrder, 2.63) // 50 / 19
  assert.equal(r.adSpend, 50)
  assert.equal(r.stock, 81)
  assert.equal(r.daysLeft, 59.7) // 81 / (19 pieces / 14 days)
  assert.equal(r.pieces, 19)
  assert.equal(r.revenue, 1140)
  assert.equal(r.unitsPurchased, 100)
  assert.equal(r.type, 'normal')
  for (const k of ['scale', 'stop-margin', 'restock', 'keep', 'stop-spend']) {
    const row = rowOf((await ours()).rows, k)
    const page = await get(`/adspend/product/${P[k]}`)
    assert.equal(row.profitPerPiece, page.batch.tracker.profitPerPiece, `${k}: profit per piece = Product costs`)
    assert.equal(row.recoveredPct, page.batch.tracker.recoveredPct, `${k}: recovered = Product costs`)
    assert.equal(row.batchProfit, page.batch.fullProfit, `${k}: batch profit = Product costs`)
  }
  // the range numbers = the Reports rows of the same dates
  const rep = await get(`/reports/profit?from=${day(29)}&to=${ids.today}`)
  const rr = rep.products.find((x) => x.id === P.scale)
  assert.equal(r.deliveredOrders, rr.deliveredOrders)
  assert.equal(r.adSpend, rr.adSpend)
  assert.equal(r.revenue, rr.revenue)
  // n/a: no purchase
  const np = rowOf((await ours()).rows, 'no-purchase')
  assert.equal(np.profitPerPiece, null)
  assert.equal(np.recoveredPct, null)
  assert.equal(np.returnRate, null)
  assert.equal(np.conversion, null)
  assert.equal(np.adPerOrder, null)
  assert.equal(np.daysLeft, null)
})

test('sorting (n/a last both ways), chips, filters, search, archived, paging', opts, async () => {
  const names = (d) => d.rows.map((x) => x.id)
  const def = await ours()
  // default: Stop, Restock, Scale, Keep testing, Add purchase cost; inside Stop: profit per piece highest first
  assert.deepEqual(def.rows.map((x) => x.verdict), ['stop', 'stop', 'stop', 'restock', 'scale', 'keep', 'add_cost'])
  const stops = def.rows.slice(0, 3).map((x) => x.profitPerPiece)
  assert.deepEqual(stops, [...stops].sort((a, b) => b - a))
  for (const dir of ['asc', 'desc']) {
    const d = await ours(`&sort=recovered&dir=${dir}`)
    assert.equal(d.rows.at(-1).id, P['no-purchase'], `n/a last (${dir})`)
    const vals = d.rows.slice(0, -1).map((x) => x.recoveredPct)
    assert.deepEqual(vals, [...vals].sort((a, b) => (dir === 'asc' ? a - b : b - a)))
  }
  const conv = await ours('&sort=conversion&dir=asc')
  assert.equal(conv.rows[0].id, P.scale) // the only one with visitors; every n/a after it
  assert.deepEqual(names(await ours('&verdict=stop')).sort(), [P['stop-spend'], P['stop-returns'], P['stop-margin']].sort())
  assert.deepEqual((await ours('&verdict=stop')).counts.stop, 3) // the chips keep every count
  assert.equal((await ours('&verdict=scale,restock')).rows.length, 2)
  assert.deepEqual(names(await ours('&type=test')), [P.keep])
  assert.equal((await get(`/scorecard?q=${encodeURIComponent('اختبار scale')}`)).rows[0].id, P.scale) // Arabic name
  assert.deepEqual(names(await get(`/scorecard?q=${T}%20restock`)), [P.restock])
  const arch = await ours('&archived=1')
  assert.ok(rowOf(arch.rows, 'archived'))
  assert.equal(arch.total, 8)
  const p1 = await get(`/scorecard?q=${T}&limit=3&page=1`)
  const p3 = await get(`/scorecard?q=${T}&limit=3&page=3`)
  assert.equal(p1.pages, 3)
  assert.equal(p1.rows.length, 3)
  assert.equal(p3.rows.length, 1)
})

test('ranges: All time, a range without the activity (Qatar days)', opts, async () => {
  const all = await get(`/scorecard?q=${T}&from=${day(40)}&to=${ids.today}&all=1`)
  assert.equal(rowOf(all.rows, 'scale').verdict, 'scale')
  // 29 -> 25 days ago: no order, no ad: return rate, ad cost and conversion are n/a; the batch numbers stay
  const old = await get(`/scorecard?q=${T}&from=${day(29)}&to=${day(25)}`)
  const s = rowOf(old.rows, 'scale')
  assert.equal(s.returnRate, null)
  assert.equal(s.adPerOrder, null)
  assert.equal(s.conversion, null)
  assert.equal(s.recoveredPct, 120)
  assert.equal(s.verdict, 'keep')
  assert.equal(s.reason.en, 'Not enough data yet (0 delivered orders)')
  assert.equal(rowOf(old.rows, 'stop-spend').verdict, 'keep') // its ads are dated after this range
})

test('badge (Product costs) and widget summary give the same verdicts as the table', opts, async () => {
  const table = await ours()
  for (const k of ['scale', 'stop-returns', 'no-purchase']) {
    const b = await get(`/scorecard/product/${P[k]}?from=${day(29)}&to=${ids.today}`)
    assert.deepEqual(b.row, rowOf(table.rows, k))
  }
  const sum = await get('/scorecard/summary')
  const every = await get('/scorecard?limit=500')
  assert.deepEqual(sum.counts, every.counts)
  assert.equal((await http('GET', `/scorecard/product/${new mongoose.Types.ObjectId()}`)).status, 404)
  assert.equal((await http('GET', '/scorecard/product/abc')).status, 400)
})

test('Excel export: the current view', opts, async () => {
  const r = await http('GET', `/scorecard/export.xlsx?q=${T}&verdict=stop`)
  assert.equal(r.status, 200)
  assert.match(r.type, /spreadsheetml/)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(r.data)
  const ws = wb.getWorksheet('Scorecard')
  const verdicts = []
  ws.eachRow((row, n) => { if (n > 2 && row.getCell(3).value) verdicts.push(row.getCell(3).value) })
  assert.deepEqual(verdicts, ['Stop', 'Stop', 'Stop'])
  assert.match(String(ws.getRow(1).getCell(1).value), /^Product scorecard \| /)
})

test('Settings: a changed threshold changes the verdicts; strict validation; reset', opts, async () => {
  const got = await get('/settings/scorecard-rules')
  assert.deepEqual(got.rules, got.defaults)
  for (const bad of [{ ...got.defaults, minOrders: 0 }, { ...got.defaults, returnRateStop: 101 }, { ...got.defaults, minOrders: 2.5 }, { ...got.defaults, returnRateOk: 50 }, { ...got.defaults, extra: 1 }, { minOrders: 5 }]) {
    assert.equal((await http('PUT', '/settings/scorecard-rules', bad)).status, 400, JSON.stringify(bad))
  }
  const saved = await http('PUT', '/settings/scorecard-rules', { ...got.defaults, minOrders: 20 })
  assert.equal(saved.status, 200)
  assert.equal(saved.data.rules.minOrders, 20)
  // no manual cache clearing: the settings change empties the numbers cache
  const after = await ours()
  assert.equal(rowOf(after.rows, 'scale').verdict, 'keep') // 19 delivered orders < 20
  assert.equal(rowOf(after.rows, 'stop-returns').verdict, 'stop') // 30 closed orders >= 20
  assert.equal(rowOf(after.rows, 'stop-margin').verdict, 'keep') // 6 < 20: ads judged later
  // the main Settings save never overwrites the rules
  assert.equal((await http('PUT', '/settings', { scorecardRules: { minOrders: 1 } })).status, 200)
  assert.equal((await get('/settings/scorecard-rules')).rules.minOrders, 20)
  await http('PUT', '/settings/scorecard-rules', got.defaults)
  assert.equal(rowOf((await ours()).rows, 'scale').verdict, 'scale')
})

test('an order returned after delivery: the numbers recalculate', opts, async () => {
  const before = rowOf((await ours()).rows, 'restock')
  const oid = (await M.Order.findOne({ 'items.product': P.restock, status: 'delivered' }).sort({ createdAt: -1 }).select('_id').lean())._id
  await M.Order.collection.updateOne({ _id: oid }, { $set: { status: 'returned', failure: { reason: 'refused', at: new Date() } } })
  clearCache() // written straight into the database (the API status change clears it by itself)
  const after = rowOf((await ours()).rows, 'restock')
  assert.equal(after.deliveredOrders, before.deliveredOrders - 1)
  assert.equal(after.returnedOrders, 1)
  assert.ok(after.recoveredPct < before.recoveredPct)
  await M.Order.collection.updateOne({ _id: oid }, { $set: { status: 'delivered' }, $unset: { failure: 1 } })
  clearCache()
})

test('strict parameters: clear 400s', opts, async () => {
  for (const q of ['foo=1', 'sort=price', 'dir=up', 'verdict=maybe', 'type=vip', 'page=0', 'limit=501', 'archived=yes', 'from=2026-01-01',
    'from=2026-02-30&to=2026-03-01', 'sort=ppp&sort=stock', `q=${'x'.repeat(101)}`]) {
    const r = await http('GET', `/scorecard?${q}`)
    assert.equal(r.status, 400, q)
    assert.ok(r.data.message, q)
  }
  assert.equal((await http('GET', '/scorecard/summary?x=1')).status, 400)
})

test('speed: 300 more TEST_ products with an order each', opts, async () => {
  const docs = []
  for (let i = 0; i < 300; i++) {
    docs.push({ _id: new mongoose.Types.ObjectId(), name: { en: `${T} perf ${i}`, ar: 'اختبار' }, slug: `test-r18-perf-${i}`, price: 20 + (i % 30), costPrice: i % 7 ? 5 : 0, unitsPurchased: i % 5 ? 40 : 0, stock: i % 11, isActive: true, createdAt: new Date(), updatedAt: new Date() })
  }
  await M.Product.collection.insertMany(docs)
  ids.perf = docs.map((x) => x._id)
  const when = new Date(`${day(2)}T12:00:00+03:00`)
  await M.Order.collection.insertMany(docs.map((p, i) => ({
    orderNumber: `TEST-R18-P${i}`, customer: { name: `${T} Perf`, phone: '+97455180001', zone: '1', street: '1', building: '1' },
    items: [{ product: p._id, name: 'x', price: p.price, qty: 1 }], subtotal: p.price, total: p.price, deliveryFee: 0,
    status: i % 9 ? 'delivered' : 'returned', source: 'website', createdAt: when, updatedAt: when, deliveredAt: when, ...(i % 9 ? {} : { failure: { reason: 'refused', at: when } }),
  })))
  clearCache()
  let t0 = performance.now()
  const cold = await get('/scorecard?limit=50')
  const coldMs = performance.now() - t0
  t0 = performance.now()
  await get('/scorecard?limit=50&sort=recovered&dir=desc&page=2')
  const warmMs = performance.now() - t0
  t0 = performance.now()
  await get('/scorecard/export.xlsx?limit=50')
  const xlsxMs = performance.now() - t0
  console.log(`[speed] ${cold.total} products: first (uncached) ${Math.round(coldMs)} ms, sorted page 2 (cached) ${Math.round(warmMs)} ms, Excel ${Math.round(xlsxMs)} ms`)
  assert.ok(cold.total >= 307)
  assert.equal(cold.rows.length, 50)
  assert.ok(coldMs < 8000, `first answer in ${coldMs} ms`)
  assert.ok(warmMs < 1000, `cached answer in ${warmMs} ms`)
})
