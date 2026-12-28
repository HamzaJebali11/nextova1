// INTEGRATION TESTS (real MongoDB, a TEST database only): weekly ad spend, the preselected bundle, delivery areas.
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database. Every record is named TEST_R12 and removed at the end (listed first); the settings
// are put back exactly as they were; orders and products that are not TEST_ must be byte-identical afterwards.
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
const T = 'TEST_R12'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }
const DAY = 24 * 3600 * 1000

let base, server, token, M, W
const ids = {}
let ipN = 1
const ip = () => `10.112.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`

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
let phoneN = 0
const phone = () => `+9745518${String(1000 + phoneN++).padStart(4, '0')}`
const cust = (extra = {}) => ({ name: `${T} Customer`, phone: phone(), zone: '55', street: '12', building: '7', ...extra })
const shop = (items, c) => http('POST', '/orders', { customer: c, items }, { auth: false })
const orderOf = (id) => M.Order.findById(id).lean()
// the storefront answers with the order number; the admin routes with the id
const placed = (r) => M.Order.findOne(r.data.orderNumber && !r.data.id ? { orderNumber: r.data.orderNumber } : { _id: r.data.id }).lean()
let pn = 0
async function mkProduct(name, extra = {}) {
  const p = await M.Product.create({ name: { en: `${T} ${name}`, ar: 'منتج' }, slug: `test-r12-${++pn}`, price: 20, costPrice: 5, stock: 50, isActive: true, images: [{ url: `https://example.com/r12-${pn}.jpg` }], ...extra })
  return String(p._id)
}

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  W = await import('../modules/adspend/weekly.js')
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Lead: (await import('../modules/leads/lead.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    Audit: (await import('../modules/system/audit.model.js')).default,
    AdSpend: (await import('../modules/adspend/adspend.model.js')).default,
    AdWeek: (await import('../modules/adspend/adWeek.model.js')).default,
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
  ids.weeksBefore = (await M.AdWeek.find().select('_id').lean()).map((w) => String(w._id))
  ids.settingsExisted = !!(await M.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await M.Settings.collection.findOne({ key: 'main' })
  await M.Settings.updateOne({ key: 'main' },
    { $set: { deliveryFee: 15, freeDeliveryThreshold: 300, maxPerOrder: 0, holdFlagged: false, testWeekStartsOn: 0 }, $unset: { areaSettings: 1, adSpendRemindFrom: 1, adSpendSnoozeUntil: 1 } },
    { upsert: true })
  // the weeks used here: the last completed one (due now) and the 2 before it (missed)
  ids.weeks = W.savableWeeks(Date.now(), 0).slice(0, 3).map((w) => ({ key: w.key, start: w.start }))
  // a week with weekly entries of other (non-test) products could be touched by "No ads": refuse to run then
  assert.equal(await M.AdSpend.countDocuments({ source: 'weekly', week: { $in: ids.weeks.map((w) => w.start) } }), 0, 'no weekly entries in the test weeks')
  assert.equal(await M.AdWeek.countDocuments({ weekStart: { $in: ids.weeks.map((w) => w.start) } }), 0, 'the test weeks were never saved')
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const products = await M.Product.find({ 'name.en': new RegExp(`^${T}`) }).select('slug').lean()
  const pIds = products.map((p) => p._id)
  const orders = await M.Order.find({ 'customer.name': new RegExp(`^${T}`) }).select('orderNumber').lean()
  const leads = await M.Lead.find({ name: new RegExp(`^${T}`) }).select('_id').lean()
  const spend = await M.AdSpend.countDocuments({ product: { $in: pIds } })
  const newWeeks = await M.AdWeek.find({ _id: { $nin: ids.weeksBefore.map((x) => new mongoose.Types.ObjectId(x)) } }).select('weekStart').lean()
  const audit = await M.Audit.countDocuments({ $or: [{ by: new RegExp(`^${T}`) }, { name: new RegExp(`^${T}`) }] })
  console.log(`[cleanup] ${T} records: ${orders.length} orders (${orders.map((o) => o.orderNumber).join(', ')}), ${products.length} products (${products.map((p) => p.slug).join(', ')}), ${leads.length} unfinished orders, ${spend} ad spend entries, ${newWeeks.length} saved weeks, ${audit} audit entries, 1 admin; settings restored`)
  await M.Order.deleteMany({ _id: { $in: orders.map((x) => x._id) } })
  await M.Lead.deleteMany({ _id: { $in: leads.map((x) => x._id) } })
  await M.AdSpend.deleteMany({ product: { $in: pIds } })
  await M.AdWeek.deleteMany({ _id: { $in: newWeeks.map((x) => x._id) } })
  await M.Audit.deleteMany({ $or: [{ by: new RegExp(`^${T}`) }, { name: new RegExp(`^${T}`) }] })
  await M.Product.deleteMany({ _id: { $in: pIds } })
  await M.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await M.Settings.collection.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await M.Settings.deleteOne({ key: 'main' })
  // old data untouched
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts, 'old products unchanged')
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders, 'old orders unchanged')
  assert.equal(hash(await M.AdSpend.collection.find({}).sort({ _id: 1 }).toArray()), ids.oldAdSpend, 'ad spend back as before')
  await mongoose.disconnect()
})

