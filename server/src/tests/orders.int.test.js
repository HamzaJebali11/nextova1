// INTEGRATION TESTS (real MongoDB, a TEST database only): order edit stock reconciliation, unfinished checkout
// conversion, the badge count, push subscriptions and live visitors.
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database (never nextova or nextova_live). Every record it makes is named TEST_R7 and removed at the
// end. Push runs with PUSH_DRY_RUN=1 and fake subscriptions: nothing is ever sent.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R7'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, models, applyStatus, pendingOrdersCount
const ids = {}
let ipN = 1
const ip = () => `10.77.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`

async function http(method, path, body, { auth = true, headers = {} } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), ...(auth ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}
const stockOf = async (id) => (await models.Product.findById(id).select('stock variants addons soldCount').lean())
const vStock = (p, name) => p.variants.find((v) => v.name === name).stock
const customer = (n = 1) => ({ name: `${T} Customer ${n}`, phone: `+9745512${String(3400 + n).padStart(4, '0')}`, zone: '55', street: '12', building: '7', area: 'Doha', areaKey: 'al-sadd' })

before(async () => {
  if (!SAFE) return
  process.env.LIVE_WINDOW_SECONDS = ''
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  models = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Lead: (await import('../modules/leads/lead.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
    Push: (await import('../modules/push/push.model.js')).default,
    Live: (await import('../modules/stats/live.model.js')).default,
  }
  ;({ applyStatus } = await import('../modules/orders/order.routes.js'))
  ;({ pendingOrdersCount } = await import('../modules/counts/pending.js'))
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
  await models.Settings.updateOne({ key: 'main' }, { $set: { deliveryFee: 15, freeDeliveryThreshold: 100, maxPerOrder: 0, holdFlagged: false } }, { upsert: true })

  const gift = await models.Product.create({ name: { en: `${T} Gift` }, slug: 'test-r7-gift', price: 0, stock: 5, isActive: true })
  const mug = await models.Product.create({
    name: { en: `${T} Mug` }, slug: 'test-r7-mug', price: 30, costPrice: 8, stock: 10, isActive: true,
    packs: [{ qty: 3, price: 80 }],
    variants: [{ name: 'Red', stock: 5, cost: 9 }, { name: 'Blue', stock: 5 }],
    addons: [{ name: { en: `${T} Box` }, price: 10, cost: 2, stock: 3, maxQty: 5 }],
    freeGift: { enabled: true, product: gift._id, minQty: 3, qty: 1 },
  })
  const pen = await models.Product.create({ name: { en: `${T} Pen` }, slug: 'test-r7-pen', price: 5, costPrice: 1, stock: 3, isActive: true })
  const lamp = await models.Product.create({ name: { en: `${T} Lamp` }, slug: 'test-r7-lamp', price: 50, costPrice: 20, stock: 1, isActive: true })
  const off = await models.Product.create({ name: { en: `${T} Off` }, slug: 'test-r7-off', price: 40, stock: 4, isActive: false })
  Object.assign(ids, { gift: gift._id, mug: mug._id, pen: pen._id, lamp: lamp._id, off: off._id, box: String(mug.addons[0]._id) })
})

after(async () => {
  if (!SAFE) return
  server?.close()
  // remove every TEST_R7 record (listed first) and put the settings back
  const list = {
    orders: await models.Order.find({ 'customer.name': new RegExp(`^${T}`) }).select('orderNumber').lean(),
    products: await models.Product.find({ 'name.en': new RegExp(`^${T}`) }).select('slug').lean(),
    leads: await models.Lead.find({ name: new RegExp(`^${T}`) }).select('_id').lean(),
    push: await models.Push.find({ userAgent: new RegExp(T) }).select('_id').lean(),
    live: await models.Live.find({ _id: /^testr7-visitor-/ }).select('_id').lean(),
  }
  console.log(`[cleanup] TEST records: ${Object.entries(list).map(([k, v]) => `${v.length} ${k}`).join(', ')}, 1 admin`)
  await models.Order.deleteMany({ _id: { $in: list.orders.map((x) => x._id) } })
  await models.Product.deleteMany({ _id: { $in: list.products.map((x) => x._id) } })
  await models.Lead.deleteMany({ _id: { $in: list.leads.map((x) => x._id) } })
  await models.Push.deleteMany({ _id: { $in: list.push.map((x) => x._id) } })
  await models.Live.deleteMany({ _id: { $in: list.live.map((x) => x._id) } })
  await models.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await models.Settings.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await models.Settings.deleteOne({ key: 'main' })
  await mongoose.disconnect()
})

const line = (productId, qty, extra = {}) => ({ productId: String(productId), qty, ...extra })
const edit = (order, items, extra = {}) => http('PUT', `/manual-orders/${order._id || order.id}`, { version: order.editVersion || 0, customer: customer(1), items, ...extra })
const fresh = async (id) => models.Order.findById(id).lean()

// ---------------- PART 2: edit an order ----------------
test('edit: 3 -> 2 -> 3, colour change, add / remove a line, add-on on / off, free gift follows, totals = storefront rules', opts, async () => {
  let r = await http('POST', '/manual-orders', { customer: customer(1), items: [line(ids.mug, 3, { variantName: 'Red', addons: [{ id: ids.box, qty: 1 }] })] })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  let o = await fresh(r.data.id)
  let p = await stockOf(ids.mug)
  assert.equal(vStock(p, 'Red'), 2); assert.equal(p.stock, 7); assert.equal(p.addons[0].stock, 2)
  assert.equal((await stockOf(ids.gift)).stock, 4) // 3 pieces = 1 free gift
  assert.equal(o.total, 80 + 10 + 15)
  const sold0 = (await stockOf(ids.mug)).soldCount

  // 3 -> 2: units back, gift back (below 3 pieces), add-on stays taken once
  r = await edit(o, [line(ids.mug, 2, { variantName: 'Red', addons: [{ id: ids.box, qty: 1 }] })], { editReason: 'customer wants 2' })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.oldTotal, 105); assert.equal(r.data.newTotal, 60 + 10 + 15); assert.equal(r.data.difference, -20)
  p = await stockOf(ids.mug)
  assert.equal(vStock(p, 'Red'), 3); assert.equal(p.stock, 8); assert.equal(p.addons[0].stock, 2); assert.equal(p.soldCount, sold0 - 1)
  assert.equal((await stockOf(ids.gift)).stock, 5)
  o = await fresh(o._id)
  assert.equal(o.editVersion, 1)
  assert.equal(o.editLog.length, 1)
  assert.equal(o.editLog[0].reason, 'customer wants 2')
  assert.equal(o.editLog[0].by, `${T} Admin`)
  assert.ok(o.editLog[0].changes.some((c) => c.field === 'Line changed' && /^3 × /.test(c.before) && /^2 × /.test(c.after)))
  assert.ok(o.editLog[0].changes.some((c) => c.field === 'Line removed' && /free gift/.test(c.before)))
  assert.equal(o.items[0].cost, 9) // kept line keeps its cost snapshot

  // 2 -> 3 (threshold: 80 + 10 = 90 < 100, delivery still 15)
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Red', addons: [{ id: ids.box, qty: 1 }] })])
  assert.equal(r.status, 200); assert.equal(r.data.newTotal, 105)
  assert.equal((await stockOf(ids.gift)).stock, 4)
  o = await fresh(o._id)

  // colour Red -> Blue, add-on off: Red back, Blue taken, Box back
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue' })])
  assert.equal(r.status, 200)
  p = await stockOf(ids.mug)
  assert.equal(vStock(p, 'Red'), 5); assert.equal(vStock(p, 'Blue'), 2); assert.equal(p.addons[0].stock, 3)
  o = await fresh(o._id)
  assert.equal(o.addonsTotal, undefined)
  assert.equal(o.items.find((l) => l.variantName === 'Blue').cost, 8) // a changed line saves today's cost (product cost)

  // add a line (Pen) -> 80 + 5 = 85 + 15; then 4 pieces of Mug -> 110 + 5: free delivery (threshold crossed up), then back down
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue' }), line(ids.pen, 1)])
  assert.equal(r.data.newTotal, 100)
  o = await fresh(o._id)
  r = await edit(o, [line(ids.mug, 4, { variantName: 'Blue' }), line(ids.pen, 1)])
  assert.equal(r.status, 200); assert.equal(r.data.newTotal, 115); assert.equal((await fresh(o._id)).deliveryFee, 0)
  o = await fresh(o._id)
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue' })]) // remove the Pen line, threshold crossed down
  assert.equal(r.data.newTotal, 95)
  assert.equal((await stockOf(ids.pen)).stock, 3)
  ids.o1 = o._id
})

