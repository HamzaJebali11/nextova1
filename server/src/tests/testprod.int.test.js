// INTEGRATION TESTS (real MongoDB, a TEST database only), Round 10: weekly test products, "Hidden (ads only)",
// Winner / Not winning, the safe delete (Cloudinary is MOCKED, never called) and the "Tests" card data.
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database. Every record is named TEST_R10 and removed at the end (listed first).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import ExcelJS from 'exceljs'
import crypto from 'node:crypto'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R10'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }
const DAY = 24 * 3600 * 1000
const CLOUD = 'nx-test-cloud'
const pic = (n) => `https://res.cloudinary.com/${CLOUD}/image/upload/v1/nextova/products/${T.toLowerCase()}-${n}.jpg`

let base, server, token, M, S, qToday, clearCache
const ids = {}
const removed = [] // what the MOCK Cloudinary was asked to remove
let ipN = 1
const ip = () => `10.98.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`

async function http(method, path, body, { auth = true, raw = false, headers = {} } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), ...(auth ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  if (raw) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) }
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data, headers: res.headers }
}
let phoneN = 0
const customer = () => ({ name: `${T} Customer`, phone: `+9745517${String(1000 + phoneN++).padStart(4, '0')}`, zone: '55', street: '12', building: '7', area: 'Doha', areaKey: 'al-sadd' })
const shop = (items) => http('POST', '/orders', { customer: customer(), items }, { auth: false })
const line = (id, qty = 1) => ({ productId: String(id), qty })
const raw = (id) => M.Product.collection.findOne({ _id: new mongoose.Types.ObjectId(String(id)) })
const card = () => http('GET', '/test-products/week')
const slugOf = async (id) => (await raw(id)).slug
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')

// a product through the admin API (as the form sends it)
async function create(name, extra = {}) {
  const r = await http('POST', '/products', { name: { en: `${T} ${name}`, ar: 'منتج' }, price: 20, costPrice: 5, stock: 100, images: [{ url: pic(name.replace(/\W+/g, '-').toLowerCase()) }], category: ids.cat, ...extra })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  return r.data._id
}

before(async () => {
  if (!SAFE) return
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD // only for this test process; the remover below is a mock
  process.env.CLOUDINARY_API_KEY = 'test'
  process.env.CLOUDINARY_API_SECRET = 'test'
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  ;({ qToday } = await import('../utils/dateRange.js'))
  ;({ clearChartsCache: clearCache } = await import('../modules/analytics/charts.js'))
  ;(await import('../utils/cloudinary.js')).setRemover(async (a) => { removed.push(a.publicId); return true })
  S = await import('../modules/testproducts/testProducts.js')
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    Category: (await import('../modules/categories/category.model.js')).default,
    Review: (await import('../modules/reviews/review.model.js')).default,
    Audit: (await import('../modules/system/audit.model.js')).default,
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
  ids.settingsExisted = !!(await M.Settings.exists({ key: 'main' }))
  ids.settingsBefore = await M.Settings.findOne({ key: 'main' }).lean()
  await M.Settings.updateOne({ key: 'main' }, { $set: { maxPerOrder: 10, holdFlagged: false, salesPopup: true, hero: { mode: 'auto', seconds: 3 } } }, { upsert: true })
  ids.cat = (await M.Category.create({ name: { en: `${T} Category` }, slug: 'test-r10-cat' }))._id
  // the real (non TEST) products and orders: must be byte-identical at the end
  ids.oldProducts = hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.oldOrders = hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.baselineTests = await M.Product.countDocuments({ isTest: true })
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const list = {
    orders: await M.Order.find({ 'customer.name': new RegExp(`^${T}`) }).select('orderNumber').lean(),
    products: await M.Product.find({ 'name.en': new RegExp(`^${T}`) }).select('slug').lean(),
    reviews: await M.Review.countDocuments({ name: new RegExp(`^${T}`) }),
    audit: await M.Audit.countDocuments({ name: new RegExp(`^${T}`) }),
  }
  console.log(`[cleanup] ${T} records: ${list.orders.length} orders (${list.orders.map((o) => o.orderNumber).join(', ')}), ${list.products.length} products (${list.products.map((p) => p.slug).join(', ')}), ${list.reviews} reviews, ${list.audit} audit entries, 1 category, 1 admin`)
  await M.Order.deleteMany({ _id: { $in: list.orders.map((x) => x._id) } })
  await M.Product.deleteMany({ _id: { $in: list.products.map((x) => x._id) } })
  await M.Review.deleteMany({ name: new RegExp(`^${T}`) })
  await M.Audit.deleteMany({ name: new RegExp(`^${T}`) })
  await M.Category.deleteOne({ _id: ids.cat })
  await M.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await M.Settings.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await M.Settings.deleteOne({ key: 'main' })
  await mongoose.disconnect()
})

