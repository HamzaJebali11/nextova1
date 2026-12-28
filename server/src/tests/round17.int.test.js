// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 17: base cost = the WHOLE purchased batch
//   - unit cost 10.56 x 100 purchased = 1,056 whatever was delivered (0, 97, 100), "3 pieces still in stock, 31.68"
//   - 10 bought / 9 sold; a range without the purchase date; two batches; an edited purchase; All time
//   - every page shows the same profit: Product costs, Ads & costs, Reports, Insights (batch), Dashboard, Business
//     health, charts, Best periods and the Goal card (dailyFacts), Best seller
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> node --test src/tests/round17.int.test.js
// Refuses any other database. Every record is named TEST_R17 and removed at the end (listed first); other data stays
// byte-identical (checked by hash).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R17'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, M, F
const ids = { orders: [], products: [] }
let ipN = 1
const ip = () => `10.117.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')
const r2 = (n) => Math.round(n * 100) / 100

async function http(method, path, body) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null
  return { status: res.status, data }
}
const get = async (p) => {
  const r = await http('GET', p)
  assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data).slice(0, 200)}`)
  return r.data
}

// a delivered order on a Qatar day (noon), the line cost saved as the old rule used it
async function delivered(p, qty, price, day, cost = 10.56) {
  const when = new Date(`${day}T12:00:00+03:00`)
  const total = r2(qty * price)
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455170000', zone: '55', street: '12', building: '7' },
    items: [{ product: p, name: `${T} item`, price, qty, cost }], subtotal: total, deliveryFee: 0, total, status: 'delivered', source: 'website',
  })
  await M.Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: when, updatedAt: when, deliveredAt: when } })
  ids.orders.push(o._id)
}
async function product(slug, { unitCost = 10.56, units = 100, bought, stock = 0, price = 33 } = {}) {
  const p = await M.Product.create({
    name: { en: `${T} ${slug}`, ar: 'اختبار' }, slug: `test-r17-${slug}`, price, costPrice: unitCost, unitsPurchased: units,
    ...(bought ? { batchPurchasedOn: bought } : {}), stock, isActive: true, images: [{ url: 'https://example.com/r17.jpg' }],
  })
  ids.products.push(p._id)
  return String(p._id)
}
const ads = (pid, day, amount) => http('POST', `/adspend/product/${pid}/ads`, { from: day, to: day, amount, platform: 'meta', note: `${T} ads` })

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  F = { ...(await import('../utils/dateRange.js')), ...(await import('../utils/bestPeriods.js')) }
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
    Trash: (await import('../modules/adspend/adspendTrash.model.js')).default,
    Audit: (await import('../modules/system/audit.model.js')).default,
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
  ids.oldAds = hash(await M.AdSpend.collection.find({}).sort({ _id: 1 }).toArray())
  ids.settingsExisted = !!(await M.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await M.Settings.collection.findOne({ key: 'main' })
  await M.Settings.updateOne({ key: 'main' }, { $set: { deliveryCostPerOrder: 0, failedDeliveryCost: 0 } }, { upsert: true })
  const today = F.qToday()
  ids.today = today
  ids.D0 = F.addDays(today, -20) // the purchase day of the main batches
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const pids = ids.products
  const orders = await M.Order.find({ _id: { $in: ids.orders } }).select('orderNumber').lean()
  const adN = await M.AdSpend.countDocuments({ product: { $in: pids } })
  const auditN = await M.Audit.countDocuments({ $or: [{ product: { $in: pids } }, { by: `${T} Admin` }] })
  const slugs = (await M.Product.find({ _id: { $in: pids } }).select('slug').lean()).map((p) => p.slug)
  console.log(`[cleanup] ${T} records: ${orders.length} orders (${orders.map((o) => o.orderNumber).join(', ')}), ${pids.length} products (${slugs.join(', ')}), ${adN} ad spend entries, ${auditN} audit entries, 1 admin`)
  await M.Order.deleteMany({ _id: { $in: ids.orders } })
  await M.AdSpend.deleteMany({ product: { $in: pids } })
  await M.Trash.deleteMany({ product: { $in: pids } })
  await M.Audit.deleteMany({ $or: [{ product: { $in: pids } }, { by: `${T} Admin` }] })
  await M.Product.deleteMany({ _id: { $in: pids } })
  await M.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await M.Settings.collection.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await M.Settings.deleteOne({ key: 'main' })
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'products back as before')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'orders back as before')
  assert.equal(hash(await M.AdSpend.collection.find({}).sort({ _id: 1 }).toArray()), ids.oldAds, 'ad spend back as before')
  await mongoose.disconnect()
})