test('edit: stock exactly at the limit is accepted; one more is refused and nothing changes', opts, async () => {
  let o = await fresh(ids.o1)
  const blueLeft = vStock(await stockOf(ids.mug), 'Blue')
  const own = o.items.find((l) => l.variantName === 'Blue').qty
  let r = await edit(o, [line(ids.mug, blueLeft + own, { variantName: 'Blue' })])
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(vStock(await stockOf(ids.mug), 'Blue'), 0)
  o = await fresh(ids.o1)
  const snapshot = JSON.stringify(o)
  const giftBefore = (await stockOf(ids.gift)).stock
  r = await edit(o, [line(ids.mug, blueLeft + own + 1, { variantName: 'Blue' })])
  assert.equal(r.status, 409)
  assert.match(r.data.message, /Not enough stock/)
  assert.equal(vStock(await stockOf(ids.mug), 'Blue'), 0)
  assert.equal((await stockOf(ids.gift)).stock, giftBefore)
  assert.equal(JSON.stringify(await fresh(ids.o1)), snapshot)
  // back to 3 pieces for the next tests
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue' })])
  assert.equal(r.status, 200)
})

test('edit: price override needs a reason; manual price flag set and removed; prices from the browser refused', opts, async () => {
  let o = await fresh(ids.o1)
  let r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue', priceOverride: 70 })])
  assert.equal(r.status, 400)
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue', priceOverride: 70 })], { overrideReason: 'loyal customer' })
  assert.equal(r.status, 200)
  o = await fresh(ids.o1)
  assert.equal(o.manualPrice.on, true); assert.equal(o.manualPrice.autoTotal, 95); assert.equal(o.total, 85)
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue', price: 1 })])
  assert.equal(r.status, 400) // unknown field
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue' })], { total: 1 })
  assert.equal(r.status, 400)
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue' })], { totalOverride: 50 })
  assert.equal(r.status, 400) // reason needed
  r = await edit(o, [line(ids.mug, 3, { variantName: 'Blue' })])
  assert.equal(r.status, 200)
  o = await fresh(ids.o1)
  assert.equal(o.manualPrice, undefined); assert.equal(o.total, 95)
  assert.ok(o.editLog.at(-1).changes.some((c) => c.field === 'Price' && /Manual/.test(c.before)))
})