// ============================ access and validation ============================
test('the test routes need a login; tampered ids and bodies are refused', opts, async () => {
  assert.equal((await http('GET', '/test-products/week', undefined, { auth: false })).status, 401)
  assert.equal((await http('POST', '/test-products/choose', { id: '0'.repeat(24) }, { auth: false })).status, 401)
  assert.equal(ids.baselineTests, 0, 'the test database has no test products before the test')
  const id = await create('Tamper')
  ids.tamper = id
  for (const b of [{ id: 'abc' }, { id: [id] }, { id: { $ne: null } }, { id, extra: 1 }, {}]) {
    assert.equal((await http('POST', '/test-products/choose', b)).status, 400, JSON.stringify(b))
  }
  for (const b of [{ on: 'true' }, { on: 1 }, { on: [true] }, {}, { on: true, isTest: true }]) {
    assert.equal((await http('POST', `/test-products/${id}/ads`, b)).status, 400, JSON.stringify(b))
  }
  for (const p of ['abc', '{"$ne":1}', `${id}x`]) assert.equal((await http('POST', `/test-products/${encodeURIComponent(p)}/win`)).status, 400, p)
  assert.equal((await http('POST', `/test-products/${id}/lose`, { confirm: 'true' })).status, 400)
  assert.equal((await http('POST', `/test-products/${id}/lose`, {})).status, 400) // no confirmation, no delete
  assert.equal((await http('GET', '/test-products/week?x=1')).status, 400)
  assert.equal((await http('GET', '/test-products/catalog?q[$ne]=1')).status, 400)
  // a normal product is not a test product: no action, no delete
  assert.equal((await http('POST', `/test-products/${id}/ads`, { on: true })).status, 409)
  assert.equal((await http('POST', `/test-products/${id}/lose`, { confirm: true })).status, 409)
  assert.equal((await http('POST', `/test-products/${'0'.repeat(24)}/win`)).status, 404)
  // the form body cannot set the test fields (mass assignment)
  const put = await http('PUT', `/products/${id}`, { isTest: true, testResult: 'lose', lifecycle: 'archived', deleteAfter: '2020-01-01', adsRunning: true, testWeekStart: '2020-01-01' })
  assert.equal(put.status, 200)
  const r = await raw(id)
  for (const k of ['isTest', 'testResult', 'lifecycle', 'deleteAfter', 'adsRunning', 'testWeekStart']) assert.equal(r[k], undefined, k)
  assert.equal((await http('PUT', `/products/${id}`, { adsOnly: 'yes' })).status, 400)
  assert.equal((await http('PUT', `/products/${id}`, { testProduct: 'on' })).status, 400)
})

// ============================ weekly card ============================
test('card: 0 to 4 products this week, oldest first, extras, attach an existing product', opts, async () => {
  let c = (await card()).data
  assert.deepEqual([c.added, c.running, c.extras.length], [0, 0, 0])
  assert.match(c.week.label, /^Week of /)
  // the form's switch ON + Hidden (ads only), as the Dashboard's "Add new product" sends it
  ids.a = await create('Lamp', { testProduct: true, adsOnly: true })
  c = (await card()).data
  assert.equal(c.added, 1)
  assert.equal(c.slots[0].id, ids.a)
  assert.equal(c.slots[0].visibility, 'ads')
  assert.match(c.slots[0].adPath, /^\/product\/testr10-lamp\?utm_source=meta&utm_medium=paid&utm_campaign=test-testr10-lamp&utm_content=week-\d{4}-\d{2}$/)
  ids.b = await create('Bag', { testProduct: true, adsOnly: true })
  // an existing product picked from the list: its visibility does not change
  const cand = (await http('GET', `/test-products/catalog?q=${encodeURIComponent(`${T} Tamper`)}`)).data
  assert.equal(cand.items.length, 1)
  assert.equal((await http('POST', '/test-products/choose', { id: ids.tamper })).status, 200)
  assert.equal((await http('POST', '/test-products/choose', { id: ids.tamper })).status, 409) // already in a slot: one slot only
  ids.c = ids.tamper
  ids.d = await create('Extra', { testProduct: true })
  c = (await card()).data
  assert.equal(c.added, 3)
  assert.deepEqual(c.slots.map((s) => s.id), [ids.a, ids.b, ids.c])
  assert.deepEqual(c.extras.map((s) => s.id), [ids.d])
  assert.equal(c.slots[2].visibility, 'visible') // attached: visibility kept
  assert.equal((await http('GET', `/test-products/catalog?q=${encodeURIComponent(T)}`)).data.items.some((x) => [ids.a, ids.b, ids.c, ids.d].includes(x.id)), false) // this week's products are not offered again
})