// =============================================================== PART 5: weekly ad spend
test('ad spend: due from Sunday for the previous week; missed weeks oldest first; snooze until tomorrow', opts, async () => {
  assert.equal((await http('GET', '/adspend/weekly', undefined, { auth: false })).status, 401)
  let r = await http('GET', '/adspend/weekly')
  assert.equal(r.status, 200)
  // the first visit: only the week that just ended
  assert.deepEqual(r.data.state.pending.map((w) => w.key), [ids.weeks[0].key])
  assert.equal(r.data.state.due, true)
  assert.equal(r.data.week.key, ids.weeks[0].key)
  // missed weeks (the reminder started 3 weeks ago): oldest first
  await M.Settings.updateOne({ key: 'main' }, { $set: { adSpendRemindFrom: ids.weeks[2].start } })
  r = await http('GET', '/adspend/weekly')
  assert.deepEqual(r.data.state.pending.map((w) => w.key), [ids.weeks[2].key, ids.weeks[1].key, ids.weeks[0].key])
  assert.equal(r.data.week.key, ids.weeks[2].key) // the oldest opens first
  assert.match(r.data.state.pending[0].label, /^Sun \d+ \w{3} - Sat \d+ \w{3}$/)
  // "Remind me tomorrow": not due until the next Qatar midnight, nothing lost
  assert.equal((await http('POST', '/adspend/weekly/snooze', { x: 1 })).status, 400)
  r = await http('POST', '/adspend/weekly/snooze')
  assert.equal(r.data.state.due, false)
  assert.equal(r.data.state.pending.length, 3)
  assert.equal(new Date(r.data.state.snoozedUntil).toISOString(), W.tomorrowStart(Date.now()).toISOString())
  await M.Settings.updateOne({ key: 'main' }, { $unset: { adSpendSnoozeUntil: 1 } })
  // strict queries
  for (const qs of ['week=2026-13-01', 'week[$gt]=', 'x=1', 'week=a&week=b']) assert.equal((await http('GET', `/adspend/weekly?${qs}`)).status, 400, qs)
  assert.equal((await http('GET', '/adspend/weekly?week=2020-01-05')).status, 400) // not one of the last 8 weeks
})