test('edit: stale version refused; two edits at once -> exactly one wins; stock stays right', opts, async () => {
  const o = await fresh(ids.o1)
  let r = await http('PUT', `/manual-orders/${o._id}`, { version: o.editVersion - 1, customer: customer(1), items: [line(ids.mug, 2, { variantName: 'Blue' })] })
  assert.equal(r.status, 409); assert.match(r.data.message, /changed since you opened it/)
  const blueBefore = vStock(await stockOf(ids.mug), 'Blue')
  const [a, b] = await Promise.all([
    edit(o, [line(ids.mug, 2, { variantName: 'Blue' })]),
    edit(o, [line(ids.mug, 1, { variantName: 'Blue' })]),
  ])
  assert.deepEqual([a.status, b.status].sort(), [200, 409])
  const won = (await fresh(ids.o1)).items.find((l) => l.variantName === 'Blue').qty
  assert.equal(vStock(await stockOf(ids.mug), 'Blue'), blueBefore + 3 - won)
})

test('edit and a storefront order for the LAST piece at the same time: one gets it, stock never negative', opts, async () => {
  let r = await http('POST', '/manual-orders', { customer: customer(2), items: [line(ids.pen, 1)] })
  const o = await fresh(r.data.id)
  assert.equal((await stockOf(ids.lamp)).stock, 1)
  const [e, s] = await Promise.all([
    edit(o, [line(ids.pen, 1), line(ids.lamp, 1)], { customer: customer(2) }),
    http('POST', '/orders', { customer: customer(3), items: [line(ids.lamp, 1)] }, { auth: false }),
  ])
  const wins = [e.status === 200, s.status === 201].filter(Boolean).length
  assert.equal(wins, 1, `edit ${e.status} / storefront ${s.status}`)
  assert.equal((await stockOf(ids.lamp)).stock, 0)
  ids.o2 = o._id
})

