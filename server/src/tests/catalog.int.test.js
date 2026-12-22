// INTEGRATION TESTS (real MongoDB, a TEST database only): the weekly card's "Choose from catalog".
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database. Every record is named TEST_R11 and removed at the end (listed first).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R11'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }
const DAY = 24 * 3600 * 1000

let base, server, token, M, W
const ids = {}
let ipN = 1
const ip = () => `10.97.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`

async function http(method, path, body, { auth = true } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}
const raw = (id) => M.Product.collection.findOne({ _id: new mongoose.Types.ObjectId(String(id)) })
const card = async () => (await http('GET', '/test-products/week')).data
const list = async (q, page) => http('GET', `/test-products/catalog?q=${encodeURIComponent(q)}${page ? `&page=${page}` : ''}`)
const choose = (id, retest) => http('POST', '/test-products/choose', retest ? { id, retest: true } : { id })
const hash = (docs) => crypto.createHash('sha256').update(JSON.stringify(docs)).digest('hex')
let n = 0
async function mk(name, set = {}, extra = {}) {
  const p = await M.Product.create({ name: { en: `${T} ${name}`, ar: 'منتج' }, slug: `test-r11-${++n}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, price: 20, stock: 5, images: [{ url: `https://example.com/${n}.jpg` }], ...extra })
  if (Object.keys(set).length) await M.Product.updateOne({ _id: p._id }, { $set: set })
  return String(p._id)
}

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  W = await import('../utils/testWeek.js')
  M = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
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
  ids.oldProducts = hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  ids.oldOrders = hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray())
  assert.equal(await M.Product.countDocuments({ isTest: true }), 0, 'the test database has no test products before the test')
  const s = await M.Settings.findOne({ key: 'main' }).lean()
  ids.ws = W.weekOf(Date.now(), W.testSettings(s).weekStartsOn).start
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const prods = await M.Product.find({ 'name.en': new RegExp(`^${T}`) }).select('slug').lean()
  const audit = await M.Audit.countDocuments({ name: new RegExp(`^${T}`) })
  console.log(`[cleanup] ${T} records: ${prods.length} products (${prods.map((p) => p.slug).join(', ')}), ${audit} audit entries, 1 admin`)
  await M.Product.deleteMany({ _id: { $in: prods.map((p) => p._id) } })
  await M.Audit.deleteMany({ name: new RegExp(`^${T}`) })
  await M.Admin.deleteOne({ _id: ids.admin })
  await mongoose.disconnect()
})

test('catalog: admin only, strict query and body, safe search (regex characters, operators, very long text)', opts, async () => {
  assert.equal((await http('GET', '/test-products/catalog', undefined, { auth: false })).status, 401)
  assert.equal((await http('POST', '/test-products/choose', { id: '0'.repeat(24) }, { auth: false })).status, 401)
  for (const qs of ['q[$gt]=', 'q=a&q=b', `q=${'x'.repeat(101)}`, 'page=0', 'page=abc', 'page=1001', 'page=1&page=2', 'x=1', 'q[$regex]=.*']) {
    assert.equal((await http('GET', `/test-products/catalog?${qs}`)).status, 400, qs)
  }
  ids.weird = await mk('Weird (a+b)*[x].$ name')
  ids.plain = await mk('Plain lamp')
  const lit = await list('(a+b)*[x].$')
  assert.equal(lit.status, 200)
  assert.deepEqual(lit.data.items.map((x) => x.id), [ids.weird]) // a literal search, not a pattern
  assert.equal((await list('.*')).data.items.length, 0)
  assert.equal((await list('$gt')).data.items.length, 0)
  assert.equal((await list('\\')).status, 200)
  assert.equal((await list(`${T} PLAIN LAMP`)).data.items[0].id, ids.plain) // case-insensitive
  assert.deepEqual(Object.keys((await list(`${T} Plain`)).data.items[0]).sort(), ['id', 'image', 'lastTest', 'name', 'visibility']) // only what is needed
  for (const b of [{ id: { $gt: '' } }, { id: [ids.plain] }, { id: ids.plain, retest: 'true' }, { id: ids.plain, retest: false }, { id: ids.plain, isTest: true }, {}]) {
    assert.equal((await http('POST', '/test-products/choose', b)).status, 400, JSON.stringify(b))
  }
  assert.equal((await choose('0'.repeat(24))).status, 404)
  // the product form's admin read: login, valid id
  assert.equal((await http('GET', `/products/admin/${ids.plain}`, undefined, { auth: false })).status, 401)
  assert.equal((await http('GET', '/products/admin/abc')).status, 400)
  assert.equal((await http('GET', `/products/admin/${ids.plain}`)).data.slug, (await raw(ids.plain)).slug)
})