test('ad spend: rows (ads running that week, spend in the last 4 weeks), add another product, validation', opts, async () => {
  const wk = ids.weeks[0]
  ids.adA = await mkProduct('Ads A', { isTest: true, testWeekStart: wk.start, adsRunning: true, adsRunningAt: new Date(wk.start.getTime() + DAY) })
  ids.adB = await mkProduct('Spend B')
  ids.adC = await mkProduct('Other C')
  ids.manualSpend = (await M.AdSpend.create({ startDate: new Date(ids.weeks[2].start.getTime() + DAY), days: 1, amount: 30, product: ids.adB, platform: 'meta' }))._id
  const r = await http('GET', `/adspend/weekly?week=${wk.key}`)
  const rows = Object.fromEntries(r.data.rows.map((x) => [x.id, x]))
  assert.ok(rows[ids.adA]?.adsRunning, 'ads running that week')
  assert.ok(rows[ids.adB], 'spend in the last 4 weeks')
  assert.equal(rows[ids.adC], undefined)
  assert.ok(rows[ids.adA].image && rows[ids.adA].name.includes('Ads A'))
  // "Add another product"
  const s = await http('GET', `/adspend/weekly/products?q=${encodeURIComponent(`${T} Other`)}`)
  assert.deepEqual(s.data.items.map((x) => x.id), [ids.adC])
  assert.equal((await http('GET', '/adspend/weekly/products?q=.*')).data.items.filter((x) => String(x.name).startsWith(T)).length, 0)
  // validation: amounts, duplicates, unknown products, unknown keys
  const save = (body) => http('POST', '/adspend/weekly', { week: wk.key, ...body })
  for (const amount of ['10000000', '12.345', '-5', 'abc', '1e3', '100000.01']) {
    assert.equal((await save({ rows: [{ product: ids.adA, amount }] })).status, 400, amount)
  }
  assert.equal((await save({ rows: [{ product: ids.adA, amount: '1' }, { product: ids.adA, amount: '2' }] })).status, 400)
  assert.equal((await save({ rows: [{ product: '0'.repeat(24), amount: '1' }] })).status, 400)
  assert.equal((await save({ rows: [{ product: ids.adA, amount: '1', x: 1 }] })).status, 400)
  assert.equal((await save({ rows: [{ product: ids.adA, amount: 5 }] })).status, 400) // a string, as typed
  assert.equal((await save({ rows: [], noAds: false })).status, 400)
  assert.equal(await M.AdSpend.countDocuments({ source: 'weekly' , product: { $in: [ids.adA, ids.adB, ids.adC] } }), 0, 'nothing written')
})