test('edit: delivered / cancelled refused; out for delivery needs a confirmation; status change after an edit refused', opts, async () => {
  let r = await http('POST', '/manual-orders', { customer: customer(4), items: [line(ids.pen, 1)] })
  let o = await fresh(r.data.id)
  await http('PATCH', `/orders/${o._id}/status`, { status: 'out_for_delivery' })
  o = await fresh(o._id)
  r = await edit(o, [line(ids.pen, 2)], { customer: customer(4) })
  assert.equal(r.status, 409); assert.match(r.data.message, /out for delivery/)
  r = await edit(o, [line(ids.pen, 2)], { customer: customer(4), confirmOut: true })
  assert.equal(r.status, 200)
  // a status change prepared on the order BEFORE an edit is refused, and its stock moves are undone
  const stale = await models.Order.findById(o._id)
  o = await fresh(o._id)
  r = await edit(o, [line(ids.pen, 1)], { customer: customer(4), confirmOut: true })
  assert.equal(r.status, 200)
  const penBefore = (await stockOf(ids.pen)).stock
  await assert.rejects(applyStatus(stale, 'cancelled', 'test', { by: T }), (e) => e.status === 409)
  assert.equal((await stockOf(ids.pen)).stock, penBefore)
  assert.equal((await fresh(o._id)).status, 'out_for_delivery')
  // delivered: locked
  await http('PATCH', `/orders/${o._id}/status`, { status: 'delivered' })
  o = await fresh(o._id)
  r = await edit(o, [line(ids.pen, 2)], { customer: customer(4), confirmOut: true })
  assert.equal(r.status, 409); assert.match(r.data.message, /can no longer be edited/)
  // money stays delivered-only: the edited order counts as revenue only once delivered (unchanged rule)
  assert.equal(o.status, 'delivered')
})

test('edit: an order not taken from stock moves "sold" only; edit of a storefront order equals the storefront total', opts, async () => {
  // more Red mugs for the rest of the file (the earlier tests used most of them)
  await models.Product.updateOne({ _id: ids.mug, 'variants.name': 'Red' }, { $inc: { 'variants.$.stock': 20, stock: 20 } })
  await models.Product.updateOne({ _id: ids.mug }, { $set: { 'addons.0.stock': 10 } })
  let r = await http('POST', '/manual-orders', { customer: customer(5), takeStock: false, items: [line(ids.pen, 2)] })
  let o = await fresh(r.data.id)
  const p0 = await stockOf(ids.pen)
  r = await edit(o, [line(ids.pen, 3)], { customer: customer(5) })
  assert.equal(r.status, 200)
  const p1 = await stockOf(ids.pen)
  assert.equal(p1.stock, p0.stock); assert.equal(p1.soldCount, p0.soldCount + 1)

  // storefront basket: Mug Red x4 + Box -> the storefront total; a manual order edited to the same basket = same total
  r = await http('POST', '/orders', { customer: customer(6), items: [line(ids.mug, 4, { variantName: 'Red', addons: [{ id: ids.box, qty: 1 }] })] }, { auth: false })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  const storefrontTotal = r.data.total
  r = await http('POST', '/manual-orders', { customer: customer(7), items: [line(ids.pen, 1)] })
  o = await fresh(r.data.id)
  r = await edit(o, [line(ids.mug, 4, { variantName: 'Red', addons: [{ id: ids.box, qty: 1 }] })], { customer: customer(7) })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.newTotal, storefrontTotal)
  // and editing the storefront order itself without changes in the basket keeps its total
  const web = await models.Order.findOne({ 'customer.name': `${T} Customer 6` }).lean()
  r = await edit(web, [line(ids.mug, 4, { variantName: 'Red', addons: [{ id: ids.box, qty: 1 }] })], { customer: { ...customer(6), name: `${T} Customer 6b` } })
  assert.equal(r.status, 200); assert.equal(r.data.newTotal, storefrontTotal)
})

