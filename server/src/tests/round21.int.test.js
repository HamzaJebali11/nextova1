// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 21: every cost value can be edited and deleted safely
//   - a TEST_ product: main purchase 200 x 5.12 and a 2nd batch 400 x 5.19 added to stock
//   - the 2nd batch edited: its date to another month (and year: the yearly goal of both years follows), 400 -> 350
//     units (stock -50, preview), unit cost -> total and total -> unit cost, a change that would make the stock negative
//     (refused, or 0 when confirmed), real / test and back, delete + Undo (stock and cost back exactly once), delete
//     left deleted (in no total), History, two tabs (409 "This entry was changed, reload")
//   - after each edit: Product costs, Reports, Ads & costs, Batch tracker, Scorecard, Dashboard, Business health, Best
//     periods, the Profit breakdown and the yearly goal show the same numbers
//   - an ad spend entry (date, amount, real / test, product, version), a manual total edited, the delivery cost
//     settings and one order's delivery cost (logged)
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> node --test src/tests/round21.int.test.js
// Refuses any other database. Every record is named TEST_R21 and removed at the end; other data is unchanged (hash).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R21'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, M, F, clearCache, BP, YG
const ids = { orders: [], products: [] }
let ipN = 1
const ip = () => `10.121.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function http(method, path, body) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, data: await res.json().catch(() => ({})) }
}
const get = async (p) => {
  const r = await http('GET', p)
  assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data).slice(0, 300)}`)
  return r.data
}
const ok = async (method, p, body, status = 200) => {
  const r = await http(method, p, body)
  assert.equal(r.status, status, `${method} ${p}: ${JSON.stringify(r.data).slice(0, 400)}`)
  return r.data
}
const day = (n) => F.addDays(ids.today, -n)
const PID = () => String(ids.products[0])
const costs = () => get(`/adspend/product/${PID()}?from=${day(60)}&to=${ids.today}`)
const batchRow = async () => (await costs()).purchases.find((x) => x.id === ids.batch)
const stockNow = async () => (await M.Product.findById(ids.products[0]).select('stock').lean()).stock

