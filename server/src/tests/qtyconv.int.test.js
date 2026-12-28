// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 9:
//   Part 1: the anti-spam quantity limit never blocks your own packs / bundles (server side, tampered requests too)
//   Part 2: the conversion rate (delivered) counts delivered WhatsApp / manual orders (one definition on every screen and the Excel file)
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database. Every record is named TEST_R9 and removed at the end (listed first).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import ExcelJS from 'exceljs'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R9'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, models, qToday, clearCache
const ids = {}
let ipN = 1
const ip = () => `10.99.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`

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
let phoneN = 0
const customer = () => ({ name: `${T} Customer`, phone: `+9745515${String(1000 + phoneN++).padStart(4, '0')}`, zone: '55', street: '12', building: '7', area: 'Doha', areaKey: 'al-sadd' })
const shop = (items) => http('POST', '/orders', { customer: customer(), items }, { auth: false })
const manual = (items, extra = {}) => http('POST', '/manual-orders', { customer: customer(), items, ...extra })
const line = (id, qty, extra = {}) => ({ productId: String(id), qty, ...extra })

// the sample days (far in the past, so real test data does not mix in; every number is checked as a difference)
const D0 = '2024-03-04', D1 = '2024-03-05', D2 = '2024-03-06', D3 = '2024-03-07'
const at = (day, hm) => new Date(`${day}T${hm}:00+03:00`)

// an order placed at a given Qatar time (written straight to the database, as an older order would be)
async function placed(source, when, { status = 'new', deliveredAt, recovered, noSource } = {}) {
  const o = await models.Order.create({
    customer: { name: `${T} Customer`, phone: '+97455150000', zone: '55', street: '12', building: '7' },
    items: [{ product: ids.plain, name: `${T} Plain`, price: 5, qty: 1, cost: 2 }], subtotal: 5, deliveryFee: 0, total: 5, status, source,
  })
  const $set = { createdAt: when, updatedAt: when }
  if (deliveredAt) $set.deliveredAt = deliveredAt
  if (recovered) $set.recovered = { at: when, by: T }
  await models.Order.collection.updateOne({ _id: o._id }, { $set, ...(noSource ? { $unset: { source: 1 } } : {}) })
  clearCache() // written straight to the database (the API clears the numbers cache itself after every order change)
  return o._id
}
const visits = async (day, n, from = 0) => { await models.Visit.collection.insertMany(Array.from({ length: n }, (_, i) => ({
  day, visitorId: `${T}-v${from + i}`, pageViews: 1, products: i % 2 ? ['x'] : [], source: 'direct', device: 'mobile', createdAt: new Date(),
}))); clearCache() }
const conv = (q) => http('GET', `/insights/conversion?${q}`)

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  ;({ qToday } = await import('../utils/dateRange.js'))
  ;({ clearChartsCache: clearCache } = await import('../modules/analytics/charts.js'))
  models = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    Visit: (await import('../modules/stats/stats.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
  }
  await Promise.all(Object.values(models).map((m) => m.init().catch(() => {})))
  const app = express()
  app.set('trust proxy', 1)
  app.use(express.json())
  app.use('/api/v1', routes)
  app.use(notFound)
  app.use(errorHandler)
  server = app.listen(0)
  base = `http://127.0.0.1:${server.address().port}`
  const admin = await models.Admin.create({ name: `${T} Admin`, email: `${T.toLowerCase()}@example.com`, password: 'x'.repeat(60), role: 'owner' })
  ids.admin = admin._id
  token = jwt.sign({ id: admin._id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })
  ids.settingsExisted = !!(await models.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await models.Settings.findOne({ key: 'main' }).lean()
  // limit 10; NO maxBundlesPerPack (an older settings document): the default 3 applies
  await models.Settings.updateOne({ key: 'main' }, { $set: { deliveryFee: 15, freeDeliveryThreshold: 0, maxPerOrder: 10, holdFlagged: false }, $unset: { maxBundlesPerPack: 1 } }, { upsert: true })
  const mk = (o) => models.Product.create({ isActive: true, stock: 1000, ...o })
  ids.packs = (await mk({ name: { en: `${T} Packs` }, slug: 'test-r9-packs', price: 10, packs: [{ qty: 10, price: 90 }, { qty: 12, price: 100 }] }))._id
  ids.plain = (await mk({ name: { en: `${T} Plain` }, slug: 'test-r9-plain', price: 5 }))._id
  ids.option = (await mk({ name: { en: `${T} Option` }, slug: 'test-r9-option', price: 10, variants: [
    { name: 'Red', price: 20, stock: 500, packs: [{ qty: 12, price: 200 }] }, { name: 'Blue', stock: 500 },
  ] }))._id
  ids.bundle = (await mk({ name: { en: `${T} Bundle` }, slug: 'test-r9-bundle', price: 90, bundleOnly: true, packs: [{ qty: 10, price: 90 }, { qty: 20, price: 160 }] }))._id
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const list = {
    orders: await models.Order.find({ 'customer.name': new RegExp(`^${T}`) }).select('orderNumber').lean(),
    products: await models.Product.find({ 'name.en': new RegExp(`^${T}`) }).select('slug').lean(),
    visits: await models.Visit.countDocuments({ visitorId: new RegExp(`^${T}`) }),
    ads: await models.AdSpend.countDocuments({ note: T }),
  }
  console.log(`[cleanup] ${T} records: ${list.orders.length} orders (${list.orders.map((o) => o.orderNumber).join(', ')}), ${list.products.length} products (${list.products.map((p) => p.slug).join(', ')}), ${list.visits} visits, ${list.ads} ad spend entries, 1 admin`)
  await models.Order.deleteMany({ _id: { $in: list.orders.map((x) => x._id) } })
  await models.Product.deleteMany({ _id: { $in: list.products.map((x) => x._id) } })
  await models.Visit.deleteMany({ visitorId: new RegExp(`^${T}`) })
  await models.AdSpend.deleteMany({ note: T })
  await models.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await models.Settings.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await models.Settings.deleteOne({ key: 'main' })
  await mongoose.disconnect()
})