test('catalog: what is listed (visible, hidden, draft, winner, tested before) and what is not (archived, pending, "Not winning", this week)', opts, async () => {
  const fiveWeeksAgo = new Date(ids.ws.getTime() - 5 * 7 * DAY)
  ids.visible = await mk('Visible mug')
  ids.ads = await mk('Ads only bag', {}, { adsOnly: true })
  ids.draft = await mk('Draft lock', {}, { isActive: false })
  ids.winner = await mk('Old winner', { isTest: true, testWeekStart: fiveWeeksAgo, testAddedAt: fiveWeeksAgo, adsRunning: true, adsRunningAt: fiveWeeksAgo, testResult: 'win', testResultAt: fiveWeeksAgo })
  ids.tested = await mk('Tested before', { isTest: true, testWeekStart: fiveWeeksAgo, testAddedAt: fiveWeeksAgo, adsRunning: true, adsRunningAt: fiveWeeksAgo })
  ids.loser = await mk('Loser', { isTest: true, testWeekStart: fiveWeeksAgo, testResult: 'lose' })
  ids.archived = await mk('Archived one', { isTest: true, testWeekStart: fiveWeeksAgo, testResult: 'lose', lifecycle: 'archived', isActive: false })
  ids.pending = await mk('Pending one', { isTest: true, testWeekStart: fiveWeeksAgo, testResult: 'lose', lifecycle: 'pending_delete', deleteAfter: new Date(Date.now() + DAY), isActive: false })
  ids.plainArchived = await mk('Archived plain', { lifecycle: 'archived', isActive: false })
  const items = (await list(T)).data.items
  const by = Object.fromEntries(items.map((x) => [x.id, x]))
  for (const k of ['visible', 'ads', 'draft', 'winner', 'tested']) assert.ok(by[ids[k]], `${k} is listed`)
  for (const k of ['loser', 'archived', 'pending', 'plainArchived']) assert.equal(by[ids[k]], undefined, `${k} is not listed`)
  assert.deepEqual([by[ids.visible].visibility, by[ids.ads].visibility, by[ids.draft].visibility], ['visible', 'ads', 'draft'])
  assert.equal(by[ids.visible].lastTest, null) // never tested
  assert.deepEqual([by[ids.tested].lastTest.weeksAgo, by[ids.tested].lastTest.winner], [5, false])
  assert.equal(by[ids.winner].lastTest.winner, true)
  for (const k of ['loser', 'archived', 'pending']) assert.equal((await choose(ids[k])).status, 409, k)
})

test('choose: visibility kept, "Chosen from the catalog", one slot per product (double click, parallel), slot list refreshed', opts, async () => {
  const before = await raw(ids.visible)
  const r = await choose(ids.visible)
  assert.deepEqual([r.status, r.data.changed], [200, true])
  const p = await raw(ids.visible)
  assert.deepEqual([p.isTest, p.testFrom, p.adsRunning, p.isActive, p.adsOnly], [true, 'catalog', undefined, before.isActive, before.adsOnly])
  assert.equal(p.testWeekStart.getTime(), ids.ws.getTime())
  // double click: the second is refused with a clear message, nothing changes
  const again = await choose(ids.visible)
  assert.equal(again.status, 409)
  assert.match(again.data.message, /already in one of this week's slots/)
  assert.equal((await list(T)).data.items.some((x) => x.id === ids.visible), false) // not listed any more
  // two tabs / two admins at the same moment: ONE slot
  const both = await Promise.all([choose(ids.ads), choose(ids.ads), choose(ids.ads)])
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409, 409])
  const c = await card()
  assert.equal(c.added, 2)
  assert.deepEqual(c.slots.slice(0, 2).map((s) => [s.id, s.from, s.visibility]), [[ids.visible, 'catalog', 'visible'], [ids.ads, 'catalog', 'ads']])
  assert.equal(c.slots[2], null)
  // a page link and "Copy ad link" as for the other slots
  assert.match(c.slots[0].adPath, /^\/product\/test-r11-[\w-]+\?utm_source=meta&utm_medium=paid&utm_campaign=test-test-r11-/)
})