// every page's numbers for the product and a range
async function pages(q) {
  const pid = PID()
  const [rep, pc, byProd, batch, score, dash, health, bd] = await Promise.all([
    get(`/reports/profit?${q}`), get(`/adspend/product/${pid}?${q}`), get(`/adspend/by-product?${q}`), get('/analytics/batch'),
    get(`/scorecard?q=${encodeURIComponent(T)}&limit=500&${q}`), get(`/analytics?${q}`), get(`/business-health?${q}`), get(`/analytics/profit-breakdown?${q}`),
  ])
  const p = new URLSearchParams(q)
  const facts = await BP.dailyFacts(p.get('from'), p.get('to'))
  return {
    rep, pc, dash, health, bd,
    row: rep.products.find((x) => x.id === pid) || { baseCost: 0, profit: 0 },
    byProd: byProd.rows.find((x) => x.id === pid),
    batch: batch.rows.find((x) => x.id === pid),
    score: score.rows.find((x) => x.id === pid),
    best: BP.sumDays(facts, p.get('from'), p.get('to')),
  }
}
// the same numbers everywhere (to the cent); returns the pages for more checks
async function sameEverywhere(q, label) {
  const x = await pages(q)
  assert.equal(x.pc.summary.baseCost, x.row.baseCost, `${label}: Product costs base = Reports`)
  assert.equal(x.pc.summary.profit, x.row.profit, `${label}: Product costs profit = Reports`)
  if (x.byProd) assert.equal(x.byProd.profit, x.row.profit, `${label}: Ads & costs = Reports`)
  assert.equal(x.pc.batch.fullProfit, x.batch.fullProfit, `${label}: Product costs batch = Batch tracker`)
  assert.equal(x.pc.batch.baseCostTotal, x.batch.baseCostTotal, `${label}: batch base cost`)
  assert.equal(x.score.batchProfit, x.batch.fullProfit, `${label}: Scorecard = Batch tracker`)
  assert.equal(x.dash.current.profit, x.rep.totals.net, `${label}: Dashboard = Reports`)
  assert.equal(x.health.pipeline.profit, x.rep.totals.net, `${label}: Business health = Reports`)
  assert.equal(x.best.profit, x.rep.totals.net, `${label}: Best periods / Goal = Reports`)
  assert.equal(r2(x.bd.breakdown.net), r2(x.rep.totals.net), `${label}: Profit breakdown = Reports`)
  return x
}

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  F = await import('../utils/dateRange.js')
  BP = await import('../utils/bestPeriods.js')
  YG = await import('../modules/goals/yearly.js')
  clearCache = (await import('../modules/analytics/charts.js')).clearChartsCache
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
    Trash: (await import('../modules/adspend/adspendTrash.model.js')).default,
    Audit: (await import('../modules/system/audit.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
  }
  const app = express()
  app.set('trust proxy', 1)
  app.use(express.json())
  app.use('/api/v1', routes)
  app.use(notFound)
  app.use(errorHandler)
  server = app.listen(0)
  base = `http://127.0.0.1:${server.address().port}`
  const admin = await M.Admin.create({ name: `${T} Admin`, email: 'test_r21@example.com', password: 'x'.repeat(60), role: 'owner' })
  ids.admin = admin._id
  token = jwt.sign({ id: admin._id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })
  ids.oldProducts = hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.oldOrders = hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.oldAds = hash(await M.AdSpend.collection.find({ note: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.settings = await M.Settings.findOne({ key: 'main' }).select('deliveryCostPerOrder failedDeliveryCost shippingCostPerOrder').lean()
  ids.today = F.qToday()

  // the product: main purchase 200 x 5.12 on day 20 (100 sold, 100 in stock), 3 delivered orders at 20
  const p = await M.Product.create({ name: { en: `${T} product`, ar: 'اختبار' }, slug: 'test-r21-product', price: 20, costPrice: 5.12, unitsPurchased: 200, batchPurchasedOn: day(20), stock: 100, isActive: true })
  ids.products.push(p._id)
  for (const n of [3, 2, 1]) {
    const when = new Date(`${day(n)}T12:00:00+03:00`)
    const o = await M.Order.create({
      customer: { name: `${T} Customer`, phone: '+97455210000', zone: '55', street: '12', building: '7' },
      items: [{ product: p._id, name: `${T} product`, price: 20, qty: 1 }], subtotal: 20, deliveryFee: 0, total: 20, status: 'delivered', source: 'website',
    })
    await M.Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: when, updatedAt: when, deliveredAt: when } })
    ids.orders.push(o._id)
  }
  clearCache()
})