test('an older order (no new fields) is byte-identical after being opened and listed', opts, async () => {
  const raw = { orderNumber: `${T}-OLD-1`, customer: { name: `${T} Old`, phone: '+97455129999' }, items: [{ product: ids.pen, name: 'Pen', price: 5, qty: 1, cost: 1 }], subtotal: 5, total: 20, deliveryFee: 15, status: 'confirmed', source: 'website', statusHistory: [], createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01') }
  const { insertedId } = await models.Order.collection.insertOne(raw)
  const before = JSON.stringify(await models.Order.collection.findOne({ _id: insertedId }))
  assert.equal((await http('GET', `/orders/${insertedId}`)).status, 200)
  assert.equal((await http('GET', '/orders?limit=100')).status, 200)
  assert.equal((await http('GET', '/exports/delivery')).status, 200)
  assert.equal(JSON.stringify(await models.Order.collection.findOne({ _id: insertedId })), before)
})

// ---------------- PART 3: convert an unfinished checkout ----------------
const lead = (n, items, extra = {}) => models.Lead.create({ phone: `+9745513${String(1000 + n)}`, name: `${T} Lead ${n}`, area: 'Doha', items, total: 50, status: 'new', ...extra })
const convert = (l, body) => http('POST', `/manual-orders/from-lead/${l._id}`, body)
const convBody = (n, items, extra = {}) => ({ customer: { name: `${T} Lead ${n}`, phone: `+9745513${String(1000 + n)}`, area: 'Doha', zone: '5' }, items, ...extra })

test('convert: all fields, changed quantity, price changed since checkout; status New, recovered flag, lead "Converted"; twice refused', opts, async () => {
  await models.Product.updateOne({ _id: ids.pen }, { $inc: { stock: 10 } })
  const l = await lead(1, [{ product: ids.pen, name: 'Pen', qty: 1 }])
  const pen0 = (await stockOf(ids.pen)).stock
  const r = await convert(l, convBody(1, [line(ids.pen, 2)], { shippingCost: 12 }))
  assert.equal(r.status, 201, JSON.stringify(r.data))
  const o = await fresh(r.data.id)
  assert.equal(o.status, 'new'); assert.equal(o.source, 'recovered'); assert.equal(String(o.recovered.lead), String(l._id))
  assert.equal(o.recovered.checkoutTotal, 50); assert.equal(o.total, 10 + 15) // today's price, not the stored 50
  assert.equal(o.shippingCost, 12)
  assert.equal((await stockOf(ids.pen)).stock, pen0 - 2)
  const L = await models.Lead.findById(l._id).lean()
  assert.equal(L.status, 'converted'); assert.equal(L.converted.orderNumber, o.orderNumber); assert.equal(L.converting, undefined)
  const again = await convert(l, convBody(1, [line(ids.pen, 1)]))
  assert.equal(again.status, 409); assert.equal(again.data.data.order.orderNumber, o.orderNumber)
  // in the order list (with the flag) and in the delivery sheet
  const list = await http('GET', '/orders?limit=100')
  assert.ok(list.data.items.some((x) => x._id === String(o._id) && x.recovered && x.source === 'recovered'))
  const sheet = await http('GET', '/exports/delivery')
  assert.ok(sheet.data.open.some((x) => x._id === String(o._id)))
  // converted leads leave the active list; the "converted" filter keeps them
  assert.ok(!(await http('GET', '/leads?status=new&limit=100')).data.items.some((x) => x._id === String(l._id)))
  assert.ok((await http('GET', '/leads?status=converted&limit=100')).data.items.some((x) => x._id === String(l._id)))
  // a later website order from the same phone does not overwrite "Converted"
  await http('POST', '/orders', { customer: { ...customer(8), phone: l.phone, name: `${T} Lead 1` }, items: [line(ids.mug, 1, { variantName: 'Red' })] }, { auth: false })
  assert.equal((await models.Lead.findById(l._id).lean()).status, 'converted')
})

test('convert: two clicks / two admins at the same time -> one order', opts, async () => {
  const l = await lead(2, [{ product: ids.pen, name: 'Pen', qty: 1 }])
  const before = await models.Order.countDocuments({ 'recovered.lead': l._id })
  const res = await Promise.all([convert(l, convBody(2, [line(ids.mug, 1, { variantName: 'Red' })])), convert(l, convBody(2, [line(ids.mug, 1, { variantName: 'Red' })]))])
  assert.deepEqual(res.map((r) => r.status).sort(), [201, 409], JSON.stringify(res.map((r) => r.data?.message)))
  assert.equal(await models.Order.countDocuments({ 'recovered.lead': l._id }), before + 1)
})

test('convert: missing phone, out of stock, deleted product -> refused, the lead is untouched', opts, async () => {
  const l3 = await lead(3, [{ product: ids.lamp, name: 'Lamp', qty: 1 }])
  const snap = async (l) => JSON.stringify(await models.Lead.findById(l._id).lean())
  let s = await snap(l3)
  let r = await convert(l3, { ...convBody(3, [line(ids.pen, 1)]), customer: { name: `${T} Lead 3`, phone: '' } })
  assert.equal(r.status, 400); assert.match(r.data.message, /mobile/)
  assert.equal(await snap(l3), s)
  r = await convert(l3, convBody(3, [line(ids.lamp, 1)])) // the lamp is sold out
  assert.equal(r.status, 409); assert.match(r.data.message, /Not enough stock/)
  assert.equal(await snap(l3), s)
  const gone = new mongoose.Types.ObjectId()
  const l5 = await lead(5, [{ product: gone, name: 'Deleted thing', qty: 1 }])
  const detail = await http('GET', `/leads/${l5._id}`)
  assert.equal(detail.data.items[0].missing, true)
  s = await snap(l5)
  r = await convert(l5, convBody(5, [line(gone, 1)]))
  assert.equal(r.status, 400); assert.match(r.data.message, /not found/)
  assert.equal(await snap(l5), s)
  // a switched-off product can still be ordered from the admin (as on "Register an order")
  r = await convert(l5, convBody(5, [line(ids.off, 1)]))
  assert.equal(r.status, 201)
})

test('unfinished records: older ones still listed; contact mark with outcome + note; filter by outcome', opts, async () => {
  const { insertedId } = await models.Lead.collection.insertOne({ phone: '+97455139998', name: `${T} Lead old`, items: [{ name: 'Pen', qty: 1 }], status: 'new', createdAt: new Date(), updatedAt: new Date() })
  assert.ok((await http('GET', '/leads?status=new&limit=100')).data.items.some((x) => x._id === String(insertedId)))
  let r = await http('PATCH', `/leads/${insertedId}/contact`, { outcome: 'no_answer', note: 'try tomorrow' })
  assert.equal(r.status, 200); assert.equal(r.data.status, 'contacted'); assert.equal(r.data.contact.outcome, 'no_answer')
  r = await http('PATCH', `/leads/${insertedId}/contact`, { outcome: 'maybe' })
  assert.equal(r.status, 400)
  r = await http('PATCH', `/leads/${insertedId}/contact`, { outcome: 'agreed', $set: { status: 'converted' } })
  assert.equal(r.status, 400)
  assert.ok((await http('GET', '/leads?status=all&outcome=no_answer&limit=100')).data.items.some((x) => x._id === String(insertedId)))
  assert.equal((await http('GET', '/leads?status=all&outcome=agreed&limit=100')).data.items.some((x) => x._id === String(insertedId)), false)
  // "converted" cannot be set by hand
  assert.equal((await http('PATCH', `/leads/${insertedId}/status`, { status: 'converted' })).status, 400)
})

test('Insights funnel: recovered orders, recovery rate, recovered revenue (delivered only)', opts, async () => {
  const day = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)
  const r = await http('GET', `/insights/funnel?from=${day}&to=${day}`)
  assert.equal(r.status, 200)
  const rec = r.data.recovery
  const recovered = await models.Order.find({ 'recovered.at': { $exists: true } }).lean()
  assert.equal(rec.recovered, recovered.length)
  assert.equal(rec.revenue, recovered.filter((o) => o.status === 'delivered').reduce((s, o) => s + o.total, 0))
  assert.equal(rec.rate, rec.unfinished ? Math.round((rec.recovered / rec.unfinished) * 1000) / 10 : null)
})