test('card: "Ads running" tick and untick, 3 running, nothing accumulates into the next week', opts, async () => {
  assert.equal((await http('POST', `/test-products/${ids.a}/ads`, { on: true })).data.changed, true)
  assert.equal((await http('POST', `/test-products/${ids.a}/ads`, { on: true })).data.changed, false) // double click
  assert.equal((await card()).data.running, 1)
  assert.equal((await http('POST', `/test-products/${ids.a}/ads`, { on: false })).data.changed, true)
  assert.equal((await card()).data.running, 0)
  for (const id of [ids.a, ids.b, ids.c]) assert.equal((await http('POST', `/test-products/${id}/ads`, { on: true })).status, 200)
  const c = (await card()).data
  assert.equal(c.running, 3)
  assert.equal(c.allRunning, true)
  assert.equal(c.week.blueDot, false)
  // the next week: empty slots again (3, never 6), this week's products are not counted there
  const next = await S.cardData(new Date(c.week.next).getTime() + 60 * 1000)
  assert.equal(next.added, 0)
  assert.deepEqual(next.slots, [null, null, null])
  assert.equal(next.running, 0)
  // and this week seen from the next one counts in the history ("3 running")
  assert.equal(next.history.full >= 1, true)
})

test('card: Saturday 23:59 / Sunday 00:00 boundary, last week does not count, waiting list after 5 days, history', opts, async () => {
  // a sample week far in the past: Sunday 3 March 2024 to Saturday 9 March 2024 (Qatar)
  const wk = new Date('2024-03-02T21:00:00Z')
  const prev = new Date(wk.getTime() - 7 * DAY)
  ids.old = []
  const mk = async (name, set) => {
    const id = await create(name)
    await M.Product.updateOne({ _id: id }, { $set: { isTest: true, testWeekStart: set.ws, testAddedAt: set.at, ...(set.ads ? { adsRunning: true, adsRunningAt: set.ads } : {}) } })
    ids.old.push(id)
    return id
  }
  const inWeek = await mk('Week Item', { ws: wk, at: new Date('2024-03-09T20:59:00Z') }) // Sat 23:59 Qatar
  const lastWeek = await mk('Last Week', { ws: prev, at: new Date('2024-03-01T10:00:00Z'), ads: new Date('2024-03-01T10:00:00Z') })
  for (let i = 0; i < 6; i++) await mk(`Old ${i}`, { ws: prev, at: new Date('2024-02-26T10:00:00Z'), ads: new Date('2024-02-26T10:00:00Z') })
  const sat = await S.cardData(new Date('2024-03-09T20:59:00Z').getTime()) // Saturday 23:59 Qatar
  assert.deepEqual(sat.slots.filter(Boolean).map((s) => s.id), [inWeek])
  assert.equal(sat.slots.some((s) => s && s.id === lastWeek), false)
  // waiting: earlier week, ads running more than 5 days, no result: the last-week products (shows at most 5 + a count)
  assert.equal(sat.waiting.total, 7)
  assert.equal(sat.waiting.items.length, 5)
  assert.equal(sat.waiting.items[0].days >= 5, true)
  assert.equal(sat.history.full, 1) // last week had 7 running (>= 3)
  const sun = await S.cardData(new Date('2024-03-09T21:00:00Z').getTime()) // Sunday 00:00 Qatar: a new week
  assert.equal(sun.added, 0)
  assert.equal(sun.week.label, 'Week of 10 to 16 March')
  // only 3 days of ads: not waiting yet
  const early = await S.cardData(new Date('2024-03-04T10:00:00Z').getTime())
  assert.equal(early.waiting.items.some((x) => x.id === lastWeek), false)
  await M.Product.deleteMany({ _id: { $in: ids.old } })
})

