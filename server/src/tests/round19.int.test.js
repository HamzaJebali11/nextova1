// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 19: "Real purchase" / "Test only" and the Profit breakdown
//   - a mixed batch: purchase A real (10 x 10.56) + purchase B test only (100 x 7, added to stock): only A counts
//   - flip B to real and back (every page follows, the audit log records both), a test-only ad spend entry, "Mark all as
//     test" and Undo, a period with 0 delivered orders and only test entries (profit 0, not a loss), old records without
//     the flag (still counted), manual totals (real unless flagged), deleted entries, strict booleans, the product form
//   - the breakdown adds up EXACTLY to the profit, the test entries never leak into a total, and the SAME profit on
//     Reports, Dashboard, Business health, Product costs, Ads & costs, Best periods / Goal (dailyFacts), Batch tracker
//     and Scorecard for the same product and range
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> node --test src/tests/round19.int.test.js
// Refuses any other database. Every record is named TEST_R19 and removed at the end (listed first); other data stays
// byte-identical (checked by hash) and no existing record gets the new fields.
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
const T = 'TEST_R19'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, M, F, clearCache, BP
const ids = { orders: [], products: [] }
const P = {}
let ipN = 1
const ip = () => `10.119.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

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
const ok = async (method, p, body, status = 200) => {
  const r = await http(method, p, body)
  assert.equal(r.status, status, `${method} ${p}: ${JSON.stringify(r.data).slice(0, 300)}`)
  return r.data
}
// the double-submit guard refuses the same change within 4 s: tests that repeat a change wait it out
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const day = (n) => F.addDays(ids.today, -n)
const range = () => `from=${day(12)}&to=${ids.today}`

async function order(pid, { price, day: d, qty = 1 }) {
  const when = new Date(`${d}T12:00:00+03:00`)
  const o = await M.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455190000', zone: '55', street: '12', building: '7' },
    items: [{ product: pid, name: `${T} item`, price, qty }], subtotal: qty * price, deliveryFee: 0, total: qty * price, status: 'delivered', source: 'website',
  })
  await M.Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: when, updatedAt: when, deliveredAt: when } })
  ids.orders.push(o._id)
}

// every page's number for the product / the range
async function pages(pid) {
  const q = range()
  const [rep, costs, byProd, batch, score, dash, health] = await Promise.all([
    get(`/reports/profit?${q}`), get(`/adspend/product/${pid}?${q}`), get(`/adspend/by-product?${q}`), get('/analytics/batch'),
    get(`/scorecard?q=${encodeURIComponent(T)}&limit=500&${q}`), get(`/analytics?${q}`), get(`/business-health?${q}`),
  ])
  const facts = await BP.dailyFacts(day(12), ids.today)
  return {
    rep, costs, dash, health,
    row: rep.products.find((x) => x.id === pid),
    byProd: byProd.rows.find((x) => x.id === pid),
    batch: batch.rows.find((x) => x.id === pid),
    score: score.rows.find((x) => x.id === pid),
    best: BP.sumDays(facts, day(12), ids.today),
  }
}

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  F = await import('../utils/dateRange.js')
  BP = await import('../utils/bestPeriods.js')
  clearCache = (await import('../modules/analytics/charts.js')).clearChartsCache
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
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
  ids.oldAds = hash(await M.AdSpend.collection.find({ note: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.today = F.qToday()

  // the mixed product: purchase A (the product's own purchase) real 10 x 10.56 on day 10, stock 10
  const a = await M.Product.create({ name: { en: `${T} mixed`, ar: 'اختبار' }, slug: 'test-r19-mixed', price: 50, costPrice: 10.56, unitsPurchased: 10, batchPurchasedOn: day(10), stock: 10, isActive: true })
  ids.products.push(a._id); P.mixed = String(a._id)
  for (const n of [5, 4, 3]) await order(a._id, { price: 50, day: day(n) })
  // an OLD product, written straight into the database without any of the new fields (as every product before Round 19)
  const old = await M.Product.collection.insertOne({ name: { en: `${T} old`, ar: 'قديم' }, slug: 'test-r19-old', price: 20, costPrice: 4, unitsPurchased: 10, batchPurchasedOn: day(9), stock: 10, isActive: true, createdAt: new Date(), updatedAt: new Date() })
  ids.products.push(old.insertedId); P.old = String(old.insertedId)
  await M.AdSpend.collection.insertOne({ startDate: new Date(`${day(9)}T00:00:00+03:00`), days: 1, amount: 12, product: old.insertedId, platform: 'Facebook', note: `${T} old entry`, createdAt: new Date(), updatedAt: new Date() })
  // a product whose only purchase is test only, dated long ago (the "0 delivered orders, only test entries" period)
  const z = await M.Product.create({ name: { en: `${T} zero`, ar: 'صفر' }, slug: 'test-r19-zero', price: 30, costPrice: 20, unitsPurchased: 5, batchPurchasedOn: '2001-01-05', stock: 5, isActive: true })
  ids.products.push(z._id); P.zero = String(z._id)
  clearCache()
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const pids = ids.products
  const adN = await M.AdSpend.countDocuments({ product: { $in: pids } })
  const trashN = await M.Trash.countDocuments({ product: { $in: pids } })
  const auditN = await M.Audit.countDocuments({ product: { $in: pids } })
  console.log(`[cleanup] ${T} records: ${ids.orders.length} orders, ${pids.length} products (test-r19-mixed, test-r19-old, test-r19-zero), ${adN} ad spend entries, ${trashN} deleted (trash) entries, ${auditN} audit entries, 1 admin`)
  await M.Order.deleteMany({ _id: { $in: ids.orders } })
  await M.AdSpend.deleteMany({ product: { $in: pids } })
  await M.Trash.deleteMany({ product: { $in: pids } })
  await M.Audit.deleteMany({ product: { $in: pids } })
  await M.Product.deleteMany({ _id: { $in: pids } })
  await M.Admin.deleteOne({ _id: ids.admin })
  clearCache()
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'products back as before')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'orders back as before')
  assert.equal(hash(await M.AdSpend.collection.find({ note: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldAds, 'ad spend back as before')
  // no migration: no record outside the test got a new field
  assert.equal(await M.AdSpend.collection.countDocuments({ countsInCost: { $exists: true } }), 0, 'no ad spend entry has the new field')
  assert.equal(await M.Product.collection.countDocuments({ $or: [{ purchaseCountsInCost: { $exists: true } }, { purchases: { $exists: true } }] }), 0, 'no product has the new fields')
  await mongoose.disconnect()
})

test('1) a mixed batch: purchase B test only (100 x 7, added to stock) - base cost, units and profit use only A', opts, async () => {
  const b = await ok('POST', `/adspend/product/${P.mixed}/purchases`, { units: 100, unitCost: '7', purchasedOn: day(8), countsInCost: false, addToStock: true, note: `${T} B` }, 201)
  P.B = b.id
  // ads: a real entry (40) and a test-only entry (25), both on day 6
  await ok('POST', `/adspend/product/${P.mixed}/ads`, { from: day(6), to: day(6), amount: '40', platform: 'meta', note: `${T} real ads` }, 201)
  const t = await ok('POST', `/adspend/product/${P.mixed}/ads`, { from: day(6), to: day(6), amount: '25', platform: 'meta', note: `${T} test ads`, countsInCost: false }, 201)
  P.testAd = t.entries[0].id
  const x = await pages(P.mixed)
  assert.equal(x.batch.unitsPurchased, 10, 'units purchased: A only')
  assert.equal(x.batch.baseCostTotal, 105.6, 'base cost: 10 x 10.56')
  assert.equal(x.batch.adSpendTotal, 40, 'ad spend: the real entry only')
  assert.equal(x.batch.fullCost, 145.6)
  assert.equal(x.batch.fullProfit, 4.4)
  assert.equal(x.batch.excludedBaseCost, 700)
  assert.equal(x.batch.excludedUnits, 100)
  assert.equal(x.costs.product.stock, 110, 'stock: both purchases (B was added to stock)')
  assert.equal(x.row.baseCost, 105.6)
  assert.equal(x.row.adSpend, 40)
  assert.equal(x.row.profit, 4.4, 'range profit: 150 - 105.6 - 40')
  assert.equal(x.row.excludedCost, 725, 'test only: 700 + 25, listed apart')
  assert.equal(x.costs.notCounted.total, 725)
  assert.equal(x.costs.notCounted.units, 100)
  assert.equal(x.costs.purchases.length, 1)
  assert.equal(x.costs.purchases[0].countsInCost, false)
  assert.equal(x.costs.entries.find((e) => e.id === P.testAd).countsInCost, false)
  // cost per delivered piece and cost recovered %
  assert.equal(x.costs.summary.costPerPiece, r2(145.6 / 3))
  assert.equal(x.batch.tracker.recoveredPct, Math.round((150 / 145.6) * 1000) / 10, 'cost recovered %: 150 / 145.6 (real costs only)')
  // the old product (no flags anywhere) still counts exactly as before
  const oldRow = x.rep.products.find((p) => p.id === P.old)
  assert.equal(oldRow.baseCost, 40, 'old product: 4 x 10')
  assert.equal(oldRow.adSpend, 12, 'old entry without the flag: counted')
})

test('2) the SAME profit on every page for the product and the range', opts, async () => {
  const x = await pages(P.mixed)
  assert.equal(x.costs.summary.profit, x.row.profit, 'Product costs = Reports')
  assert.equal(x.byProd.profit, x.row.profit, 'Ads & costs = Reports')
  assert.equal(x.score.batchProfit, x.batch.fullProfit, 'Scorecard = Batch tracker')
  assert.equal(x.costs.batch.fullProfit, x.batch.fullProfit, 'Product costs batch = Batch tracker')
  // the whole range: Reports = Dashboard = Business health = Best periods / Goal card (dailyFacts)
  assert.equal(x.dash.current.profit, x.rep.totals.net, 'Dashboard = Reports (to the cent)')
  assert.equal(x.health.pipeline.profit, x.rep.totals.net, 'Business health = Reports')
  assert.equal(x.best.profit, x.rep.totals.net, 'Best periods / Goal = Reports')
})

test('3) the Profit breakdown adds up exactly to the profit; the test entries are listed apart and never in a total', opts, async () => {
  const q = range()
  const [bd, rep] = await Promise.all([get(`/analytics/profit-breakdown?${q}`), get(`/reports/profit?${q}`)])
  const b = bd.breakdown
  assert.equal(r2(b.net), rep.totals.net, 'the same profit as the card')
  assert.equal(r2(r2(b.revenue) - r2(b.baseCost) - r2(b.deliveryCost) - r2(b.adSpend) + b.rounding), rep.totals.net, 'rounded lines + rounding = profit')
  assert.equal(r2(b.purchases.reduce((s, x) => s + x.total, 0) + b.addonCost), r2(b.baseCost), 'purchase lines + add-ons = base cost')
  assert.equal(r2(b.ads.reduce((s, x) => s + x.amount, 0)), r2(b.adSpend), 'ad lines = ad spend')
  assert.equal(r2(b.deliveredOrders * b.perDelivery + b.failed * b.perFailed), r2(b.deliveryCost))
  const a = b.purchases.find((x) => x.product === P.mixed)
  assert.deepEqual([a.units, a.unitCost, r2(a.total), a.day], [10, 10.56, 105.6, day(10)])
  assert.ok(!b.purchases.some((x) => x.product === P.mixed && x.units === 100), 'B is not a counted purchase')
  const ex = b.excluded
  assert.ok(ex.purchases.some((x) => x.product === P.mixed && x.units === 100 && r2(x.total) === 700 && x.day === day(8)), 'B in "Not counted"')
  assert.ok(ex.ads.some((x) => x.id === P.testAd && r2(x.amount) === 25), 'the test ad in "Not counted"')
  assert.ok(r2(ex.total) >= 725)
  assert.equal(rep.totals.excluded, r2(ex.total))
  // the tags: a manual entry here; weekly / manual-total tags come from the entry source
  assert.equal(b.ads.find((x) => x.product === P.mixed).tag, 'manual')
  // the excluded amount never leaks: the profit without B and the test ad is the same number
  const sum = r2(b.revenue - b.baseCost - b.deliveryCost - b.adSpend)
  assert.equal(sum, r2(b.net))
  // Excel: the "Not counted" line, apart from the profit
  const r = await http('GET', `/reports/profit.xlsx?${q}`)
  assert.equal(r.status, 200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(r.data)
  const rows = []
  wb.getWorksheet('Summary').eachRow((row) => rows.push(String(row.getCell(1).value || '')))
  assert.ok(rows.some((t) => t.startsWith('Not counted (test entries')), 'Excel lists the test entries apart')
  assert.ok(rows.some((t) => t.includes('Test purchase: TEST_R19 mixed')), 'Excel lists purchase B')
})

test('4) flip B to real and back: every page follows at once, the audit log records both changes', opts, async () => {
  await ok('PATCH', `/adspend/product/${P.mixed}/counts`, { target: 'purchase', id: P.B, countsInCost: true })
  let x = await pages(P.mixed)
  assert.equal(x.batch.unitsPurchased, 110)
  assert.equal(x.batch.baseCostTotal, 805.6)
  assert.equal(x.row.profit, r2(150 - 805.6 - 40))
  assert.equal(x.costs.summary.profit, x.row.profit)
  assert.equal(x.byProd.profit, x.row.profit)
  assert.equal(x.score.batchProfit, x.batch.fullProfit)
  assert.equal(x.dash.current.profit, x.rep.totals.net)
  assert.equal(x.best.profit, x.rep.totals.net)
  await ok('PATCH', `/adspend/product/${P.mixed}/counts`, { target: 'purchase', id: P.B, countsInCost: false })
  x = await pages(P.mixed)
  assert.equal(x.batch.unitsPurchased, 10)
  assert.equal(x.row.profit, 4.4)
  assert.equal(x.dash.current.profit, x.rep.totals.net)
  const log = await M.Audit.find({ product: P.mixed, action: 'cost.countsInCost' }).sort({ at: 1 }).lean()
  assert.equal(log.length, 2)
  assert.deepEqual(log.map((l) => [l.details.old.countsInCost, l.details.new.countsInCost, l.by]), [[false, true, `${T} Admin`], [true, false, `${T} Admin`]])
  assert.ok(log.every((l) => l.at instanceof Date))
  // the stored order data is never rewritten
  const o = await M.Order.findById(ids.orders[0]).lean()
  assert.equal(o.total, 50)
})

test('5) "Mark all as test" and Undo; a product with only test purchases: "No real purchase recorded", scorecard "Only test purchases recorded"', opts, async () => {
  const r = await ok('POST', `/adspend/product/${P.mixed}/counts-all`, { countsInCost: false })
  assert.equal(r.changed, 2, 'A and the real ad entry (B and the test ad were test already)')
  let x = await pages(P.mixed)
  assert.equal(x.batch.unitsPurchased, 0)
  assert.equal(x.batch.baseCostTotal, 0)
  assert.equal(x.batch.adSpendTotal, 0)
  assert.equal(x.batch.onlyTest, true)
  assert.equal(x.batch.tracker.status, 'no-purchase')
  assert.ok(Number.isFinite(x.batch.fullProfit), 'never NaN')
  assert.equal(x.costs.notCounted.noRealPurchase, true)
  assert.equal(x.score.verdict, 'add_cost')
  assert.equal(x.score.reasonKey, 'only_test')
  assert.equal(x.score.reason.en, 'Only test purchases recorded')
  assert.equal(x.row.profit, 150, 'range profit: nothing real spent')
  // Undo puts back exactly the old values (A real, the 40 entry real; B and the 25 entry stay test only)
  await ok('POST', `/adspend/product/${P.mixed}/counts/undo/${r.logId}`)
  x = await pages(P.mixed)
  assert.equal(x.batch.unitsPurchased, 10)
  assert.equal(x.row.profit, 4.4)
  assert.equal(x.costs.entries.find((e) => e.id === P.testAd).countsInCost, false)
  assert.equal(x.costs.purchases[0].countsInCost, false)
  const again = await http('POST', `/adspend/product/${P.mixed}/counts/undo/${r.logId}`)
  assert.equal(again.status, 409, 'an undo is done once')
  // back to real: the field is REMOVED (the product is exactly as before Round 19)
  const raw = await M.Product.collection.findOne({ _id: new mongoose.Types.ObjectId(P.mixed) })
  assert.equal('purchaseCountsInCost' in raw, false)
  const ad = await M.AdSpend.collection.findOne({ product: new mongoose.Types.ObjectId(P.mixed), amount: 40 })
  assert.equal('countsInCost' in ad, false)
})

test('6) a period with 0 delivered orders and only test entries: profit 0, not a loss', opts, async () => {
  await ok('PATCH', `/adspend/product/${P.zero}/counts`, { target: 'main', countsInCost: false })
  await ok('POST', `/adspend/product/${P.zero}/ads`, { from: '2001-01-05', to: '2001-01-05', amount: '30', note: `${T} zero ads`, countsInCost: false }, 201)
  const q = 'from=2001-01-01&to=2001-01-31'
  const [bd, rep] = await Promise.all([get(`/analytics/profit-breakdown?${q}`), get(`/reports/profit?${q}`)])
  assert.equal(rep.totals.net, 0)
  assert.equal(rep.totals.baseCost, 0)
  assert.equal(rep.totals.adSpend, 0)
  assert.equal(rep.totals.excluded, 130, '5 x 20 + 30, listed only')
  assert.equal(r2(bd.breakdown.net), 0)
  assert.equal(bd.breakdown.excluded.purchases.length, 1)
  assert.equal(bd.breakdown.excluded.ads.length, 1)
})

test('7) manual totals inherit nothing; deleted entries stay out; restore keeps the flag', opts, async () => {
  // a manual total on the mixed product (it has test entries): REAL unless flagged
  const m = await ok('POST', `/adspend/product/${P.mixed}/manual-total`, { type: 'ads', from: day(6), to: day(6), total: '50', reason: `${T} correction` })
  assert.equal(m.calculated, 40, 'the calculated total reads only the real entries')
  assert.equal(m.adjustment, 10)
  let x = await pages(P.mixed)
  assert.equal(x.row.adSpend, 50, 'the manual total counts')
  const mt = x.costs.entries.find((e) => e.source === 'manual-total')
  assert.equal(mt.countsInCost, true)
  await ok('DELETE', `/adspend/product/${P.mixed}/manual-total/${mt.id}`)
  // delete the test entry, then restore it: still test only
  await ok('DELETE', `/adspend/product/${P.mixed}/ads/${P.testAd}`, {})
  x = await pages(P.mixed)
  assert.equal(x.row.adSpend, 40)
  assert.equal(x.row.excludedCost, 700, 'a deleted entry is not listed')
  await ok('POST', `/adspend/product/${P.mixed}/ads/${P.testAd}/restore`)
  x = await pages(P.mixed)
  assert.equal(x.costs.entries.find((e) => e.id === P.testAd).countsInCost, false)
  assert.equal(x.row.adSpend, 40)
  assert.equal(x.row.excludedCost, 725)
})

test('8) strict: the flag is a boolean everywhere; only a signed-in admin can change it', opts, async () => {
  for (const v of ['false', 0, null, 'yes']) {
    assert.equal((await http('PATCH', `/adspend/product/${P.mixed}/counts`, { target: 'purchase', id: P.B, countsInCost: v })).status, 400)
    assert.equal((await http('POST', '/adspend', { startDate: day(2), days: 1, amount: 5, countsInCost: v, note: `${T} bad` })).status, 400)
    assert.equal((await http('PUT', `/products/${P.mixed}`, { purchaseCountsInCost: v })).status, 400)
  }
  assert.equal((await http('POST', `/adspend/product/${P.mixed}/counts-all`, { countsInCost: 'false' })).status, 400)
  assert.equal((await http('POST', `/adspend/product/${P.mixed}/purchases`, { units: 5, unitCost: '1', purchasedOn: day(1), countsInCost: 'no' })).status, 400)
  assert.equal((await http('PATCH', `/adspend/product/${P.mixed}/counts`, { target: 'other', id: P.B, countsInCost: true })).status, 400)
  assert.equal((await http('PUT', `/products/${P.mixed}`, { purchases: [{ units: 1, unitCost: 1, purchasedOn: day(1) }] })).status, 200, 'purchases is ignored by the product save')
  assert.equal((await M.Product.findById(P.mixed).select('+purchases').lean()).purchases.length, 1, 'the product form never writes the purchases list')
  const anon = await fetch(`${base}/api/v1/adspend/product/${P.mixed}/counts`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: 'main', countsInCost: false }) })
  assert.equal(anon.status, 401)
})

test('9) the product form switch: test only writes false (logged), real removes the field again', opts, async () => {
  await ok('PUT', `/products/${P.old}`, { purchaseCountsInCost: false })
  let raw = await M.Product.collection.findOne({ _id: new mongoose.Types.ObjectId(P.old) })
  assert.equal(raw.purchaseCountsInCost, false)
  let x = await pages(P.mixed)
  assert.equal(x.rep.products.find((p) => p.id === P.old).baseCost, 0)
  await wait(50)
  await ok('PUT', `/products/${P.old}`, { purchaseCountsInCost: true })
  raw = await M.Product.collection.findOne({ _id: new mongoose.Types.ObjectId(P.old) })
  assert.equal('purchaseCountsInCost' in raw, false, 'back exactly as before')
  x = await pages(P.mixed)
  assert.equal(x.rep.products.find((p) => p.id === P.old).baseCost, 40)
  const log = await M.Audit.find({ product: P.old, action: 'cost.countsInCost' }).lean()
  assert.equal(log.length, 2)
  // a save without the switch changes nothing
  await ok('PUT', `/products/${P.old}`, { price: 20 })
  assert.equal(await M.Audit.countDocuments({ product: P.old, action: 'cost.countsInCost' }), 2)
})

test('10) removing an added purchase (logged), with its units taken off the stock when asked', opts, async () => {
  const before = (await M.Product.findById(P.mixed).lean()).stock
  await ok('DELETE', `/adspend/product/${P.mixed}/purchases/${P.B}`, { removeFromStock: true, note: `${T} remove` })
  const p = await M.Product.findById(P.mixed).select('+purchases').lean()
  assert.equal(p.purchases.length, 0)
  assert.equal(p.stock, before - 100)
  const l = await M.Audit.findOne({ product: P.mixed, action: 'cost.purchaseDelete' }).lean()
  assert.deepEqual([l.details.old.units, l.details.old.countsInCost, l.details.stock.old, l.details.stock.new], [100, false, before, before - 100])
})