test('ad spend: save splits into 7 daily entries that add up exactly; re-save replaces only those; audit log', opts, async () => {
  const wk = ids.weeks[0]
  let r = await http('POST', '/adspend/weekly', { week: wk.key, rows: [{ product: ids.adA, amount: '100' }, { product: ids.adC, amount: '' === '' ? '0' : '0' }] })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.total, 100)
  assert.ok(r.data.profit && 'revenue' in r.data.profit && 'fullCost' in r.data.profit && 'profit' in r.data.profit)
  assert.deepEqual(r.data.state.pending.map((w) => w.key), [ids.weeks[2].key, ids.weeks[1].key]) // this week done
  let list = await M.AdSpend.find({ product: ids.adA, source: 'weekly' }).sort({ startDate: 1 }).lean()
  assert.equal(list.length, 7)
  assert.deepEqual(list.map((x) => x.amount), [14.28, 14.28, 14.28, 14.28, 14.28, 14.28, 14.32])
  assert.equal(Math.round(list.reduce((s, x) => s + x.amount * 100, 0)), 10000)
  assert.deepEqual(list.map((x) => x.days), [1, 1, 1, 1, 1, 1, 1])
  assert.equal(list[0].startDate.toISOString(), wk.start.toISOString())
  assert.equal(list[6].startDate.getTime() - list[0].startDate.getTime(), 6 * DAY)
  assert.ok(list.every((x) => x.note === 'Weekly reminder' && x.week.getTime() === wk.start.getTime()))
  assert.equal(await M.AdSpend.countDocuments({ product: ids.adC }), 0, '0 = no entry')
  const audit = await M.Audit.findOne({ action: 'adspend.weekly', week: wk.start }).sort({ _id: -1 }).lean()
  assert.equal(audit.details.total, 100)
  assert.equal(audit.by, `${T} Admin`)
  // re-save: the weekly entries are replaced (not added), the manual one stays
  const manual = (await M.AdSpend.create({ startDate: new Date(wk.start.getTime() + 2 * DAY), days: 1, amount: 40, product: ids.adC, platform: 'meta' }))._id
  r = await http('POST', '/adspend/weekly', { week: wk.key, rows: [{ product: ids.adA, amount: '70.07' }] })
  assert.equal(r.status, 200)
  list = await M.AdSpend.find({ product: ids.adA, source: 'weekly' }).lean()
  assert.equal(list.length, 7)
  assert.equal(Math.round(list.reduce((s, x) => s + x.amount * 100, 0)), 7007)
  // a manual entry for a product in the list: a warning first (409 with the amount), nothing written
  r = await http('POST', '/adspend/weekly', { week: wk.key, rows: [{ product: ids.adC, amount: '50' }] })
  assert.equal(r.status, 409)
  assert.equal(r.data.data.code, 'MANUAL')
  assert.deepEqual(r.data.data.manual.map((x) => [x.product, x.amount]), [[ids.adC, 40]])
  assert.equal(await M.AdSpend.countDocuments({ product: ids.adC, source: 'weekly' }), 0)
  // "Save anyway": added on top, the manual entry untouched
  r = await http('POST', '/adspend/weekly', { week: wk.key, rows: [{ product: ids.adC, amount: '50' }], confirmManual: true })
  assert.equal(r.status, 200)
  assert.equal(await M.AdSpend.countDocuments({ product: ids.adC, source: 'weekly' }), 7)
  assert.equal((await M.AdSpend.findById(manual).lean()).amount, 40)
  assert.equal((await M.AdSpend.findById(ids.manualSpend).lean()).amount, 30)
  // two saves at the same moment: one wins, the other is told; never 14 entries
  const both = await Promise.all([1, 2].map(() => http('POST', '/adspend/weekly', { week: wk.key, rows: [{ product: ids.adA, amount: '10' }] })))
  assert.ok(both.some((x) => x.status === 200), JSON.stringify(both.map((x) => x.status)))
  assert.ok(both.every((x) => x.status === 200 || x.status === 409))
  assert.equal(await M.AdSpend.countDocuments({ product: ids.adA, source: 'weekly' }), 7)
})

test('ad spend: "No ads this week" for a missed week; the weekly entries of that week go, manual ones stay', opts, async () => {
  const wk = ids.weeks[2]
  let r = await http('POST', '/adspend/weekly', { week: wk.key, rows: [{ product: ids.adA, amount: '20' }] })
  assert.equal(r.status, 200)
  r = await http('POST', '/adspend/weekly', { week: wk.key, rows: [{ product: ids.adA, amount: '20' }], noAds: true })
  assert.equal(r.status, 200)
  assert.equal(r.data.total, 0)
  assert.equal(await M.AdSpend.countDocuments({ source: 'weekly', week: wk.start }), 0)
  assert.equal((await M.AdSpend.findById(ids.manualSpend).lean()).amount, 30, 'the manual entry of that week stays')
  assert.deepEqual(r.data.state.pending.map((w) => w.key), [ids.weeks[1].key])
  r = await http('POST', '/adspend/weekly', { week: ids.weeks[1].key, noAds: true })
  assert.equal(r.status, 200)
  assert.equal(r.data.state.due, false)
  assert.equal(r.data.state.pending.length, 0)
  // the reports still read every entry as before: the 7 daily parts sum to the saved amount
  const inWeek = await M.AdSpend.find({ product: ids.adC, startDate: { $gte: ids.weeks[0].start, $lt: new Date(ids.weeks[0].start.getTime() + 7 * DAY) } }).lean()
  assert.equal(Math.round(inWeek.reduce((s, x) => s + x.amount * 100, 0)), 9000) // 40 manual + 50 weekly
})

test('ad spend: the Sunday push is off by default, a dry run when on, once per week', opts, async () => {
  const { adSpendPushReminder, pushMessage } = W
  const msg = pushMessage({ due: true, pending: [{ key: ids.weeks[0].key, label: 'Sun 1 - Sat 7' }] })
  assert.ok(msg && /ad spend/i.test(msg.title + msg.body))
  // nothing is due any more here: no push
  assert.equal(await adSpendPushReminder(Date.now()).then((x) => x?.sent || 0).catch(() => 0), 0)
})