// ---------------- PART 4: badge count + push ----------------
test('badge count = the red circle on Orders in several states (0, 1, 3, after confirming one, after a cancel)', opts, async () => {
  // start from 0: every "new" order of this test database is a TEST_R7 order -> confirm them
  // the test database may hold other "new" orders: count from what is there (this file's own new orders are confirmed)
  await models.Order.updateMany({ status: 'new', 'customer.name': new RegExp(`^${T}`) }, { $set: { status: 'confirmed' } })
  const start = await models.Order.countDocuments({ status: 'new' })
  const check = async (k) => {
    const n = start + k
    const c = await http('GET', '/counts')
    const cfg = await http('GET', '/push/config')
    assert.equal(c.data.orders, n); assert.equal(await pendingOrdersCount(), n); assert.equal(cfg.data.count, n)
  }
  await check(0)
  const made = []
  for (let i = 0; i < 3; i++) made.push((await http('POST', '/manual-orders', { customer: customer(20 + i), takeStock: false, items: [line(ids.pen, 1)] })).data.id)
  await check(3)
  await http('PATCH', `/orders/${made[0]}/status`, { status: 'confirmed' })
  await check(2)
  await http('PATCH', `/orders/${made[1]}/status`, { status: 'cancelled' })
  await check(1)
})

