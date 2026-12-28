// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 16:
//   - Dashboard widget choice per admin (GET / PUT /auth/prefs): saved, strict input
//   - Orders filters: several values per filter (OR inside, AND between), "contains all products", csv and repeated
//     params, unknown values = 400, old single-value links, pagination totals, the Excel export with the same filter;
//     unfinished orders: several contact results
//   - All time: all=1 lifts the 366-day limit, compare off; /analytics/first-day
//   - Product costs: purchase edit + log, ad spend add (range split to the cent) / edit / delete (trash) / restore,
//     double submit refused, "Set total manually" (adjustment, replace, undo), validation, admin only, and every page
//     agreeing (batch, Reports)
//   - the batch tracker worked example through the API (5 / 6 / 7 delivered, ads 30, a return)
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> node --test src/tests/round16.int.test.js
// Refuses any other database. Every record is named TEST_R16 and removed at the end (listed first); other data stays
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
const T = 'TEST_R16'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, M, qToday, addDays
const ids = { orders: [], leads: [] }
let ipN = 1
const ip = () => `10.116.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')

async function http(method, path, body, { auth = true } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const buf = Buffer.from(await res.arrayBuffer())
  let data = null
  if ((res.headers.get('content-type') || '').includes('json')) data = JSON.parse(buf.toString('utf8') || 'null')
  else data = buf
  return { status: res.status, data }
}
const get = (p) => http('GET', p)

// an order written straight to the database (status / source / when as given)
async function order(items, { status = 'new', source = 'website', when = new Date(), name = `${T} Customer` } = {}) {
  const total = items.reduce((s, i) => s + i.price * i.qty, 0)
  const o = await M.Order.create({
    customer: { name, phone: '+97455160000', zone: '55', street: '12', building: '7' },
    items: items.map((i) => ({ product: i.p, name: `${T} item`, price: i.price, qty: i.qty, cost: 0 })),
    subtotal: total, deliveryFee: 0, total, status, source,
  })
  await M.Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: when, updatedAt: when, ...(status === 'delivered' ? { deliveredAt: when } : {}) } })
  ids.orders.push(o._id)
  return String(o._id)
}
const product = async (slug, extra = {}) => {
  const p = await M.Product.create({ name: { en: `${T} ${slug}`, ar: 'اختبار' }, slug: `test-r16-${slug}`, price: 20, costPrice: 10, stock: 0, isActive: true, images: [{ url: 'https://example.com/r16.jpg' }], ...extra })
  return String(p._id)
}

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  ;({ qToday, addDays } = await import('../utils/dateRange.js'))
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
    Trash: (await import('../modules/adspend/adspendTrash.model.js')).default,
    Audit: (await import('../modules/system/audit.model.js')).default,
    Lead: (await import('../modules/leads/lead.model.js')).default,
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
  ids.oldAdmins = hash(await M.Admin.collection.find({ email: { $ne: `${T.toLowerCase()}@example.com` } }).sort({ _id: 1 }).toArray())
  ids.settingsExisted = !!(await M.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await M.Settings.collection.findOne({ key: 'main' })
  await M.Settings.updateOne({ key: 'main' }, { $set: { deliveryCostPerOrder: 0, failedDeliveryCost: 0 } }, { upsert: true })
  ids.X = await product('x'); ids.Y = await product('y'); ids.Z = await product('z')
  ids.B = await product('batch', { unitsPurchased: 10 }) // the worked example: 10 pieces at QAR 10, price QAR 20
  ids.C = await product('costs', { unitsPurchased: 50, price: 30, costPrice: 12 })
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const pids = [ids.X, ids.Y, ids.Z, ids.B, ids.C].filter(Boolean).map((x) => new mongoose.Types.ObjectId(x))
  const orders = await M.Order.find({ _id: { $in: ids.orders } }).select('orderNumber').lean()
  const ads = await M.AdSpend.countDocuments({ product: { $in: pids } })
  const trash = await M.Trash.countDocuments({ product: { $in: pids } })
  const audit = await M.Audit.countDocuments({ $or: [{ product: { $in: pids } }, { by: `${T} Admin` }] })
  console.log(`[cleanup] ${T} records: ${orders.length} orders (${orders.map((o) => o.orderNumber).join(', ')}), ${pids.length} products (test-r16-*), ${ads} ad spend entries, ${trash} trash entries, ${audit} audit entries, ${ids.leads.length} leads, 1 admin`)
  await M.Order.deleteMany({ _id: { $in: ids.orders } })
  await M.AdSpend.deleteMany({ product: { $in: pids } })
  await M.Trash.deleteMany({ product: { $in: pids } })
  await M.Audit.deleteMany({ $or: [{ product: { $in: pids } }, { by: `${T} Admin` }] })
  await M.Lead.deleteMany({ _id: { $in: ids.leads } })
  await M.Product.deleteMany({ _id: { $in: pids } })
  await M.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await M.Settings.collection.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await M.Settings.deleteOne({ key: 'main' })
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'products back as before')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'orders back as before')
  assert.equal(hash(await M.AdSpend.collection.find({}).sort({ _id: 1 }).toArray()), ids.oldAds, 'ad spend back as before')
  assert.equal(hash(await M.Admin.collection.find({ email: { $ne: `${T.toLowerCase()}@example.com` } }).sort({ _id: 1 }).toArray()), ids.oldAdmins, 'other admins untouched')
  await mongoose.disconnect()
})

// ---------------------------------------------------------------- Part 1
test('Dashboard widgets: saved per admin, strict input', opts, async () => {
  assert.deepEqual((await get('/auth/prefs')).data.widgets, {})
  const put = await http('PUT', '/auth/prefs', { widgets: { kpis: false, batchProfit: true } })
  assert.equal(put.status, 200)
  const back = await get('/auth/prefs')
  assert.deepEqual(back.data.widgets, { kpis: false, batchProfit: true })
  assert.ok(back.data.updatedAt)
  for (const bad of [{ widgets: { kpis: 'no' } }, { widgets: { 'bad id!': true } }, { widgets: [] }, { widgets: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`w${i}`, true])) }]) {
    assert.equal((await http('PUT', '/auth/prefs', bad)).status, 400, JSON.stringify(bad).slice(0, 60))
  }
  assert.equal((await http('GET', '/auth/prefs', undefined, { auth: false })).status, 401)
})

// ---------------------------------------------------------------- Part 2
test('Orders: several values per filter, OR inside, AND between, all products, old links, export', opts, async () => {
  const { X, Y, Z } = ids
  const o = {
    dY: await order([{ p: Y, price: 20, qty: 1 }], { status: 'delivered' }),
    nZ: await order([{ p: Z, price: 20, qty: 1 }], { status: 'new', source: 'whatsapp' }),
    nX: await order([{ p: X, price: 20, qty: 1 }], { status: 'new' }),
    dX: await order([{ p: X, price: 20, qty: 1 }], { status: 'delivered' }),
    cY: await order([{ p: Y, price: 20, qty: 1 }], { status: 'cancelled' }),
    nYZ: await order([{ p: Y, price: 20, qty: 1 }, { p: Z, price: 20, qty: 1 }], { status: 'new', source: 'instagram' }),
  }
  const list = async (qs) => {
    const r = await get(`/orders?q=${T}&limit=50&${qs}`)
    assert.equal(r.status, 200, qs)
    return { ids: r.data.items.map((x) => x._id).sort(), total: r.data.total }
  }
  const want = (...k) => k.map((x) => o[x]).sort()
  // delivered + new orders of product Y or Z
  assert.deepEqual((await list(`status=delivered,new&product=${Y},${Z}`)).ids, want('dY', 'nZ', 'nYZ'))
  // the same with repeated params
  assert.deepEqual((await list(`status=delivered&status=new&product=${Y}&product=${Z}`)).ids, want('dY', 'nZ', 'nYZ'))
  // must contain ALL chosen products
  assert.deepEqual((await list(`product=${Y},${Z}&productMode=all`)).ids, want('nYZ'))
  // old single-value links
  assert.deepEqual((await list('status=new')).ids, want('nZ', 'nX', 'nYZ'))
  assert.deepEqual((await list(`product=${X}`)).ids, want('nX', 'dX'))
  // sources: manual = every manual source; several values
  assert.deepEqual((await list('source=manual')).ids, want('nZ', 'nYZ'))
  assert.deepEqual((await list('source=website,whatsapp&status=new')).ids, want('nZ', 'nX'))
  // pagination keeps the total
  const p1 = await get(`/orders?q=${T}&limit=2&page=1&status=new,delivered,cancelled`)
  assert.equal(p1.data.total, 6); assert.equal(p1.data.items.length, 2); assert.equal(p1.data.pages, 3)
  // unknown values: a clear 400 (never a query from raw input)
  for (const bad of ['status=new,shipped', 'product=abc', `product=${Y},{"$ne":1}`, 'source=email', 'productMode=some', 'reason=lost', 'from=yesterday']) {
    const r = await get(`/orders?${bad}`)
    assert.equal(r.status, 400, bad); assert.ok(r.data.message, bad)
  }
  // the Excel export with the same filter has the same orders
  const x = await get(`/exports/orders.xlsx?search=${T}&status=delivered,new&product=${Y},${Z}`)
  assert.equal(x.status, 200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(x.data)
  const rows = wb.worksheets[0].rowCount - 3 // minus the header, the empty row and the TOTAL TO COLLECT row
  assert.equal(rows, 3, 'export rows = list rows')
  // product options (counts under the other filters) accept the multi filters too
  assert.equal((await get(`/orders/product-options?status=delivered,new&q=${T}`)).status, 200)
})

test('Unfinished orders: several contact results, unknown = 400', opts, async () => {
  assert.equal((await get('/leads?status=all&outcome=none,agreed')).status, 200)
  assert.equal((await get('/leads?status=all&outcome=none&outcome=agreed&q=x')).status, 200)
  assert.equal((await get('/leads?status=all&outcome=maybe')).status, 400)
})

// ---------------------------------------------------------------- Part 3
test('All time: all=1 lifts the 366-day limit with compare off; first day per kind', opts, async () => {
  const today = qToday()
  const from = addDays(today, -800)
  assert.equal((await get(`/analytics?from=${from}&to=${today}`)).status, 400)
  const r = await get(`/analytics?from=${from}&to=${today}&all=1&compare=previous`)
  assert.equal(r.status, 200)
  for (const p of [`/analytics/charts?from=${from}&to=${today}&all=1`, `/reports/profit?from=${from}&to=${today}&all=1`, `/adspend/by-product?from=${from}&to=${today}&all=1`,
    `/business-health?from=${from}&to=${today}&all=1`, `/insights/delivery?from=${from}&to=${today}&all=1`, `/orders/by-ad?from=${from}&to=${today}&all=1`,
    `/insights/conversion?from=${from}&to=${today}&all=1`, `/insights/pieces-by-variant?from=${from}&to=${today}&all=1`, `/reports/by-area?from=${from}&to=${today}&all=1`,
    `/stats/visitors?from=${from}&to=${today}&all=1`, `/insights/stock?from=${from}&to=${today}&all=1`, `/analytics/best-seller?from=${from}&to=${today}&all=1`]) {
    const x = await get(p)
    assert.equal(x.status, 200, p)
  }
  const f = await get('/analytics/first-day')
  assert.equal(f.status, 200)
  assert.ok(f.data.orders && f.data.orders <= today)
  assert.equal(f.data.today, today)
})

// ---------------------------------------------------------------- Part 5: the worked example through the API
test('batch tracker: the worked example (5 / 6 / 7 delivered, ads 30, a return)', opts, async () => {
  const B = ids.B
  const row = async () => (await get('/analytics/batch')).data.rows.find((r) => r.id === B)
  const deliver = () => order([{ p: B, price: 20, qty: 1 }], { status: 'delivered' })
  for (let i = 0; i < 5; i++) await deliver()
  let r = await row()
  assert.equal(r.baseCostTotal, 100); assert.equal(r.tracker.profit, 0); assert.equal(r.tracker.recoveredPct, 100); assert.equal(r.tracker.status, 'reached')
  await deliver()
  r = await row()
  assert.equal(r.fullProfit, 20); assert.equal(r.tracker.profitPerPiece, 2)
  // ads 30 through the product costs page
  assert.equal((await http('POST', `/adspend/product/${B}/ads`, { from: qToday(), amount: '30' })).status, 201)
  r = await row()
  assert.equal(r.fullCost, 130); assert.equal(r.tracker.profit, -10); assert.equal(r.tracker.profitPerPiece, -1)
  assert.equal(r.tracker.recoveredPct, 92.3); assert.equal(r.tracker.piecesToBreakEven, 1); assert.equal(r.tracker.status, 'recovering')
  const seventh = await deliver()
  r = await row()
  assert.equal(r.tracker.profit, 10); assert.equal(r.tracker.profitPerPiece, 1); assert.equal(r.tracker.status, 'reached'); assert.equal(r.tracker.breakEvenPiece, 7)
  // a new order is only "pending": shown apart, never counted
  await order([{ p: B, price: 20, qty: 2 }], { status: 'confirmed' })
  r = await row()
  assert.equal(r.tracker.pendingValue, 40); assert.equal(r.tracker.profit, 10)
  // a return after delivery lowers the revenue
  await M.Order.updateOne({ _id: seventh }, { $set: { status: 'returned' } })
  r = await row()
  assert.equal(r.tracker.profit, -10); assert.equal(r.tracker.piecesToBreakEven, 1)
  // the costs page and its history agree with the batch
  const page = await get(`/adspend/product/${B}`)
  assert.equal(page.data.batch.tracker.profit, -10)
  const h = await get(`/adspend/product/${B}/history`)
  assert.equal(h.status, 200); assert.equal(h.data.matches, true); assert.equal(h.data.points.at(-1).profit, -10)
})

// ---------------------------------------------------------------- Part 4
test('product costs: purchase, ad spend add / split / edit / delete / restore, log, double submit', opts, async () => {
  const P = ids.C
  const page = async () => (await get(`/adspend/product/${P}?deleted=1`)).data
  // purchase edit, logged with old and new values
  let r = await http('PATCH', `/adspend/product/${P}/purchase`, { unitCost: '12.50', units: '40', note: `${T} recount` })
  assert.equal(r.status, 200)
  assert.deepEqual(r.data.old, { unitCost: 12, units: 50, purchasedOn: '' })
  let d = await page()
  assert.equal(d.purchase.unitCost, 12.5); assert.equal(d.purchase.units, 40); assert.equal(d.batch.baseCostTotal, 500)
  assert.equal(d.log[0].action, 'cost.purchase'); assert.equal(d.log[0].details.new.units, 40); assert.equal(d.log[0].details.note, `${T} recount`)
  // validation
  for (const bad of [{ unitCost: '1.234' }, { unitCost: '-1' }, { units: '-3' }, { units: '2.5' }, { units: '99999999' }, { purchasedOn: '2999-01-01' }, { color: 'red' }, {}]) {
    assert.equal((await http('PATCH', `/adspend/product/${P}/purchase`, bad)).status, 400, JSON.stringify(bad))
  }
  // a range split evenly, to the cent: 100 over 3 days = 33.34 + 33.33 + 33.33
  const today = qToday()
  r = await http('POST', `/adspend/product/${P}/ads`, { from: addDays(today, -2), to: today, amount: '100' })
  assert.equal(r.status, 201)
  assert.deepEqual(r.data.entries.map((e) => e.amount).sort(), [33.33, 33.33, 33.34])
  // double click: the same add twice at once -> one saved, one refused
  const twice = await Promise.all([1, 2].map(() => http('POST', `/adspend/product/${P}/ads`, { from: today, amount: '7.5' })))
  assert.deepEqual(twice.map((x) => x.status).sort(), [201, 409])
  d = await page()
  assert.equal(d.entries.length, 4); assert.equal(d.batch.adSpendTotal, 107.5)
  for (const bad of [{ from: today, amount: '1.005' }, { from: today, amount: '-5' }, { from: today, amount: '0' }, { from: today, to: addDays(today, -1), amount: '5' }, { from: addDays(today, 1), amount: '5' }, { from: today, amount: '5', product: 'x' }]) {
    assert.equal((await http('POST', `/adspend/product/${P}/ads`, bad)).status, 400, JSON.stringify(bad))
  }
  // edit one entry (logged), then delete it (to the trash) and restore it
  const one = d.entries.find((e) => e.amount === 7.5)
  assert.equal((await http('PUT', `/adspend/product/${P}/ads/${one.id}`, { amount: '8', editNote: 'invoice' })).status, 200)
  d = await page()
  assert.equal(d.batch.adSpendTotal, 108)
  assert.equal(d.log[0].action, 'adspend.edit'); assert.equal(d.log[0].details.old.amount, 7.5); assert.equal(d.log[0].details.new.amount, 8)
  assert.equal((await http('DELETE', `/adspend/product/${P}/ads/${one.id}`, { note: 'duplicate' })).status, 200)
  d = await page()
  assert.equal(d.batch.adSpendTotal, 100); assert.equal(d.deleted.length, 1); assert.equal(d.deleted[0].id, one.id)
  assert.equal(await M.AdSpend.countDocuments({ _id: one.id }), 0)
  assert.equal(await M.Trash.countDocuments({ 'entry._id': new mongoose.Types.ObjectId(one.id) }), 1, 'kept in the trash, never lost')
  assert.equal((await http('POST', `/adspend/product/${P}/ads/${one.id}/restore`)).status, 200)
  d = await page()
  assert.equal(d.batch.adSpendTotal, 108); assert.equal(d.deleted.length, 0)
  assert.equal((await M.AdSpend.findById(one.id).lean()).amount, 8, 'restored with the same id and amount')
  // the old Ads & costs delete is reversible too now
  assert.equal((await http('DELETE', `/adspend/${one.id}`)).status, 200)
  assert.equal(await M.Trash.countDocuments({ 'entry._id': new mongoose.Types.ObjectId(one.id), restoredAt: null }), 1)
  assert.equal((await http('POST', `/adspend/product/${P}/ads/${one.id}/restore`)).status, 200)
  // admin only
  assert.equal((await http('GET', `/adspend/product/${P}`, undefined, { auth: false })).status, 401)
  assert.equal((await http('POST', `/adspend/product/${P}/ads`, { from: today, amount: '5' }, { auth: false })).status, 401)
})

test('product costs: set total manually (adjustment, replace, undo) and every page agrees', opts, async () => {
  const P = ids.C
  const batch = async () => (await get('/analytics/batch')).data.rows.find((r) => r.id === P)
  const before = await batch()
  // preview: calculated ad spend of the whole history
  const pv = await get(`/adspend/product/${P}/manual-total?type=ads`)
  assert.equal(pv.status, 200); assert.equal(pv.data.calculated, 108); assert.equal(pv.data.existing, null)
  // validation
  for (const bad of [{ type: 'ads', total: '150' }, { type: 'ads', total: '-1', reason: 'invoice' }, { type: 'ads', total: '1.111', reason: 'invoice' }, { type: 'tax', total: '1', reason: 'invoice' },
    { type: 'ads', total: '1', reason: 'invoice', from: '2026-05-02', to: '2026-05-01' }]) {
    assert.equal((await http('POST', `/adspend/product/${P}/manual-total`, bad)).status, 400, JSON.stringify(bad))
  }
  // the real total is 150: ONE adjustment entry of +42; the originals are untouched
  const originals = hash(await M.AdSpend.collection.find({ product: new mongoose.Types.ObjectId(P), source: { $ne: 'manual-total' } }).sort({ _id: 1 }).toArray())
  let r = await http('POST', `/adspend/product/${P}/manual-total`, { type: 'ads', total: '150', reason: 'Facebook invoice' })
  assert.equal(r.status, 200); assert.equal(r.data.adjustment, 42); assert.equal(r.data.replaced, false)
  let b = await batch()
  assert.equal(b.adSpendTotal, 150); assert.equal(b.fullCost, before.fullCost + 42); assert.equal(b.fullProfit, before.fullProfit - 42)
  // a new total for the same period REPLACES it (still one entry)
  r = await http('POST', `/adspend/product/${P}/manual-total`, { type: 'ads', total: '120', reason: 'corrected invoice' })
  assert.equal(r.data.adjustment, 12); assert.equal(r.data.replaced, true)
  assert.equal(await M.AdSpend.countDocuments({ product: new mongoose.Types.ObjectId(P), source: 'manual-total' }), 1)
  b = await batch()
  assert.equal(b.adSpendTotal, 120)
  assert.equal(hash(await M.AdSpend.collection.find({ product: new mongoose.Types.ObjectId(P), source: { $ne: 'manual-total' } }).sort({ _id: 1 }).toArray()), originals, 'original entries never touched')
  // a total below the calculated one: a negative adjustment, never a negative cost
  r = await http('POST', `/adspend/product/${P}/manual-total`, { type: 'ads', total: '100', reason: 'refund' })
  assert.equal(r.data.adjustment, -8)
  assert.equal((await batch()).adSpendTotal, 100)
  // base cost correction (500 -> 520): counted in the full cost by the same functions
  r = await http('POST', `/adspend/product/${P}/manual-total`, { type: 'base', total: '520', reason: 'shipping of the stock' })
  assert.equal(r.data.calculated, 500); assert.equal(r.data.adjustment, 20)
  b = await batch()
  assert.equal(b.fullCost, 500 + 100 + 20)
  const page = (await get(`/adspend/product/${P}`)).data
  assert.equal(page.batch.baseWithAdjustments, 520); assert.equal(page.batch.adsOnly, 100)
  assert.ok(page.log.some((l) => l.action === 'adspend.manualTotal' && l.details.replaced === true && l.details.old.total === 150))
  // the product page summary = the Reports numbers for the same range
  const today = qToday()
  const range = `from=${addDays(today, -6)}&to=${today}`
  const sum = (await get(`/adspend/product/${P}?${range}`)).data.summary
  const rep = (await get(`/reports/profit?${range}`)).data
  const repRow = (rep.current || rep).products.find((x) => x.id === P)
  assert.ok(repRow, 'the product is in Reports')
  assert.equal(sum.adSpend, repRow.adSpend); assert.equal(sum.profit, repRow.profit); assert.equal(sum.revenue, repRow.revenue)
  // undo the ads total: back to the calculated 108
  const manual = page.entries.find((e) => e.source === 'manual-total' && e.costType === 'ads')
  assert.equal((await http('DELETE', `/adspend/product/${P}/manual-total/${manual.id}`)).status, 200)
  assert.equal((await batch()).adSpendTotal, 108 + 20)
  // undo twice: 404; double click on save: one 200, one 409
  assert.equal((await http('DELETE', `/adspend/product/${P}/manual-total/${manual.id}`)).status, 404)
  const twice = await Promise.all([1, 2].map(() => http('POST', `/adspend/product/${P}/manual-total`, { type: 'ads', total: '99', reason: 'twice' })))
  assert.deepEqual(twice.map((x) => x.status).sort(), [200, 409])
  assert.equal(await M.AdSpend.countDocuments({ product: new mongoose.Types.ObjectId(P), source: 'manual-total', costType: 'ads' }), 1)
})