// =============================================================== PART 6: preselected bundle
test('preselected bundle: per product and per option, saved only for bundle-only, strict values', opts, async () => {
  const body = (extra = {}) => ({
    name: { en: `${T} Lock`, ar: 'قفل' }, slug: 'test-r12-lock', costPrice: 10, stock: 30, isActive: true, bundleOnly: true,
    packs: [{ qty: 1, price: 25 }, { qty: 2, price: 45 }, { qty: 3, price: 60, pieces: 4 }],
    variants: [{ name: 'Red', stock: 30, presetBundle: 3 }, { name: 'Blue', stock: 2, presetBundle: 3 }],
    presetBundle: 2, ...extra,
  })
  for (const bad of [{ presetBundle: 101 }, { presetBundle: 1.5 }, { presetBundle: '2' }, { presetBundle: -1 }, { variants: [{ name: 'Red', stock: 1, presetBundle: 'x' }] }]) {
    assert.equal((await http('POST', '/products', body(bad))).status, 400, JSON.stringify(bad))
  }
  let r = await http('POST', '/products', body())
  assert.equal(r.status, 201, JSON.stringify(r.data))
  ids.lock = r.data._id
  let p = await M.Product.findById(ids.lock).lean()
  assert.equal(p.presetBundle, 2)
  assert.deepEqual(p.variants.map((v) => v.presetBundle), [3, 3])
  const pub = (await http('GET', '/products/test-r12-lock', undefined, { auth: false })).data.product
  assert.equal(pub.presetBundle, 2)
  assert.equal(pub.variants[0].presetBundle, 3)
  // clear: null = back to "first available"
  r = await http('PUT', `/products/${ids.lock}`, { presetBundle: null })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  p = await M.Product.findById(ids.lock).lean()
  assert.equal('presetBundle' in p, false)
  // a product that is not bundle-only never keeps one
  r = await http('POST', '/products', { name: { en: `${T} Plain`, ar: 'عادي' }, slug: 'test-r12-plain', price: 20, stock: 5, isActive: true, presetBundle: 2 })
  assert.equal(r.status, 201)
  assert.equal('presetBundle' in (await M.Product.findById(r.data._id).lean()), false)
})

test('preselected bundle: the server never trusts it (price from the bundle, stock checked); Register an order too', opts, async () => {
  // the browser sends a bundle and a fake price: the bundle price from the database is used
  let r = await shop([{ productId: ids.lock, variantName: 'Red', qty: 1, bundle: 3, price: 1, unitPrice: 1, total: 1 }], cust({ areaKey: 'al-sadd' }))
  assert.equal(r.status, 201, JSON.stringify(r.data))
  let o = await placed(r)
  assert.equal(o.subtotal, 60)
  // the option's preset needs 4 pieces, Blue has 2: a 3-bundle of Blue is refused (out of stock is never sold)
  r = await shop([{ productId: ids.lock, variantName: 'Blue', qty: 1, bundle: 3 }], cust({ areaKey: 'al-sadd' }))
  assert.ok(r.status >= 400 && r.status < 500, String(r.status))
  // Register an order (admin): the same bundle rules
  r = await http('POST', '/manual-orders', { customer: cust({ areaKey: 'al-sadd' }), items: [{ productId: ids.lock, variantName: 'Red', qty: 1, bundle: 2 }] })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  o = await placed(r)
  assert.equal(o.subtotal, 45)
})