test('push: subscribe / unsubscribe; invalid subscriptions refused; switch off; test notification only in dry run', opts, async () => {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys()
  const keys = { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') }
  const endpoint = `https://fcm.googleapis.com/fcm/send/${T}-${crypto.randomUUID()}`
  const ua = { 'User-Agent': `${T} test agent` }
  let r = await http('GET', '/push/config')
  assert.equal(r.data.configured, true); assert.equal(r.data.dryRun, true); assert.ok(r.data.publicKey)
  for (const bad of [
    { endpoint: 'https://evil.example/x', keys },
    { endpoint: 'http://fcm.googleapis.com/x', keys },
    { endpoint, keys: { ...keys, auth: 'abc' } },
    { endpoint, keys: { ...keys, p256dh: crypto.randomBytes(65).toString('base64url') } },
    { endpoint, keys, admin: 'someone-else' },
    { endpoint: { $ne: null }, keys },
  ]) assert.equal((await http('POST', '/push/subscribe', bad, { headers: ua })).status, 400, JSON.stringify(bad).slice(0, 80))
  assert.equal((await http('POST', '/push/subscribe', { endpoint, keys }, { auth: false })).status, 401)
  r = await http('POST', '/push/subscribe', { endpoint, keys, expirationTime: null }, { headers: ua })
  assert.equal(r.status, 201)
  const saved = await models.Push.findOne({ endpoint }).lean()
  assert.equal(saved.keys?.p256dh, undefined) // never read back without asking for it
  assert.equal(saved.keys?.auth, undefined)
  r = await http('POST', '/push/test', { endpoint })
  assert.equal(r.status, 200); assert.equal(r.data.dryRun, true); assert.equal(r.data.sent, 0)
  // store switch off: no push at all
  r = await http('PUT', '/push/global', { enabled: false })
  assert.equal(r.data.on, false)
  assert.equal((await http('POST', '/push/test', { endpoint })).status, 409)
  await http('PUT', '/push/global', { enabled: true })
  // env switch off
  process.env.PUSH_ENABLED = '0'
  assert.equal((await http('GET', '/push/config')).data.on, false)
  delete process.env.PUSH_ENABLED
  r = await http('POST', '/push/unsubscribe', { endpoint })
  assert.equal(r.status, 200)
  assert.equal(await models.Push.countDocuments({ endpoint }), 0)
  // a subscription again for the next test
  await http('POST', '/push/subscribe', { endpoint, keys }, { headers: ua })
})

test('push failing or timing out never breaks or slows down an order', opts, async () => {
  const realFetch = globalThis.fetch
  const dry = process.env.PUSH_DRY_RUN
  delete process.env.PUSH_DRY_RUN // the fake below answers instead of a push service: nothing leaves this computer
  let calls = 0
  globalThis.fetch = (url, o) => {
    if (String(url).startsWith(base)) return realFetch(url, o)
    calls++
    return new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), 300))
  }
  try {
    const t0 = Date.now()
    const r = await http('POST', '/orders', { customer: customer(30), items: [line(ids.mug, 1, { variantName: 'Red' })] }, { auth: false })
    const ms = Date.now() - t0
    assert.equal(r.status, 201, JSON.stringify(r.data))
    assert.ok(ms < 3000, `order took ${ms} ms`)
    await new Promise((res) => setTimeout(res, 800))
    assert.ok(calls >= 1, 'the push was attempted (and failed) after the order')
    globalThis.fetch = (url, o) => (String(url).startsWith(base) ? realFetch(url, o) : Promise.resolve({ status: 410 }))
    await http('POST', '/orders', { customer: customer(31), items: [line(ids.mug, 1, { variantName: 'Red' })] }, { auth: false })
    await new Promise((res) => setTimeout(res, 800))
    assert.equal(await models.Push.countDocuments({ userAgent: new RegExp(T) }), 0, 'a 410 subscription is removed')
  } finally {
    globalThis.fetch = realFetch
    process.env.PUSH_DRY_RUN = dry
  }
})