// ======================= PART 1: the quantity limit and your packs =======================
test('limit 10: loose 10 accepted, 11 refused with the polite message', opts, async () => {
  let r = await shop([line(ids.plain, 10)])
  assert.equal(r.status, 201, JSON.stringify(r.data))
  r = await shop([line(ids.plain, 11)])
  assert.equal(r.status, 400)
  assert.match(r.data.message, /at most 10 pieces .* contact us on WhatsApp/)
  assert.match(r.data.messageAr || '', /واتساب/)
})

test('your packs are always allowed: 10-pack, 12-pack, two and three 12-packs; the 4th refused', opts, async () => {
  for (const q of [10, 12, 24, 36]) {
    const r = await shop([line(ids.packs, q)])
    assert.equal(r.status, 201, `${q}: ${JSON.stringify(r.data)}`)
  }
  const o = await models.Order.findOne({ 'customer.name': `${T} Customer`, 'items.product': ids.packs, 'items.qty': 12 }).lean()
  assert.equal(o.subtotal, 100) // the 12-pack price, recalculated by the server
  const r = await shop([line(ids.packs, 48)])
  assert.equal(r.status, 400)
  assert.match(r.data.message, /at most 3 of the same bundle/)
})

test('a pack above the limit plus loose pieces is refused (also split over two cart lines)', opts, async () => {
  for (const items of [[line(ids.packs, 13)], [line(ids.packs, 25)], [line(ids.packs, 12), line(ids.packs, 1)]]) {
    const r = await shop(items)
    assert.equal(r.status, 400, JSON.stringify(items))
    assert.match(r.data.message, /at most 10 pieces/)
  }
})