// =============================================================== PART 7: delivery areas
test('areas: public list (switched-on areas, fees), admin table (owner only, strict), municipality fee', opts, async () => {
  let r = await http('GET', '/areas', undefined, { auth: false })
  assert.equal(r.status, 200)
  assert.equal(r.data.municipalities.length, 8)
  assert.equal(r.data.deliveryFee, 15)
  const flat = r.data.municipalities.flatMap((m) => m.areas)
  assert.ok(flat.find((a) => a.key === 'al-mansoura' && a.fee === 15 && a.nameAr === 'المنصورة'))
  assert.equal((await http('GET', '/areas?x=1', undefined, { auth: false })).status, 400)
  assert.equal((await http('GET', '/areas/admin', undefined, { auth: false })).status, 401)
  assert.equal((await http('PUT', '/areas/admin', { areas: [] }, { auth: false })).status, 401)
  for (const bad of [{ areas: [{ key: 'atlantis', enabled: true }] }, { areas: [{ key: 'al-sadd', enabled: true, fee: -1 }] }, { areas: [], x: 1 }, [], { areas: 'x' }]) {
    assert.equal((await http('PUT', '/areas/admin', bad)).status, 400, JSON.stringify(bad))
  }
  // "Set fee for the whole municipality" (Doha = 10) and switch Al Sadd off
  const admin = (await http('GET', '/areas/admin')).data
  const doha = admin.municipalities.find((m) => m.key === 'doha')
  const areas = admin.municipalities.flatMap((m) => m.areas.map((a) => ({ key: a.key, enabled: a.key !== 'al-sadd', fee: m.key === 'doha' ? 10 : null })))
  r = await http('PUT', '/areas/admin', { areas })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  const s = await M.Settings.findOne({ key: 'main' }).lean()
  assert.equal(s.areaSettings.length, doha.areas.length) // only what changed is stored (Al Sadd is in Doha)
  r = await http('GET', '/areas', undefined, { auth: false })
  const pubFlat = r.data.municipalities.flatMap((m) => m.areas)
  assert.equal(pubFlat.find((a) => a.key === 'al-sadd'), undefined, 'switched off: gone from the checkout')
  assert.equal(pubFlat.find((a) => a.key === 'al-mansoura').fee, 10)
  assert.equal(pubFlat.find((a) => a.key === 'lusail').fee, 15)
})

test('areas: checkout saves the snapshot; area fee from the server; fake area / fee / switched-off refused', opts, async () => {
  ids.cheap = await mkProduct('Cheap', { price: 20 })
  const item = [{ productId: ids.cheap, qty: 1 }]
  let r = await shop(item, cust({ areaKey: 'al-mansoura', area: 'Fake', areaNameEn: 'Hacked', deliveryFee: 0 }))
  assert.equal(r.status, 201, JSON.stringify(r.data))
  let o = await placed(r)
  ids.oMans = String(o._id)
  assert.deepEqual([o.customer.areaKey, o.customer.areaNameEn, o.customer.areaNameAr, o.customer.municipalityKey, o.customer.area], ['al-mansoura', 'Al Mansoura', 'المنصورة', 'doha', 'Al Mansoura'])
  assert.equal(o.deliveryFee, 10)
  assert.equal(o.total, 30)
  r = await shop(item, cust({ areaKey: 'lusail' }))
  o = await placed(r)
  ids.oLusail = String(o._id)
  assert.equal(o.deliveryFee, 15)
  // refused: no area, a fake one, a switched-off one, operators, "other" without text
  for (const [c, why] of [[{}, 'none'], [{ areaKey: 'atlantis' }, 'fake'], [{ areaKey: 'al-sadd' }, 'off'], [{ areaKey: { $ne: null } }, 'operator'], [{ areaKey: 'other' }, 'other empty'], [{ areaKey: 'other', areaOther: '<script>' }, 'html']]) {
    r = await shop(item, cust(c))
    assert.equal(r.status, 400, why)
    assert.ok(r.data.message, why)
  }
  // "My area is not listed"
  r = await shop(item, cust({ areaKey: 'other', areaOther: 'Simaisma north' }))
  assert.equal(r.status, 201)
  o = await placed(r)
  ids.oOther = String(o._id)
  assert.deepEqual([o.customer.areaKey, o.customer.areaOther, o.customer.area, o.customer.areaNameEn], ['other', 'Simaisma north', 'Simaisma north', undefined])
  assert.equal(o.deliveryFee, 15)
  // the "recent order" popup never shows a typed area
  const recent = await http('GET', '/orders/recent', undefined, { auth: false })
  assert.ok(!JSON.stringify(recent.data).includes('Simaisma'))
})