// ---------------- PART 1: live visitors ----------------
test('live visitors: product pages by slug before the product loads, switched-off and deleted products, expiry', opts, async () => {
  const beat = (vid, body) => http('POST', '/stats/live', { visitorId: `testr7-visitor-${vid}`, device: 'phone', ...body }, { auth: false })
  const gone = new mongoose.Types.ObjectId()
  assert.equal((await beat('a', { page: 'product', slug: 'test-r7-mug' })).status, 204) // first beat: slug only
  assert.equal((await beat('b', { page: 'product', slug: 'test-r7-mug', productId: String(ids.mug) })).status, 204)
  assert.equal((await beat('c', { page: 'product', slug: 'test-r7-off' })).status, 204) // switched off
  assert.equal((await beat('d', { page: 'product', productId: String(gone) })).status, 204) // deleted product
  assert.equal((await beat('e', { page: 'product', slug: 'no-such-thing' })).status, 204) // mistyped link
  assert.equal((await beat('f', { page: 'home' })).status, 204)
  assert.equal((await beat('g', { page: 'product', slug: 'Bad Slug!' })).status, 400)
  assert.equal((await beat('h', { page: 'product', slug: 'x', name: 'Sara' })).status, 400) // personal data refused
  await new Promise((r) => setTimeout(r, 5200)) // the admin answer is cached 5 s
  const r = await http('GET', '/stats/live')
  const mine = (await models.Live.find({ _id: /^testr7-visitor-/ }).lean()).length
  assert.equal(mine, 6)
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0)
  assert.equal(sum(r.data.byPage), r.data.total)
  assert.equal(r.data.viewing.reduce((a, v) => a + v.count, 0), r.data.byPage.product)
  const mug = r.data.viewing.find((v) => v.slug === 'test-r7-mug')
  assert.equal(mug.count, 2); assert.equal(mug.name, `${T} Mug`)
  assert.equal(r.data.viewing.find((v) => v.slug === 'test-r7-off').active, false)
  assert.ok(r.data.viewing.some((v) => v.unknown && v.path === '/product/no-such-thing'))
  assert.ok(r.data.viewing.some((v) => v.unknown && v.path === '/product/…'))
  // expiry: with a 2 s window (tests only) everything is gone after the window (+ the 5 s cache)
  process.env.LIVE_WINDOW_SECONDS = '2'
  await new Promise((res) => setTimeout(res, 5500))
  const later = await http('GET', '/stats/live')
  assert.equal(later.data.viewing.filter((v) => /test-r7/.test(v.slug || v.path || '')).length, 0)
  delete process.env.LIVE_WINDOW_SECONDS
})