const costsOf = (pid, q = '') => get(`/adspend/product/${pid}${q}`)
const reportRow = async (pid, from, to, all = false) => {
  const r = await get(`/reports/profit?from=${from}&to=${to}${all ? '&all=1' : ''}`)
  return { row: r.products.find((x) => x.id === pid), totals: r.totals }
}

test('the screenshot case: 100 x 10.56 purchased, 97 delivered: base cost 1,056 (not 97 x the unit cost)', opts, async () => {
  const { D0, today } = ids
  const P = await product('screenshot', { bought: D0, stock: 3 })
  ids.P = P
  assert.equal((await ads(P, F.addDays(D0, 1), 945.36)).status, 201)
  await delivered(P, 95, 33, F.addDays(D0, 2))
  await delivered(P, 2, 25, F.addDays(D0, 3))
  const c = await costsOf(P, `?from=${D0}&to=${today}`)
  const s = c.summary
  assert.equal(s.unitsPurchased, 100)
  assert.equal(s.unitsDelivered, 97)
  assert.equal(s.baseCost, 1056)
  assert.equal(s.batchInRange, true)
  assert.equal(s.adSpend, 945.36)
  assert.equal(s.fullCost, 2001.36)
  assert.equal(s.revenue, 3185)
  assert.equal(s.profit, 1183.64)
  assert.equal(s.stockLeft, 3)
  assert.equal(s.stockValue, 31.68)
  assert.equal(s.costPerPiece, r2(2001.36 / 97))
  // the old rule (delivered pieces at their saved cost) would have said 97 x 10.56 = 1,024.32
  assert.notEqual(s.baseCost, r2(97 * 10.56))
  // Reports, the same row; All time on the page (no dates) gives the same numbers
  const { row } = await reportRow(P, D0, today)
  assert.equal(row.baseCost, 1056)
  assert.equal(row.profit, 1183.64)
  assert.equal(row.batch.units, 100)
  assert.equal(row.batch.purchasedOn, D0)
  assert.equal((await costsOf(P)).summary.profit, 1183.64)
  // the batch tracker uses the same base cost: B = unit cost x units purchased
  assert.equal(c.batch.baseCostTotal, 1056)
  assert.equal(c.batch.fullProfit, 1183.64)
  assert.equal(c.batch.tracker.profit, 1183.64)
})

test('0 delivered: base 1,056, profit = -(1,056 + ads); 100 delivered: the same base', opts, async () => {
  const { D0, today } = ids
  const none = await product('none', { bought: D0, stock: 100 })
  await ads(none, F.addDays(D0, 1), 945.36)
  const a = (await costsOf(none, `?from=${D0}&to=${today}`)).summary
  assert.equal(a.baseCost, 1056)
  assert.equal(a.profit, -2001.36)
  assert.equal(a.costPerPiece, null) // no delivered piece: n/a, never NaN
  const all = await product('all-sold', { bought: D0, stock: 0 })
  await delivered(all, 100, 33, F.addDays(D0, 2))
  const b = (await costsOf(all, `?from=${D0}&to=${today}`)).summary
  assert.equal(b.baseCost, 1056)
  assert.equal(b.profit, 3300 - 1056)
  assert.equal(b.stockLeft, 0)
})

test('10 bought at 10, 9 sold at 20: base 100 (the 10th piece is in stock, already paid), profit 80', opts, async () => {
  const { D0, today } = ids
  const p = await product('ten', { unitCost: 10, units: 10, bought: D0, stock: 1, price: 20 })
  await delivered(p, 9, 20, F.addDays(D0, 2), 10)
  const s = (await costsOf(p, `?from=${D0}&to=${today}`)).summary
  assert.equal(s.baseCost, 100)
  assert.equal(s.profit, 80)
  assert.equal(s.stockLeft, 1)
  assert.equal(s.stockValue, 10)
})

test('a range that excludes the purchase date: no base cost; returns never change it', opts, async () => {
  const { D0, P, today } = ids
  const from = F.addDays(D0, 1)
  const s = (await costsOf(P, `?from=${from}&to=${today}`)).summary
  assert.equal(s.baseCost, 0)
  assert.equal(s.batchInRange, false)
  assert.equal(s.profit, r2(3185 - 945.36))
  // a returned order: revenue unchanged, base cost unchanged
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455170000', zone: '55', street: '12', building: '7' },
    items: [{ product: P, name: `${T} item`, price: 33, qty: 1, cost: 10.56 }], subtotal: 33, deliveryFee: 0, total: 33, status: 'returned', source: 'website',
  })
  ids.orders.push(o._id)
  const again = (await costsOf(P, `?from=${D0}&to=${today}`)).summary
  assert.equal(again.baseCost, 1056)
  assert.equal(again.profit, 1183.64)
})