// ============================ Hidden (ads only) ============================
test('Hidden (ads only): the direct link works (noindex), an order can be placed, no list shows it', opts, async () => {
  const slug = await slugOf(ids.a)
  ids.visible = await create('Visible Twin', { bestSeller: 'always' })
  await M.Product.updateOne({ _id: ids.a }, { $set: { bestSeller: 'always' } })
  const page = await http('GET', `/products/${slug}`, undefined, { auth: false })
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow')
  assert.equal(page.data.product.adsOnly, true)
  for (const k of ['isTest', 'adsRunning', 'testWeekStart', 'testResult', 'prevVisibility']) assert.equal(page.data.product[k], undefined, `${k} is private`)
  assert.equal(page.data.related.some((p) => p._id === ids.a), false)
  // an order
  const o = await shop([line(ids.a, 2)])
  assert.equal(o.status, 201, JSON.stringify(o.data))
  ids.orderA = (await M.Order.findOne({ orderNumber: o.data.orderNumber }).select('_id').lean())._id
  // an approved review
  await M.Review.create({ product: ids.a, name: `${T} Reviewer`, rating: 5, comment: 'Good', status: 'approved' })
  await M.Review.create({ product: ids.visible, name: `${T} Reviewer`, rating: 5, comment: 'Good', status: 'approved' })
  const lists = await Promise.all([
    http('GET', '/products?limit=48', undefined, { auth: false }),
    http('GET', `/products?q=${encodeURIComponent(`${T} Lamp`)}`, undefined, { auth: false }),
    http('GET', `/products?category=test-r10-cat&limit=48`, undefined, { auth: false }),
    http('GET', `/products/search?q=${encodeURIComponent(`${T} Lamp`)}`, undefined, { auth: false }),
    http('GET', '/products/hero', undefined, { auth: false }),
    http('GET', `/products/${await slugOf(ids.visible)}`, undefined, { auth: false }),
    http('GET', '/products/best-sellers', undefined, { auth: false }),
    http('GET', '/orders/recent', undefined, { auth: false }),
    http('GET', '/reviews/latest', undefined, { auth: false }),
    http('GET', '/sitemap.xml', undefined, { auth: false }),
  ])
  const text = lists.map((r) => (typeof r.data === 'string' ? r.data : JSON.stringify(r.data)))
  const [list, q, cat, sugg, hero, twin, best, recent, reviews, sitemap] = text
  for (const [name, t] of Object.entries({ list, q, cat, sugg, hero, twin, best, recent, reviews, sitemap })) {
    assert.equal(t.includes(String(ids.a)) || t.includes(slug), false, `${name} must not show the hidden product`)
  }
  // the visible twin IS listed (the lists work)
  assert.equal(cat.includes(String(ids.visible)), true)
  assert.equal(best.includes(String(ids.visible)), true)
  assert.equal(sitemap.includes(await slugOf(ids.visible)), true)
  assert.equal(reviews.includes(String(ids.visible)), true)
})