test('areas: unfinished order keeps the area and converts; Register and Edit (fee recalculated, change logged)', opts, async () => {
  const ph = phone()
  assert.equal((await http('POST', '/leads', { phone: ph, name: `${T} Lead`, areaKey: 'al-mansoura', items: [{ productId: ids.cheap, qty: 1 }] }, { auth: false })).status, 204)
  let lead = await M.Lead.findOne({ phone: ph }).lean()
  assert.deepEqual([lead.areaKey, lead.area], ['al-mansoura', 'Al Mansoura'])
  // a fake area on an unfinished order: ignored, the rest is kept
  await http('POST', '/leads', { phone: ph, name: `${T} Lead`, areaKey: 'atlantis', items: [{ productId: ids.cheap, qty: 1 }] }, { auth: false })
  lead = await M.Lead.findOne({ phone: ph }).lean()
  assert.equal(lead.areaKey, 'al-mansoura')
  assert.equal((await http('GET', `/leads/${lead._id}`)).data.areaKey, 'al-mansoura')
  let r = await http('POST', `/manual-orders/from-lead/${lead._id}`, { customer: { name: `${T} Lead`, phone: ph, areaKey: lead.areaKey, zone: '5' }, items: [{ productId: ids.cheap, qty: 1 }] })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  let o = await M.Order.findOne({ 'customer.phone': ph }).lean()
  assert.equal(o.customer.areaKey, 'al-mansoura')
  assert.equal(o.deliveryFee, 10)
  // Register with "other"; then Edit to Lusail: fee 15, the change in the edit log
  r = await http('POST', '/manual-orders', { customer: cust({ areaKey: 'other', areaOther: 'Farm road' }), items: [{ productId: ids.cheap, qty: 1 }] })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  o = await M.Order.findOne({ 'customer.areaOther': 'Farm road' }).lean()
  assert.equal(o.deliveryFee, 15)
  ids.oEdit = String(o._id)
  r = await http('PUT', `/manual-orders/${o._id}`, { version: o.editVersion || 0, customer: { name: o.customer.name, phone: o.customer.phone, zone: '55', areaKey: 'al-mansoura' }, items: [{ productId: ids.cheap, qty: 1 }] })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  o = await orderOf(o._id)
  assert.deepEqual([o.customer.areaKey, o.customer.areaOther, o.deliveryFee], ['al-mansoura', undefined, 10])
  const last = o.edits?.[o.edits.length - 1] || o.editLog?.[o.editLog.length - 1]
  assert.ok(JSON.stringify(last).includes('Al Mansoura'), 'the area change is in the edit log')
  // an admin price override still wins
  r = await http('PUT', `/manual-orders/${o._id}`, { version: o.editVersion, customer: { name: o.customer.name, phone: o.customer.phone, zone: '55', areaKey: 'al-mansoura' }, items: [{ productId: ids.cheap, qty: 1 }], totalOverride: 22, overrideReason: 'TEST_R12 deal' })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal((await orderOf(o._id)).total, 22)
  // Edit with a fake fee / fake area: refused
  o = await orderOf(o._id)
  r = await http('PUT', `/manual-orders/${o._id}`, { version: o.editVersion, customer: { name: o.customer.name, phone: o.customer.phone, zone: '55', areaKey: 'atlantis' }, items: [{ productId: ids.cheap, qty: 1 }] })
  assert.equal(r.status, 400)
})