test('two batches: each its own units x unit cost, on its own purchase date', opts, async () => {
  const { D0, today } = ids
  const inside = await product('batch-in', { unitCost: 4, units: 50, bought: F.addDays(D0, 5) })
  const before = await product('batch-before', { unitCost: 7, units: 30, bought: F.addDays(D0, -40) })
  const r = await reportRow(inside, D0, today)
  assert.equal(r.row.baseCost, 200)
  const other = (await get(`/reports/profit?from=${D0}&to=${today}`)).products.find((x) => x.id === before)
  assert.equal(other, undefined) // bought before the range: nothing in it
  // the range of its purchase day only
  const day = F.addDays(D0, -40)
  assert.equal((await reportRow(before, day, day)).row.baseCost, 210)
  // All time: every batch bought up to today
  const all = await get(`/reports/profit?from=${D0}&to=${today}&all=1`)
  assert.equal(all.products.find((x) => x.id === before).baseCost, 210)
  // day by day: the whole base cost on the purchase day
  const days = (await get(`/reports/profit?from=${D0}&to=${today}`)).days
  const onDay = days.find((d) => d.day === F.addDays(D0, 5))
  assert.ok(onDay.baseCost >= 200 && onDay.purchases >= 1)
})

test('an edited purchase updates every page at once', opts, async () => {
  const { D0, P, today } = ids
  const before = await get(`/analytics?from=${D0}&to=${today}&compare=none`) // cached 45 s: the edit must clear it
  const e = await http('PATCH', `/adspend/product/${P}/purchase`, { units: 120, note: `${T} edit` })
  assert.equal(e.status, 200, JSON.stringify(e.data))
  const s = (await costsOf(P, `?from=${D0}&to=${today}`)).summary
  assert.equal(s.baseCost, r2(10.56 * 120))
  assert.equal(s.unitsPurchased, 120)
  const after = await get(`/analytics?from=${D0}&to=${today}&compare=none`)
  assert.equal(r2(before.current.profit - after.current.profit), r2(10.56 * 20))
  await http('PATCH', `/adspend/product/${P}/purchase`, { units: 100, note: `${T} back` })
})

test('every page shows the same profit (product and totals)', opts, async () => {
  const { D0, P, today } = ids
  const q = `from=${D0}&to=${today}`
  const rep = await get(`/reports/profit?${q}`)
  const row = rep.products.find((x) => x.id === P)
  // the product: Product costs = Reports = Ads & costs = Best seller (when it is in the top 3)
  assert.equal((await costsOf(P, `?${q}`)).summary.profit, row.profit)
  const byP = await get(`/adspend/by-product?${q}&compare=none`)
  assert.equal(byP.rows.find((x) => x.id === P).profit, row.profit)
  const best = await get(`/analytics/best-seller?${q}&compare=none`)
  const top = best.rows.find((x) => x.id === P)
  if (top) assert.equal(top.profit, row.profit)
  // Insights (stock and batches) and the batch view: the all-time batch, the same base cost rule
  const batch = (await get('/analytics/batch')).rows.find((x) => x.id === P)
  const allTime = (await costsOf(P)).summary
  assert.equal(batch.fullProfit, allTime.profit)
  // the totals: Dashboard = Reports = Business health = charts = Best periods / Goal card (dailyFacts)
  const dash = await get(`/analytics?${q}&compare=none`)
  assert.equal(dash.current.profit, rep.totals.net)
  assert.ok(dash.current.purchases >= 1) // the tooltip "Includes the full cost of stock bought in this period"
  assert.ok(rep.totals.purchases >= 1)
  const health = await get(`/business-health?${q}&compare=none`)
  assert.equal(health.pipeline.profit, rep.totals.net)
  const charts = await get(`/analytics/charts?${q}&compare=none`)
  assert.equal(charts.waterfall.profit, rep.totals.net)
  const facts = await F.dailyFacts(D0, today)
  assert.equal(F.sumDays(facts, D0, today).profit, rep.totals.net)
  // Goal card: this month's profit from the same daily facts = Reports for the month so far
  const m0 = `${today.slice(0, 7)}-01`
  const month = await get(`/reports/profit?from=${m0}&to=${today}`)
  assert.equal(F.sumDays(await F.dailyFacts(m0, today), m0, today).profit, month.totals.net)
})