test('Winner: visible everywhere at once (no stale cache), noindex gone; Undo hides it again', opts, async () => {
  const slug = await slugOf(ids.a)
  await http('GET', '/sitemap.xml', undefined, { auth: false }) // warm the caches
  await http('GET', `/products/search?q=${encodeURIComponent(`${T} Lamp`)}`, undefined, { auth: false })
  assert.equal((await http('POST', `/test-products/${ids.a}/win`)).data.changed, true)
  assert.equal((await http('POST', `/test-products/${ids.a}/win`)).data.changed, false) // double click
  const r = await raw(ids.a)
  assert.deepEqual([r.testResult, r.isActive, r.adsOnly, r.prevVisibility, r.isTest], ['win', true, undefined, 'ads', true])
  const page = await http('GET', `/products/${slug}`, undefined, { auth: false })
  assert.equal(page.headers.get('x-robots-tag'), null)
  assert.equal((await http('GET', '/sitemap.xml', undefined, { auth: false })).data.includes(slug), true)
  assert.equal(JSON.stringify((await http('GET', `/products/search?q=${encodeURIComponent(`${T} Lamp`)}`, undefined, { auth: false })).data).includes(slug), true)
  assert.equal(JSON.stringify((await http('GET', '/products?category=test-r10-cat&limit=48', undefined, { auth: false })).data).includes(slug), true)
  // a winner cannot be deleted
  assert.equal((await http('POST', `/test-products/${ids.a}/lose`, { confirm: true })).status, 409)
  // Undo (a mis-tap): hidden (ads only) again, result cleared
  assert.equal((await http('POST', `/test-products/${ids.a}/win/undo`)).data.changed, true)
  const u = await raw(ids.a)
  assert.deepEqual([u.testResult, u.isActive, u.adsOnly, u.prevVisibility], [undefined, true, true, undefined])
  assert.equal((await http('GET', '/sitemap.xml', undefined, { auth: false })).data.includes(slug), false)
})

test('Not winning: confirmation, hidden at once, 404, cart message, restore, then again', opts, async () => {
  const slug = await slugOf(ids.b)
  const before = Date.now()
  assert.equal((await http('POST', `/test-products/${ids.b}/lose`, { confirm: true })).data.changed, true)
  assert.equal((await http('POST', `/test-products/${ids.b}/lose`, { confirm: true })).data.changed, false) // double click
  let r = await raw(ids.b)
  assert.deepEqual([r.testResult, r.lifecycle, r.isActive, r.prevVisibility, r.testResultBy], ['lose', 'pending_delete', false, 'ads', `${T} Admin`])
  assert.equal(Math.round((r.deleteAfter - before) / DAY), 7)
  assert.equal((await http('GET', `/products/${slug}`, undefined, { auth: false })).status, 404)
  const o = await shop([line(ids.b)])
  assert.equal(o.status, 400)
  assert.match(o.data.message, /no longer available/)
  assert.match(o.data.messageAr, /لم يعد متوفراً/)
  // the form cannot switch it back on (Restore is the way)
  await http('PUT', `/products/${ids.b}`, { isActive: true, adsOnly: false })
  assert.equal((await raw(ids.b)).isActive, false)
  // Restore: the previous visibility, result and date cleared; twice = no change
  assert.equal((await http('POST', `/test-products/${ids.b}/restore`)).data.changed, true)
  assert.equal((await http('POST', `/test-products/${ids.b}/restore`)).data.changed, false)
  r = await raw(ids.b)
  assert.deepEqual([r.testResult, r.lifecycle, r.deleteAfter, r.isActive, r.adsOnly], [undefined, undefined, undefined, true, true])
  assert.equal((await http('GET', `/products/${slug}`, undefined, { auth: false })).status, 200)
  // "Ads running" can no longer be unticked once a result exists
  await http('POST', `/test-products/${ids.b}/lose`, { confirm: true })
  assert.equal((await http('POST', `/test-products/${ids.b}/ads`, { on: false })).status, 409)
})