test('an option with its own bundles: Red 12-pack accepted; Red 12-pack + 1 Blue refused', opts, async () => {
  let r = await shop([line(ids.option, 12, { variantName: 'Red' })])
  assert.equal(r.status, 201, JSON.stringify(r.data))
  r = await shop([line(ids.option, 12, { variantName: 'Red' }), line(ids.option, 1, { variantName: 'Blue' })])
  assert.equal(r.status, 400)
  r = await shop([line(ids.option, 12, { variantName: 'Blue' })]) // Blue has no 12-pack (product packs: none)
  assert.equal(r.status, 400)
})

test('bundle-only product: 3 bundles of 20 accepted (60 pieces), 4 refused; fake bundle refused', opts, async () => {
  let r = await shop([line(ids.bundle, 3, { bundle: 20 })])
  assert.equal(r.status, 201, JSON.stringify(r.data))
  r = await shop([line(ids.bundle, 4, { bundle: 20 })])
  assert.equal(r.status, 400)
  assert.match(r.data.message, /at most 3 of the same bundle/)
  r = await shop([line(ids.bundle, 1, { bundle: 7 })]) // no such bundle
  assert.equal(r.status, 400)
  r = await shop([line(ids.bundle, 100, { bundle: 20 })])
  assert.equal(r.status, 400)
  r = await shop([line(ids.packs, 1, { bundle: 12 })]) // a "bundle" sent for a normal product
  assert.equal(r.status, 400)
})

test('tampered quantities are refused (strings, arrays, objects, negative, huge, decimals)', opts, async () => {
  for (const qty of ['11', '12', [12], { $gt: 0 }, -1, 0, 1e6, 12.5, null]) {
    const r = await shop([{ productId: String(ids.packs), qty }])
    assert.equal(r.status, 400, `qty ${JSON.stringify(qty)}`)
  }
  const r = await shop([{ productId: { $ne: null }, qty: 12 }])
  assert.equal(r.status, 400)
})

test('the product\'s own bundle limit, and the store setting when set', opts, async () => {
  await models.Product.updateOne({ _id: ids.packs }, { $set: { maxBundles: 1 } })
  try {
    let r = await shop([line(ids.packs, 24)])
    assert.equal(r.status, 400)
    assert.match(r.data.message, /at most 1 of the same bundle/)
    r = await shop([line(ids.packs, 12)])
    assert.equal(r.status, 201)
  } finally { await models.Product.updateOne({ _id: ids.packs }, { $unset: { maxBundles: 1 } }) }
  await models.Settings.updateOne({ key: 'main' }, { $set: { maxBundlesPerPack: 4 } })
  try {
    const r = await shop([line(ids.packs, 48)])
    assert.equal(r.status, 201, JSON.stringify(r.data))
  } finally { await models.Settings.updateOne({ key: 'main' }, { $unset: { maxBundlesPerPack: 1 } }) }
})

test('settings and product forms: strict values only', opts, async () => {
  let r = await http('PUT', `/products/${ids.plain}`, { maxBundles: '3' })
  assert.equal(r.status, 400)
  r = await http('PUT', `/products/${ids.plain}`, { maxBundles: 21 })
  assert.equal(r.status, 400)
  r = await http('PUT', `/products/${ids.plain}`, { maxBundles: 2 })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.maxBundles, 2)
  r = await http('PUT', `/products/${ids.plain}`, { maxBundles: null })
  assert.equal(r.status, 200)
  r = await http('PUT', '/settings', { maxBundlesPerPack: 0 })
  assert.equal(r.status, 400)
  r = await http('PUT', '/settings', { maxBundlesPerPack: 2.5 })
  assert.equal(r.status, 400)
  r = await http('GET', '/settings', undefined, { auth: false })
  assert.equal(r.data.maxBundlesPerPack, 3) // not set: the default shown to the shop
})