after(async () => {
  if (!SAFE) return
  server?.close()
  // the delivery cost settings back exactly as they were
  if (ids.settings) await M.Settings.updateOne({ key: 'main' }, { $set: { deliveryCostPerOrder: ids.settings.deliveryCostPerOrder ?? 0, failedDeliveryCost: ids.settings.failedDeliveryCost ?? 0, shippingCostPerOrder: ids.settings.shippingCostPerOrder ?? 0 } })
  const nAd = (await M.AdSpend.deleteMany({ product: { $in: ids.products } })).deletedCount
  const nTr = (await M.Trash.deleteMany({ product: { $in: ids.products } })).deletedCount
  const nL = (await M.Audit.deleteMany({ $or: [{ product: { $in: ids.products } }, { by: `${T} Admin` }] })).deletedCount
  await M.Order.deleteMany({ _id: { $in: ids.orders } })
  await M.Product.deleteMany({ _id: { $in: ids.products } })
  await M.Admin.deleteOne({ _id: ids.admin })
  clearCache()
  console.log(`[cleanup] ${T} records: ${ids.orders.length} orders, ${ids.products.length} products (test-r21-product, test-r21-other), ${nAd} ad spend entries, ${nTr} deleted-entry copies, ${nL} audit entries, 1 admin; settings restored`)
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'other products unchanged')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'other orders unchanged')
  assert.equal(hash(await M.AdSpend.collection.find({ note: { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldAds, 'other ad spend unchanged')
  await mongoose.disconnect()
})

test('1) add the 2nd batch (400 x 5.19, added to stock); every page reads 200 x 5.12 + 400 x 5.19', opts, async () => {
  const r = await ok('POST', `/adspend/product/${PID()}/purchases`, { units: '400', unitCost: '5.19', purchasedOn: day(5), note: `${T} 2nd Batch (1688+ATL Cargo)`, addToStock: true }, 201)
  ids.batch = r.id
  assert.equal(r.stock, 500, 'stock 100 + 400')
  const x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'after add')
  assert.equal(x.batch.baseCostTotal, 3100, '1,024 + 2,076')
  assert.equal(x.pc.summary.baseCost, 3100)
  const row = x.pc.purchases.find((p) => p.id === ids.batch)
  assert.deepEqual([row.units, row.unitCost, row.total, row.addedToStock, row.note], [400, 5.19, 2076, true, `${T} 2nd Batch (1688+ATL Cargo)`])
  assert.ok(row.version && x.pc.purchase.version, 'every purchase has a version')
})

test('2) the date moves the cost to its new month (and year: the yearly goal of both years follows); stock untouched', opts, async () => {
  const to = day(40) // another month
  const before = await pages(`from=${day(10)}&to=${ids.today}`)
  const oldY = Number(day(5).slice(0, 4)), newY = Number(to.slice(0, 4))
  const oldM = Number(day(5).slice(5, 7)), newM = Number(to.slice(5, 7))
  clearCache()
  const gOld = await YG.monthsOf(oldY, ids.today), gNew = await YG.monthsOf(newY, ids.today)
  const b = await batchRow()
  const dry = await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, purchasedOn: to, dryRun: true })
  assert.equal(dry.stock, null, 'a date change never touches the stock')
  const r = await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, purchasedOn: to })
  assert.equal(r.stock, null)
  assert.equal(await stockNow(), 500)
  const after = await sameEverywhere(`from=${day(10)}&to=${ids.today}`, 'date moved (recent range)')
  assert.equal(r2(before.row.baseCost - after.row.baseCost), 2076, 'the recent range lost the batch cost')
  const older = await sameEverywhere(`from=${day(45)}&to=${day(35)}`, 'date moved (its new range)')
  assert.equal(older.row.baseCost, 2076, 'its new range has it')
  clearCache()
  const gOld2 = await YG.monthsOf(oldY, ids.today), gNew2 = await YG.monthsOf(newY, ids.today)
  assert.equal(r2(gOld2[oldM - 1].profit - gOld[oldM - 1].profit), 2076, 'the old month of the goal: profit up by 2,076')
  assert.equal(r2(gNew[newM - 1].profit - gNew2[newM - 1].profit), 2076, 'the new month of the goal: profit down by 2,076')
  // back to its day (for the next tests)
  const b2 = await batchRow()
  await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b2.version, purchasedOn: day(5) })
})

test('3) units 400 -> 350: the stock drops by 50 (preview first); the unit cost stays, the total follows', opts, async () => {
  const b = await batchRow()
  const dry = await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, units: '٣٥٠', dryRun: true })
  assert.deepEqual(dry.stock, { old: 500, new: 450, applied: -50, clamped: false }, 'preview: Stock will change from 500 to 450')
  assert.equal(await stockNow(), 500, 'a preview changes nothing')
  await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, units: '٣٥٠', editNote: 'recount' })
  assert.equal(await stockNow(), 450)
  const x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'units 350')
  const row = x.pc.purchases.find((p) => p.id === ids.batch)
  assert.deepEqual([row.units, row.unitCost, row.total], [350, 5.19, 1816.5])
  assert.equal(x.batch.baseCostTotal, 2840.5, '1,024 + 1,816.50')
})

test('4) unit cost -> total, and total -> unit cost (3 decimals, total 2 decimals)', opts, async () => {
  let b = await batchRow()
  await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, unitCost: '5.2' })
  b = await batchRow()
  assert.deepEqual([b.unitCost, b.total], [5.2, 1820])
  await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, total: '1750' })
  b = await batchRow()
  assert.deepEqual([b.unitCost, b.total], [5, 1750])
  assert.equal(await stockNow(), 450, 'prices never touch the stock')
  const x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'total 1,750')
  assert.equal(x.batch.baseCostTotal, 2774, '1,024 + 1,750: Product costs, Reports, Dashboard, breakdown and Scorecard agree')
  assert.equal(x.pc.summary.baseCost, 2774)
  assert.equal(x.row.baseCost, 2774)
})