test('after the window: WITH an order = archived (numbers identical, labelled); WITHOUT = deleted with its own pictures', opts, async () => {
  // product A has an order: deliver it, take the report numbers, then mark it Not winning
  await M.Order.updateOne({ _id: ids.orderA }, { $set: { status: 'delivered', deliveredAt: new Date() } })
  clearCache()
  const day = qToday()
  const rep = async () => (await http('GET', `/reports/profit?from=${day}&to=${day}`)).data
  const r0 = await rep()
  assert.equal(r0.totals.delivered, 1) // the delivered order is in the report
  await http('POST', `/test-products/${ids.a}/lose`, { confirm: true })
  // product B (no order, no review...): its picture is shared with another product -> kept on Cloudinary
  const shared = (await raw(ids.b)).images[0].url
  ids.sharer = await create('Sharer', { images: [{ url: shared }] })
  await M.Product.updateOne({ _id: ids.b }, { $push: { images: { url: pic('b-own') } }, $set: { video: { url: 'https://example.com/not-ours.mp4' } } })
  // the window is not over yet: nothing happens
  S.resetLazyCleanup()
  let res = await S.cleanupDue(Date.now())
  assert.equal(res.results.length, 0)
  // 8 days later, two runs at the same time: each product handled once
  const later = Date.now() + 8 * DAY
  const [x, y] = await Promise.all([S.cleanupDue(later), S.cleanupDue(later)])
  const all = [...x.results, ...y.results]
  assert.equal(all.filter((z) => z.action === 'archived').length, 1)
  assert.equal(all.filter((z) => z.action === 'deleted').length, 1)
  res = await S.cleanupDue(later) // again: nothing left
  assert.equal(res.results.length, 0)
  // A archived: kept, hidden for ever, its order and numbers unchanged
  const a = await raw(ids.a)
  assert.deepEqual([a.lifecycle, a.isActive, !!a.archivedAt, a.name.en], ['archived', false, true, `${T} Lamp`])
  assert.equal((await http('GET', `/products/${a.slug}`, undefined, { auth: false })).status, 404)
  assert.equal((await http('POST', `/test-products/${ids.a}/restore`)).status, 409) // too late
  clearCache()
  const r1 = await rep()
  assert.deepEqual(r1.totals, r0.totals)
  const row = r1.products.find((p) => String(p.id) === String(ids.a))
  assert.equal(row.name, `${T} Lamp (archived)`)
  const order = (await http('GET', `/orders/${ids.orderA}`)).data
  assert.equal(order.items[0].name, `${T} Lamp`) // the saved copy
  assert.equal(order.items[0].product.lifecycle, 'archived') // the admin shows "(archived)"
  const xl = await http('GET', `/exports/orders.xlsx?search=${encodeURIComponent(T)}`, undefined, { raw: true })
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(xl.buf)
  const cells = []
  const sheet = wb.getWorksheet('Orders')
  const itemsCol = sheet.getRow(1).values.indexOf('Items (with options)') // by its header (columns can be added)
  sheet.eachRow((rw) => cells.push(String(rw.getCell(itemsCol).value)))
  assert.equal(cells.some((c) => c.includes(`${T} Lamp (archived)`)), true)
  // B deleted for good: only its OWN picture removed (the shared one and the foreign video kept); audit entries
  assert.equal(await raw(ids.b), null)
  assert.deepEqual(removed, [`nextova/products/${T.toLowerCase()}-b-own`])
  const audit = await M.Audit.find({ product: { $in: [ids.a, ids.b] } }).lean()
  assert.deepEqual(audit.map((e) => e.action).sort(), ['product.archived', 'product.deleted'])
  const del = audit.find((e) => e.action === 'product.deleted')
  assert.deepEqual([del.confirmedBy, del.pictures.removed, del.pictures.kept, del.counts.orders], [`${T} Admin`, 1, 2, 0])
  // the history still counts this week's 3 running (B is gone but its audit entry keeps the week)
  const next = await S.cardData(later)
  assert.equal(next.history.full >= 1, true)
})

test('cleanup never deletes a non-test product, a winner, or one never confirmed', opts, async () => {
  const past = new Date(Date.now() - DAY)
  const notTest = await create('Not Test')
  await M.Product.updateOne({ _id: notTest }, { $set: { testResult: 'lose', lifecycle: 'pending_delete', deleteAfter: past, isActive: false } })
  const winner = await create('Winner Guard')
  await M.Product.updateOne({ _id: winner }, { $set: { isTest: true, testResult: 'win', lifecycle: 'pending_delete', deleteAfter: past } })
  const noConfirm = await create('No Confirm')
  await M.Product.updateOne({ _id: noConfirm }, { $set: { isTest: true, lifecycle: 'pending_delete', deleteAfter: past } })
  await S.cleanupDue(Date.now())
  for (const id of [notTest, winner, noConfirm]) {
    const p = await raw(id)
    assert.notEqual(p, null)
    assert.equal(p.lifecycle, 'pending_delete')
  }
})

test('old products and old orders are byte-identical after all of this', opts, async () => {
  // open the pages that read them (admin lists, card, shop lists, reports)
  await Promise.all([
    http('GET', '/products/admin/all?limit=100'), http('GET', '/test-products/week'), http('GET', '/products?limit=48', undefined, { auth: false }),
    http('GET', `/reports/profit?from=${qToday()}&to=${qToday()}`), http('GET', '/orders?limit=50'), http('GET', '/sitemap.xml', undefined, { auth: false }),
  ])
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts)
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders)
})