test('admin Register / Edit an order: not limited by the spam limit, only by 1000', opts, async () => {
  let r = await manual([line(ids.plain, 50)], { source: 'whatsapp' })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  assert.equal(r.data.total, 50 * 5 + 15) // the shared price function (5 each) + delivery
  const id = r.data.id
  r = await manual([line(ids.plain, 1001)])
  assert.equal(r.status, 400)
  r = await manual([line(ids.plain, '5')])
  assert.equal(r.status, 400)
  r = await http('PUT', `/manual-orders/${id}`, { version: 0, customer: customer(), items: [line(ids.plain, 60)] })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal((await models.Order.findById(id).lean()).items[0].qty, 60)
  r = await http('PUT', `/manual-orders/${id}`, { version: 1, customer: customer(), items: [line(ids.plain, 1001)] })
  assert.equal(r.status, 400)
})

test('a storefront order is always a website order (a "source" sent by the browser is ignored)', opts, async () => {
  const r = await http('POST', '/orders', { customer: customer(), items: [line(ids.plain, 1)], source: 'whatsapp' }, { auth: false })
  assert.equal(r.status, 201)
  const o = await models.Order.findOne({ orderNumber: r.data.orderNumber }).lean()
  assert.equal(o.source, 'website')
})

// ======================= PART 2: the conversion rate =======================
test('sample days: setup (visits, website / manual / recovered / cancelled orders)', opts, async () => {
  ids.base = {}
  for (const q of [`from=${D1}&to=${D1}`, `from=${D2}&to=${D2}`, `from=${D3}&to=${D3}`, `from=${D0}&to=${D3}`]) ids.base[q] = (await conv(q)).data
  console.log('[baseline before the sample data]', Object.entries(ids.base).map(([q, d]) => `${q}: ${d.all} orders / ${d.visitors} visitors`).join(' | '))
  await visits(D1, 10, 0)
  await visits(D3, 2, 100)
  ids.w1 = await placed('website', at(D1, '10:00'), { status: 'delivered', deliveredAt: at(addDay(D1, 7), '12:00') }) // delivered next week
  // the conversion rate counts DELIVERED orders only (Round 13): the sample orders are delivered
  const DL = { status: 'delivered', deliveredAt: at(addDay(D3, 9), '12:00') }
  ids.w2 = await placed('website', at(D1, '11:00'), DL)
  ids.c1 = await placed('website', at(D1, '12:00'), { status: 'cancelled' }) // not counted
  ids.m1 = await placed('whatsapp', at(D1, '23:59'), DL) // 23:59 Qatar: D1
  ids.m2 = await placed('phone', at(D2, '00:01'), DL) // 00:01 Qatar: D2
  for (let i = 0; i < 3; i++) await placed('whatsapp', at(D3, '09:00'), DL)
  ids.r1 = await placed('recovered', at(D3, '10:00'), { ...DL, recovered: true })
})
function addDay(k, n) { const d = new Date(`${k}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const diff = (now, before) => ({ visitors: now.visitors - before.visitors, all: now.all - before.all, website: now.bySource.website - before.bySource.website })

test('D1: 10 visitors, 2 website + 1 WhatsApp (23:59), 1 cancelled: 30% (website only 20%)', opts, async () => {
  const q = `from=${D1}&to=${D1}`
  const r = await conv(q)
  assert.equal(r.status, 200)
  const d = diff(r.data, ids.base[q])
  assert.deepEqual(d, { visitors: 10, all: 3, website: 2 })
  console.log(`[D1 shown] rate ${r.data.rate}% · website only ${r.data.websiteRate}% · ${JSON.stringify(r.data.breakdown)}`)
  if (!ids.base[q].all && !ids.base[q].visitors) {
    assert.equal(r.data.rate, 30)
    assert.equal(r.data.websiteRate, 20)
    assert.deepEqual(r.data.breakdown, { website: 2, manual: 1, recovered: 0 })
  }
  // switch off: the old (website only) number
  const w = await conv(`${q}&sources=website`)
  assert.equal(w.data.orders - ids.base[q].bySource.website, 2)
  if (!ids.base[q].all && !ids.base[q].visitors) assert.equal(w.data.rate, 20)
})

test('D2: the 00:01 order lands on D2; no visitors = n/a (never NaN / infinity)', opts, async () => {
  const q = `from=${D2}&to=${D2}`
  const r = await conv(q)
  assert.equal(r.data.all - ids.base[q].all, 1)
  if (!ids.base[q].visitors) assert.equal(r.data.rate, null)
})

test('D3: 2 visitors, 3 WhatsApp + 1 recovered (counted once): 200% (shown 100%+)', opts, async () => {
  const q = `from=${D3}&to=${D3}`
  const r = await conv(q)
  assert.equal(r.data.all - ids.base[q].all, 4)
  assert.equal(r.data.bySource.recovered - ids.base[q].bySource.recovered, 1)
  if (!ids.base[q].all && !ids.base[q].visitors) assert.equal(r.data.rate, 200)
})

test('week / custom range and compare (previous period, same period last month) use the same rule', opts, async () => {
  const q = `from=${D0}&to=${D3}`
  const r = await conv(q)
  assert.equal(r.data.visitors - ids.base[q].visitors, 12) // unique visitors over the range
  assert.equal(r.data.all - ids.base[q].all, 8)
  const clean = !ids.base[q].all && !ids.base[q].visitors
  if (clean) assert.equal(r.data.rate, 66.7)
  const p = await conv(`from=${D2}&to=${D3}&compare=previous`) // previous = D0..D1
  assert.equal(p.data.range.prev.from, D0)
  if (clean) assert.equal(p.data.previous.rate, 30)
  const m = await conv(`from=${D1}&to=${D1}&compare=lastMonth`)
  assert.equal(m.data.range.prev.from, '2024-02-05')
  assert.ok(m.data.previous)
  const month = await conv('from=2024-03-01&to=2024-03-31')
  assert.ok(month.data.all >= 8)
})

test('the same value on Dashboard, Insights, Visitors, Business health, Reports and the Excel export', opts, async () => {
  const q = `from=${D0}&to=${D3}`
  const one = (await conv(q)).data.allRate
  const [charts, funnel, vis, health, rep] = await Promise.all([
    http('GET', `/analytics/charts?${q}`), http('GET', `/insights/funnel?${q}`), http('GET', `/stats/visitors?${q}`),
    http('GET', `/business-health?${q}`), http('GET', `/reports/profit?${q}`),
  ])
  for (const x of [charts, funnel, vis, health, rep]) assert.equal(x.status, 200, JSON.stringify(x.data).slice(0, 200))
  assert.equal(charts.data.conversion.rate, one)
  assert.equal(funnel.data.conversion.rate, one)
  assert.equal(vis.data.totals.conversion, one)
  assert.equal(health.data.conversion.rate, one)
  assert.equal(rep.data.conversion.current.allRate, one)
  // the funnel has its manual branch; the website funnel keeps its own numbers
  assert.equal(funnel.data.branch[0].step, 'WhatsApp / manual orders delivered')
  assert.ok(funnel.data.branch[0].n >= 5)
  // the Excel file shows the same number and the definition label
  const x = await http('GET', `/reports/profit.xlsx?${q}`, undefined, { raw: true })
  assert.equal(x.status, 200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(x.buf)
  const cells = []
  wb.getWorksheet('Summary').eachRow((row) => cells.push(row.values.slice(1).map(String)))
  const rateRow = cells.find((c) => c[0] === 'Conversion rate (delivered), all sources')
  assert.ok(rateRow, 'conversion row in the Summary sheet')
  assert.ok(rateRow[1].startsWith(one === null ? 'n/a' : `${one}%`), rateRow[1])
  assert.ok(cells.some((c) => /^Conversion rate \(delivered\) = delivered orders/.test(c[0])))
  assert.ok(cells.some((c) => c[0] === 'Orders not delivered yet (not counted), all sources'))
})

test('cost per order (Ads and costs) already counts every source: 30 spent, 1 website + 1 WhatsApp delivered = 15', opts, async () => {
  await models.AdSpend.create({ startDate: at(D1, '00:00'), days: 1, amount: 30, product: ids.option, note: T })
  for (const src of ['website', 'whatsapp']) {
    const o = await placed(src, at(D1, '09:00'), { status: 'delivered', deliveredAt: at(D1, '18:00') })
    await models.Order.collection.updateOne({ _id: o }, { $set: { items: [{ product: ids.option, name: `${T} Option`, variantName: 'Blue', price: 10, qty: 1, cost: 4 }] } })
  }
  clearCache()
  const r = await http('GET', `/adspend/by-product?from=${D1}&to=${D1}`)
  const row = r.data.rows.find((x) => x.id === String(ids.option))
  assert.equal(row.orders, 2)
  assert.equal(row.adPerOrder, 15)
})

test('registering, editing and cancelling a manual order changes the rate at once (no stale cache)', opts, async () => {
  const q = `from=${qToday()}&to=${qToday()}`
  const b0 = (await conv(q)).data
  const before = b0.all
  let r = await manual([line(ids.plain, 2)], { source: 'instagram' })
  assert.equal(r.status, 201)
  const id = r.data.id
  // a new order is not delivered yet: not in the rate, in the grey hint
  let c = (await conv(q)).data
  assert.equal(c.all, before)
  assert.equal(c.notDeliveredAll, b0.notDeliveredAll + 1)
  r = await http('PUT', `/manual-orders/${id}`, { version: 0, customer: customer(), items: [line(ids.plain, 3)] })
  assert.equal(r.status, 200)
  assert.equal((await conv(q)).data.notDeliveredAll, b0.notDeliveredAll + 1) // still one order
  r = await http('PATCH', `/orders/${id}/status`, { status: 'delivered' })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  c = (await conv(q)).data
  assert.equal(c.all, before + 1) // delivered: counted at once (no stale cache)
  assert.equal(c.notDeliveredAll, b0.notDeliveredAll)
  assert.equal((await http('GET', `/analytics/charts?${q}`)).data.conversion.breakdown.manual >= 1, true)
  r = await http('PATCH', `/orders/${id}/status`, { status: 'cancelled' })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  c = (await conv(q)).data
  assert.equal(c.all, before) // cancelled: no longer counted, not in the hint
  assert.equal(c.notDeliveredAll, b0.notDeliveredAll)
})

test('older orders without a source count as website; reading never rewrites them', opts, async () => {
  const q = `from=${D2}&to=${D2}`
  const b = (await conv(q)).data
  const id = await placed('website', at(D2, '15:00'), { noSource: true, status: 'delivered', deliveredAt: at(D2, '18:00') })
  const raw = await models.Order.collection.findOne({ _id: id })
  assert.equal(raw.source, undefined)
  const r = (await conv(q)).data
  assert.equal(r.bySource.website, b.bySource.website + 1)
  await Promise.all([http('GET', `/insights/funnel?${q}`), http('GET', `/business-health?${q}`), http('GET', `/stats/visitors?${q}`)])
  const after = await models.Order.collection.findOne({ _id: id })
  assert.deepEqual(after, raw)
})

test('strict parameters: sources and range', opts, async () => {
  for (const q of ['sources=nope', 'sources=website,$where', 'sources[]=website', 'from=2024-02-30&to=2024-03-01', 'evil=1', 'from=2024-03-01']) {
    const r = await conv(q)
    assert.equal(r.status, 400, q)
  }
  const r = await http('GET', `/insights/conversion?from=${D1}&to=${D1}`, undefined, { auth: false })
  assert.equal(r.status, 401)
})