test('5) checks (400), zero cost needs a confirmation, two tabs (409 "This entry was changed, reload")', opts, async () => {
  const b = await batchRow()
  const url = `/adspend/product/${PID()}/purchases/${ids.batch}`
  for (const body of [{ units: '0' }, { units: '1.5' }, { unitCost: '5.1234' }, { total: '10.123' }, { purchasedOn: F.addDays(ids.today, 1) }, { purchasedOn: '2026-02-30' },
    { unitCost: '5', total: '10' }, { note: 'x'.repeat(301) }, { foo: 1 }, { countsInCost: 'yes' }]) {
    const r = await http('PUT', url, { version: b.version, ...body })
    assert.equal(r.status, 400, JSON.stringify(body))
    assert.ok(r.data.message)
  }
  assert.equal((await http('PUT', url, { units: '10' })).status, 400, 'no version: refused')
  const z = await http('PUT', url, { version: b.version, unitCost: '0' })
  assert.equal(z.status, 400)
  assert.equal(z.data.data.code, 'confirm_zero')
  // two tabs: tab A saves, tab B (the old version) is refused, nothing overwritten
  await ok('PUT', url, { version: b.version, note: `${T} tab A` })
  const stale = await http('PUT', url, { version: b.version, note: `${T} tab B` })
  assert.equal(stale.status, 409)
  assert.equal(stale.data.data.code, 'conflict')
  assert.match(stale.data.message, /changed, reload/)
  assert.equal((await batchRow()).note, `${T} tab A`)
  // the main purchase: the same route; a product-form change meanwhile is a conflict too
  const c = await costs()
  const mainV = c.purchase.version
  await M.Product.updateOne({ _id: ids.products[0] }, { $set: { costPrice: 5.13 } })
  assert.equal((await http('PUT', `/adspend/product/${PID()}/purchases/main`, { version: mainV, note: 'x' })).data.data.code, 'conflict')
  await M.Product.updateOne({ _id: ids.products[0] }, { $set: { costPrice: 5.12 } })
  const c2 = await costs()
  await ok('PUT', `/adspend/product/${PID()}/purchases/main`, { version: c2.purchase.version, note: `${T} 1st batch`, purchasedOn: day(20) })
  assert.equal(await stockNow(), 450, 'the main purchase never moves the stock')
  assert.equal((await costs()).purchase.note, `${T} 1st batch`)
  assert.equal((await http('PUT', `/adspend/product/${PID()}/purchases/main`, { version: (await costs()).purchase.version, addToStock: true })).status, 400)
})

test('6) a change that would make the stock negative: refused; confirmed: stock 0 (what was really taken is recorded)', opts, async () => {
  await M.Product.updateOne({ _id: ids.products[0] }, { $set: { stock: 30 } }) // most of the batch was sold
  const b = await batchRow()
  const url = `/adspend/product/${PID()}/purchases/${ids.batch}`
  const r = await http('PUT', url, { version: b.version, units: '100' })
  assert.equal(r.status, 409)
  assert.deepEqual([r.data.data.code, r.data.data.stock, r.data.data.delta], ['stock_negative', 30, -250])
  assert.match(r.data.message, /cannot go below 0/)
  assert.equal(await stockNow(), 30, 'nothing changed')
  const c = await ok('PUT', url, { version: b.version, units: '100', clampStock: true })
  assert.deepEqual(c.stock, { old: 30, new: 0, applied: -30, clamped: true })
  assert.equal(await stockNow(), 0, 'never below 0')
  const x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'units 100')
  assert.equal(x.batch.baseCostTotal, 1524, 'the cost follows the units: 1,024 + 100 x 5')
})

test('7) real -> test -> real: the cost goes and comes back; the stock never moves', opts, async () => {
  await M.Product.updateOne({ _id: ids.products[0] }, { $set: { stock: 200 } })
  let b = await batchRow()
  await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, countsInCost: false })
  let x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'test only')
  assert.equal(x.batch.baseCostTotal, 1024)
  assert.equal(x.pc.notCounted.purchases, 500)
  b = await batchRow()
  await ok('PUT', `/adspend/product/${PID()}/purchases/${ids.batch}`, { version: b.version, countsInCost: true })
  x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'real again')
  assert.equal(x.batch.baseCostTotal, 1524)
  assert.equal(await stockNow(), 200)
})