test('choose: a draft keeps its visibility (the card says draft); a winner needs the confirmation; a retest keeps the old week in the history', opts, async () => {
  assert.equal((await choose(ids.draft)).status, 200)
  let c = await card()
  assert.equal(c.slots[2].visibility, 'hidden') // the Dashboard shows "Draft: set it to Visible or Hidden (ads only)..."
  assert.equal((await raw(ids.draft)).isActive, false)
  assert.equal(c.added, 3) // all 3 slots full: the two buttons are gone (no empty slot)
  assert.equal(c.slots.some((s) => !s || s.removed), false)
  // a winner without the confirmation: refused, its result kept
  const w = await choose(ids.winner)
  assert.equal(w.status, 409)
  assert.match(w.data.message, /already won a test/)
  assert.equal((await raw(ids.winner)).testResult, 'win')
  // with the confirmation: the old result is cleared only now; still visible; an extra (the 3 slots are full)
  assert.equal((await choose(ids.winner, true)).status, 200)
  const wp = await raw(ids.winner)
  assert.deepEqual([wp.testResult, wp.testResultAt, wp.isTest, wp.testFrom, wp.isActive], [undefined, undefined, true, 'catalog', true])
  // a product tested 5 weeks ago, chosen again
  assert.equal((await choose(ids.tested)).status, 200)
  c = await card()
  assert.deepEqual(c.extras.map((x) => x.id), [ids.winner, ids.tested])
  const audit = await M.Audit.find({ action: 'product.retested', product: { $in: [ids.winner, ids.tested] } }).lean()
  assert.equal(audit.length, 2)
  assert.equal(audit.find((a) => String(a.product) === ids.winner).result, 'win')
  // the week 5 weeks ago had 2 products running: still counted in the history (the products moved, not the past)
  const hist = await M.Audit.countDocuments({ action: 'product.retested', adsRunning: true, testWeekStart: new Date(ids.ws.getTime() - 5 * 7 * DAY) })
  assert.equal(hist, 2)
})

test('a product deleted or archived while in a slot: "Product removed" with the two buttons again, no error', opts, async () => {
  // deleting a slot product: an extra moves up, so no empty slot yet
  assert.equal((await http('DELETE', `/products/${ids.visible}`)).status, 200)
  let c = await card()
  assert.deepEqual(c.slots.map((s) => s.id), [ids.ads, ids.draft, ids.winner])
  // delete two more: 2 left in the store, one slot says "Product removed"
  await http('DELETE', `/products/${ids.winner}`)
  await http('DELETE', `/products/${ids.tested}`)
  c = await card()
  assert.deepEqual(c.slots.slice(0, 2).map((s) => s.id), [ids.ads, ids.draft])
  assert.deepEqual(c.slots[2], { removed: true, name: `${T} Visible mug` })
  assert.equal(c.added, 2)
  // archived while in a slot (the cleanup can archive): its slot is "Product removed" too
  await M.Product.updateOne({ _id: ids.ads }, { $set: { lifecycle: 'archived', isActive: false } })
  c = await card()
  assert.deepEqual([c.slots[0].id, c.slots[1].removed, c.slots[2].removed], [ids.draft, true, true])
  assert.equal(c.added, 1)
  // filling it again: the new product takes the place, the "removed" note goes
  assert.equal((await choose(ids.plain)).status, 200)
  c = await card()
  assert.deepEqual([c.slots[0].id, c.slots[1].id, c.slots[2].removed], [ids.draft, ids.plain, true])
  // deleting a normal (non test) product writes nothing
  const before = await M.Audit.countDocuments({})
  await http('DELETE', `/products/${ids.weird}`)
  assert.equal(await M.Audit.countDocuments({}), before)
})

test('catalog pagination: 20 per page, no product twice', opts, async () => {
  for (let i = 0; i < 25; i++) await mk(`Page ${String(i).padStart(2, '0')}`)
  const p1 = (await list(`${T} Page`)).data
  const p2 = (await list(`${T} Page`, 2)).data
  assert.deepEqual([p1.items.length, p1.total, p1.pages, p1.hasMore, p1.pageSize], [20, 25, 2, true, 20])
  assert.deepEqual([p2.items.length, p2.hasMore, p2.page], [5, false, 2])
  assert.equal(new Set([...p1.items, ...p2.items].map((x) => x.id)).size, 25)
  assert.equal((await list(`${T} Page`, 3)).data.items.length, 0)
})

test('old products and old orders are byte-identical', opts, async () => {
  await Promise.all([card(), list(''), http('GET', '/products/admin/all?limit=100')])
  assert.equal(hash(await M.Product.collection.find({ 'name.en': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldProducts)
  assert.equal(hash(await M.Order.collection.find({ 'customer.name': { $not: /^TEST_/ } }).sort({ _id: 1 }).toArray()), ids.oldOrders)
})