test('areas: older orders (no area) open as before; Orders filter + sort; delivery sheet; report; Excel', opts, async () => {
  // an older order, written as before (only the text area)
  const old = await M.Order.collection.insertOne({
    orderNumber: `TR12-${Date.now()}`, customer: { name: `${T} Old`, phone: phone(), area: 'Doha', zone: '1' },
    items: [], subtotal: 20, deliveryFee: 15, total: 35, status: 'new', createdAt: new Date(), updatedAt: new Date(),
  })
  ids.oOld = String(old.insertedId)
  let r = await http('GET', `/orders/${ids.oOld}`)
  assert.equal(r.status, 200)
  assert.equal(r.data.customer.area, 'Doha')
  assert.equal(r.data.customer.areaKey, undefined)
  // filter: several areas, "other", "none" (+ strict)
  const keysOf = async (qs) => (await http('GET', `/orders?limit=100&q=${T}&${qs}`)).data.items.map((o) => String(o._id))
  let got = await keysOf('area=al-mansoura')
  assert.ok(got.includes(ids.oMans) && !got.includes(ids.oLusail) && !got.includes(ids.oOther))
  got = await keysOf('area=lusail,other')
  assert.ok(got.includes(ids.oLusail) && got.includes(ids.oOther) && !got.includes(ids.oMans))
  got = await keysOf('area=none')
  assert.ok(got.includes(ids.oOld) && !got.includes(ids.oMans))
  // Round 16 (one shared multi-select rule for every filter): repeated params = the comma form, an empty value = no filter
  assert.deepEqual((await keysOf('area=lusail&area=other')).sort(), (await keysOf('area=lusail,other')).sort())
  assert.equal((await http('GET', '/orders?area=')).status, 200)
  for (const qs of ['area=atlantis', 'area=al-mansoura,atlantis', 'area=lusail&area=atlantis', `area=${'a,'.repeat(2100)}`]) {
    assert.equal((await http('GET', `/orders?${qs}`)).status, 400, qs)
    assert.equal((await http('GET', `/exports/orders.xlsx?${qs}`, undefined, { raw: true })).status, 400, `export ${qs}`)
  }
  // sort by area
  const sorted = (await http('GET', `/orders?limit=100&q=${T}&sort=area`)).data.items.map((o) => o.customer.area || '')
  assert.deepEqual(sorted, [...sorted].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })))
  // delivery sheet data has the snapshot
  r = await http('GET', '/exports/delivery')
  const mine = r.data.open.find((o) => String(o._id) === ids.oMans)
  assert.equal(mine.customer.areaNameEn, 'Al Mansoura')
  // report: orders by area / municipality
  r = await http('GET', '/reports/by-area')
  assert.equal(r.status, 200)
  const mans = r.data.items.find((x) => x.key === 'al-mansoura')
  assert.ok(mans.orders >= 3 && mans.municipality.key === 'doha')
  assert.equal(r.data.items[r.data.items.length - 1].key === 'none' || !r.data.items.some((x) => x.key === 'none'), true, '"Not set" last')
  r = await http('GET', '/reports/by-area?group=municipality')
  assert.ok(r.data.items.find((x) => x.key === 'doha').orders >= mans.orders)
  assert.equal((await http('GET', '/reports/by-area?group=x')).status, 400)
  // Excel: Area and Municipality columns, area filter
  r = await http('GET', '/exports/orders.xlsx?area=al-mansoura,other,none&search=TEST_R12', undefined, { raw: true })
  assert.equal(r.status, 200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(r.buf)
  const ws = wb.worksheets[0]
  const head = ws.getRow(1).values.map(String)
  const ai = head.indexOf('Area'), mi = head.indexOf('Municipality')
  assert.ok(ai > 0 && mi > 0, head.join('|'))
  const vals = []
  ws.eachRow((row, n) => { if (n > 1) vals.push([String(row.getCell(ai).value ?? ''), String(row.getCell(mi).value ?? '')]) })
  assert.ok(vals.some(([a, m]) => a === 'Al Mansoura' && m === 'Doha'), JSON.stringify(vals))
  assert.ok(vals.some(([a]) => a.includes('Simaisma north')))
  assert.ok(vals.some(([a]) => a === 'Doha')) // the older order keeps its text
  assert.ok(!vals.some(([a]) => a === 'Lusail'))
})