test('8) delete + Undo: stock and cost come back EXACTLY once; a delete left deleted is in no total', opts, async () => {
  const url = `/adspend/product/${PID()}/purchases/${ids.batch}`
  const b = await batchRow()
  const dry = await ok('DELETE', url, { version: b.version, dryRun: true })
  assert.deepEqual(dry.stock, { old: 200, new: 100, applied: -100, clamped: false }, 'Stock will decrease by 100')
  const d = await ok('DELETE', url, { version: b.version })
  assert.equal(d.stock.applied, -100)
  assert.equal(await stockNow(), 100)
  let c = await costs()
  assert.equal(c.purchases.find((p) => p.id === ids.batch), undefined, 'not listed as a purchase')
  assert.equal(c.deletedPurchases.find((p) => p.id === ids.batch).stockRemoved, 100)
  assert.equal(c.batch.baseCostTotal, 1024, 'in no total')
  await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'deleted')
  await ok('POST', `${url}/restore`)
  assert.equal((await http('POST', `${url}/restore`)).status, 404, 'a second Undo finds nothing')
  assert.equal(await stockNow(), 200, 'the stock back once (100 + 100)')
  c = await costs()
  const back = c.purchases.find((p) => p.id === ids.batch)
  assert.deepEqual([back.units, back.unitCost, back.addedToStock], [100, 5, true], 'the same purchase, same id')
  assert.equal(c.batch.baseCostTotal, 1524)
  await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'restored')
  // delete again and let the Undo expire: it stays deleted (restorable from Deleted entries), in no total
  await wait(4100) // the double-submit guard (the same delete within 4 s is refused)
  await ok('DELETE', url, { version: back.version })
  c = await costs()
  assert.equal(c.batch.baseCostTotal, 1024)
  assert.equal(await stockNow(), 100)
  const x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'left deleted')
  assert.equal(x.row.baseCost, 1024)
  assert.ok(c.deletedPurchases.some((p) => p.id === ids.batch))
  assert.equal((await http('DELETE', `/adspend/product/${PID()}/purchases/main`, {})).status, 400, 'the main purchase is edited, not removed')
})

test('9) History: every change of the batch, with the old and new values', opts, async () => {
  const c = await costs()
  const mine = c.log.filter((l) => l.details?.ref === ids.batch)
  const actions = mine.map((l) => l.action)
  for (const a of ['cost.purchaseAdd', 'cost.purchaseEdit', 'cost.purchaseDelete', 'cost.purchaseRestore']) assert.ok(actions.includes(a), a)
  const units = mine.find((l) => l.action === 'cost.purchaseEdit' && l.details.old.units === 400 && l.details.new.units === 350)
  assert.ok(units, 'Changed units 400 -> 350')
  assert.equal(units.by, `${T} Admin`)
  assert.deepEqual(units.details.stock, { old: 500, new: 450, applied: -50 })
  assert.equal(units.details.note, 'recount')
  assert.ok(mine.some((l) => l.action === 'cost.purchaseEdit' && l.details.edited === 'total'), 'which one was typed (the total)')
  assert.ok(c.log.some((l) => l.details?.ref === 'main'), 'the main purchase has its History too')
})

test('10) ad spend entry: date, amount, real / test, product (moved), version; delete + restore once; manual total edited', opts, async () => {
  const pid = PID()
  const other = await M.Product.create({ name: { en: `${T} other`, ar: 'آخر' }, slug: 'test-r21-other', price: 10, costPrice: 1, unitsPurchased: 10, batchPurchasedOn: day(30), stock: 10, isActive: true })
  ids.products.push(other._id)
  await ok('POST', `/adspend/product/${pid}/ads`, { from: day(4), amount: '40', note: `${T} ad` }, 201)
  let e = (await costs()).entries.find((x) => x.note === `${T} ad`)
  const before = await pages(`from=${day(30)}&to=${ids.today}`)
  await ok('PUT', `/adspend/product/${pid}/ads/${e.id}`, { version: e.version, amount: '٥٥', date: day(3) })
  let x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'ad 55')
  assert.equal(r2(x.row.adSpend - before.row.adSpend), 15)
  e = (await costs()).entries.find((y) => y.id === e.id)
  assert.deepEqual([e.amount, e.date], [55, day(3)])
  const stale = await http('PUT', `/adspend/product/${pid}/ads/${e.id}`, { version: before.pc.entries.find((y) => y.id === e.id).version, amount: '60' })
  assert.equal(stale.status, 409, 'two tabs')
  await ok('PUT', `/adspend/product/${pid}/ads/${e.id}`, { version: e.version, countsInCost: false })
  x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'ad test only')
  assert.equal(x.row.adSpend, r2(before.row.adSpend - 40), 'a test-only entry is not counted (the 55 is gone, the 40 before it too)')
  e = (await costs()).entries.find((y) => y.id === e.id)
  await ok('PUT', `/adspend/product/${pid}/ads/${e.id}`, { version: e.version, countsInCost: true, product: String(other._id) })
  assert.equal((await costs()).entries.find((y) => y.id === e.id), undefined, 'moved to the other product')
  const otherCosts = await get(`/adspend/product/${other._id}?from=${day(30)}&to=${ids.today}`)
  assert.ok(otherCosts.entries.some((y) => y.id === e.id))
  // the Ads & costs page: edit with a version, delete, Undo once (general route)
  const list = await get('/adspend')
  const it = list.find((y) => String(y._id) === e.id)
  const v = new Date(it.updatedAt).toISOString()
  await ok('PUT', `/adspend/${e.id}`, { version: v, note: `${T} ad (edited on Ads & costs)` })
  assert.equal((await http('PUT', `/adspend/${e.id}`, { version: v, note: 'tab B' })).status, 409)
  await ok('DELETE', `/adspend/${e.id}`)
  await ok('POST', `/adspend/${e.id}/restore`)
  assert.equal((await http('POST', `/adspend/${e.id}/restore`)).status, 404, 'restored once')
  const hist = await get(`/adspend/${e.id}/history`)
  for (const a of ['adspend.edit', 'adspend.delete', 'adspend.restore']) assert.ok(hist.items.some((l) => l.action === a), a)
  // a manual total: set, then edited (the adjustment follows), then a stale version is refused
  await ok('POST', `/adspend/product/${pid}/manual-total`, { type: 'ads', from: day(30), to: ids.today, total: '100', reason: `${T} invoice` })
  let m = (await costs()).entries.find((y) => y.source === 'manual-total')
  assert.equal(m.total, 100)
  const calc = m.calculated
  await ok('PUT', `/adspend/product/${pid}/manual-total/${m.id}`, { version: m.version, total: '150', reason: `${T} invoice corrected` })
  const m2 = (await costs()).entries.find((y) => y.id === m.id)
  assert.deepEqual([m2.total, m2.amount, m2.reason], [150, r2(150 - calc), `${T} invoice corrected`])
  assert.equal((await http('PUT', `/adspend/product/${pid}/manual-total/${m.id}`, { version: m.version, total: '1' })).status, 409)
  x = await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'manual total edited')
  m = m2
})

test('11) delivery costs: the settings and one order\'s cost are checked and logged (old and new)', opts, async () => {
  const s0 = ids.settings || {}
  const cur = Number(s0.deliveryCostPerOrder) || 0
  await ok('PUT', '/settings', { deliveryCostPerOrder: String(cur + 1.5) })
  const h = await get('/settings/cost-history')
  const last = h.items[0]
  assert.equal(last.action, 'settings.costs')
  assert.deepEqual([last.details.old.deliveryCostPerOrder, last.details.new.deliveryCostPerOrder, last.by], [cur, cur + 1.5, `${T} Admin`])
  assert.equal((await http('PUT', '/settings', { deliveryCostPerOrder: '-1' })).status, 400)
  assert.equal((await http('PUT', '/settings', { failedDeliveryCost: 'abc' })).status, 400)
  await ok('PUT', '/settings', { deliveryCostPerOrder: cur })
  await sameEverywhere(`from=${day(30)}&to=${ids.today}`, 'delivery cost back')
  const oid = String(ids.orders[0])
  await ok('PATCH', `/orders/${oid}/costs`, { shippingCost: '١٢٫٥' })
  const log = await M.Audit.findOne({ action: 'order.shippingCost', 'details.ref': oid }).lean()
  assert.deepEqual([log.details.old.shippingCost, log.details.new.shippingCost], [0, 12.5])
  assert.equal((await http('PATCH', `/orders/${oid}/costs`, { shippingCost: -3 })).status, 400)
})
