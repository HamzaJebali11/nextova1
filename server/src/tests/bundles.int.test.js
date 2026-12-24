// INTEGRATION TESTS (real MongoDB, a TEST database only): BUNDLE-ONLY products and PIECES SOLD BY VARIANT.
//   TEST_MONGO_URI=<uri of a database whose name ends with _test> npm run test:int
// Refuses any other database. Every record is named TEST_R8 and removed at the end (listed first).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import ExcelJS from 'exceljs'

const URI = process.env.TEST_MONGO_URI || ''
const dbName = (URI.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/) || [])[1] || ''
const SAFE = /_test$/.test(dbName) && !/live/i.test(dbName)
const T = 'TEST_R8'
const opts = { skip: SAFE ? false : 'TEST_MONGO_URI must point to a *_test database' }

let base, server, token, models, qToday, addDays
const ids = {}
let ipN = 1
const ip = () => `10.88.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`

async function http(method, path, body, { auth = true, raw = false } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip(), ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (raw) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) }
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}
let phoneN = 0
const customer = () => ({ name: `${T} Customer`, phone: `+9745514${String(1000 + phoneN++).padStart(4, '0')}`, zone: '55', street: '12', building: '7', area: 'Doha', areaKey: 'al-sadd' })
const shop = (items) => http('POST', '/orders', { customer: customer(), items }, { auth: false })
const manual = (items, extra = {}) => http('POST', '/manual-orders', { customer: customer(), items, ...extra })
const prod = (id) => models.Product.findById(id).select('stock variants soldCount price bundleOnly').lean()
const lastOrder = () => models.Order.findOne({ 'customer.name': `${T} Customer` }).sort({ _id: -1 }).lean()
const B3 = { qty: 3, price: 80, pieces: 4, badge: { en: 'Best value' }, desc: { en: '3 locks + 1 lock', ar: '3 أقفال + قفل' } }
const B1 = { qty: 1, price: 25, desc: { en: 'One lock', ar: 'قفل واحد' } }

before(async () => {
  if (!SAFE) return
  await mongoose.connect(URI)
  const routes = (await import('../routes.js')).default
  const { notFound, errorHandler } = await import('../middleware/error.js')
  ;({ qToday, addDays } = await import('../utils/dateRange.js'))
  models = {
    Product: (await import('../modules/products/product.model.js')).default,
    Order: (await import('../modules/orders/order.model.js')).default,
    Admin: (await import('../modules/auth/admin.model.js')).default,
    Settings: (await import('../modules/settings/settings.model.js')).default,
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
  await models.Settings.updateOne({ key: 'main' }, { $set: { deliveryFee: 15, freeDeliveryThreshold: 150, maxPerOrder: 0, holdFlagged: false } }, { upsert: true })
  const gift = await models.Product.create({ name: { en: `${T} Gift` }, slug: 'test-r8-gift', price: 0, stock: 50, isActive: true })
  ids.gift = gift._id
})

after(async () => {
  if (!SAFE) return
  server?.close()
  const list = {
    orders: await models.Order.find({ 'customer.name': new RegExp(`^${T}`) }).select('orderNumber').lean(),
    products: await models.Product.find({ 'name.en': new RegExp(`^${T}`) }).select('slug').lean(),
  }
  console.log(`[cleanup] TEST_R8 records: ${list.orders.length} orders (${list.orders.map((o) => o.orderNumber).join(', ')}), ${list.products.length} products (${list.products.map((p) => p.slug).join(', ')}), 1 admin`)
  await models.Order.deleteMany({ _id: { $in: list.orders.map((x) => x._id) } })
  await models.Product.deleteMany({ _id: { $in: list.products.map((x) => x._id) } })
  await models.Admin.deleteOne({ _id: ids.admin })
  if (ids.settingsExisted) await models.Settings.replaceOne({ key: 'main' }, ids.settingsBefore)
  else await models.Settings.deleteOne({ key: 'main' })
  await mongoose.disconnect()
})

const lockBody = (extra = {}) => ({
  name: { en: `${T} Lock`, ar: 'قفل' }, slug: 'test-r8-lock', costPrice: 10, stock: 20, isActive: true,
  bundleOnly: true, packs: [B3, B1],
  freeGift: { enabled: true, product: String(ids.gift), minQty: 8, qty: 1 }, ...extra,
})

// ---------------- 1b: the product form rules (server side) ----------------
test('product: bundle-only needs at least one valid bundle; price = the cheapest bundle; bad bundles refused', opts, async () => {
  let r = await http('POST', '/products', lockBody({ packs: [] }))
  assert.equal(r.status, 400, 'no bundles')
  r = await http('POST', '/products', lockBody({ packs: [{ ...B3, price: 0 }] }))
  assert.equal(r.status, 400, 'price 0')
  r = await http('POST', '/products', lockBody({ packs: [{ ...B3, desc: { en: 'x'.repeat(121) } }] }))
  assert.equal(r.status, 400, 'description over 120')
  r = await http('POST', '/products', lockBody({ packs: [B3, { ...B3, price: 90 }] }))
  assert.equal(r.status, 400, 'same size twice')
  r = await http('POST', '/products', lockBody({ packs: [{ ...B3, pieces: 101 }] }))
  assert.equal(r.status, 400, 'pieces over 100')
  r = await http('POST', '/products', lockBody({ bundleOnly: 'yes' }))
  assert.equal(r.status, 400, 'bundleOnly not a boolean')
  r = await http('POST', '/products', lockBody({ price: 1, packs: [B3, { ...B1, desc: { en: '<img src=x onerror=alert(1)>' } }] }))
  assert.equal(r.status, 201, JSON.stringify(r.data))
  ids.lock = r.data._id
  const p = await models.Product.findById(ids.lock).lean()
  assert.equal(p.price, 25) // the cheapest bundle, never the price sent
  assert.equal(p.bundleOnly, true)
  assert.equal(p.packs.find((x) => x.qty === 3).pieces, 4)
  assert.equal(p.packs.find((x) => x.qty === 1).desc.en, '<img src=x onerror=alert(1)>') // kept as text; React / esc() print it as text
})

// ---------------- 1c / 1e: orders ----------------
test('storefront: 2 x "3 + 1" = QAR 160, 8 pieces: stock 20 -> 12, sold +8, cost per piece, snapshot, gift at 8 pieces, free delivery', opts, async () => {
  const sold0 = (await prod(ids.lock)).soldCount || 0
  const gift0 = (await prod(ids.gift)).stock
  const r = await shop([{ productId: String(ids.lock), qty: 2, bundle: 3, price: 1, unitPrice: 1, total: 1 }]) // browser prices: ignored
  assert.equal(r.status, 201, JSON.stringify(r.data))
  assert.equal(r.data.total, 160) // 2 x 80, delivery free from 150
  const o = await lastOrder()
  const it = o.items.find((i) => String(i.product) === String(ids.lock))
  assert.equal(it.qty, 8)
  assert.equal(it.price, 20)
  assert.equal(it.cost, 10)
  assert.deepEqual({ qty: it.bundle.qty, pieces: it.bundle.pieces, count: it.bundle.count, price: it.bundle.price, desc: it.bundle.desc }, { qty: 3, pieces: 4, count: 2, price: 80, desc: { en: '3 locks + 1 lock', ar: '3 أقفال + قفل' } })
  const p = await prod(ids.lock)
  assert.equal(p.stock, 12)
  assert.equal(p.soldCount, sold0 + 8)
  assert.equal((await prod(ids.gift)).stock, gift0 - 1) // 8 pieces = 1 gift (from 8)
  ids.firstOrder = o._id
})

test('"Register an order" = storefront total; breakdown saved; the bundle is needed and must exist', opts, async () => {
  let r = await manual([{ productId: String(ids.lock), qty: 2, bundle: 3 }])
  assert.equal(r.status, 201, JSON.stringify(r.data))
  assert.equal(r.data.total, 160)
  assert.equal(r.data.autoTotal, 160)
  r = await manual([{ productId: String(ids.lock), qty: 1 }])
  assert.equal(r.status, 400, 'no bundle')
  r = await manual([{ productId: String(ids.lock), qty: 1, bundle: 2 }])
  assert.equal(r.status, 400, 'bundle size that does not exist')
})

test('invalid payloads and tampering are refused with clear messages', opts, async () => {
  const id = String(ids.lock)
  for (const bad of [{ bundle: '3' }, { bundle: 0 }, { bundle: 101 }, { bundle: [3] }, { bundle: 3.5 }, { bundle: { $gt: 0 } }]) {
    const r = await shop([{ productId: id, qty: 1, ...bad }])
    assert.equal(r.status, 400, JSON.stringify(bad))
  }
  let r = await shop([{ productId: id, qty: 1 }])
  assert.equal(r.status, 400)
  assert.match(r.data.message, /no longer available|bundle/i)
  r = await shop([{ productId: id, qty: 1, bundle: 2 }])
  assert.equal(r.status, 400)
  // a normal product refuses a bundle
  const pen = await models.Product.create({ name: { en: `${T} Pen` }, slug: 'test-r8-pen', price: 5, costPrice: 1, stock: 10, isActive: true })
  ids.pen = pen._id
  r = await shop([{ productId: String(pen._id), qty: 1, bundle: 3 }])
  assert.equal(r.status, 400)
})

test('max bundles of the same bundle (Round 9: maxBundlesPerPack, not maxPerOrder): 3 refused when 2, 2 accepted (8 pieces)', opts, async () => {
  await models.Product.updateOne({ _id: ids.lock }, { $set: { stock: 50 } })
  await models.Settings.updateOne({ key: 'main' }, { $set: { maxPerOrder: 2, maxBundlesPerPack: 2 } })
  try {
    let r = await shop([{ productId: String(ids.lock), qty: 3, bundle: 1 }])
    assert.equal(r.status, 400)
    assert.match(r.data.message, /at most 2 of the same bundle/)
    r = await shop([{ productId: String(ids.lock), qty: 2, bundle: 3 }])
    assert.equal(r.status, 201, JSON.stringify(r.data))
    assert.equal((await prod(ids.lock)).stock, 42) // 8 pieces taken (the pieces limit 2 does not block your bundles)
  } finally {
    await models.Settings.updateOne({ key: 'main' }, { $set: { maxPerOrder: 0 }, $unset: { maxBundlesPerPack: 1 } })
  }
})

test('stock in pieces: stock 3, "3 + 1" needs 4 -> refused, nothing taken; 3 x one lock accepted', opts, async () => {
  await models.Product.updateOne({ _id: ids.lock }, { $set: { stock: 3 } })
  let r = await shop([{ productId: String(ids.lock), qty: 1, bundle: 3 }])
  assert.ok([400, 409].includes(r.status), String(r.status))
  assert.equal((await prod(ids.lock)).stock, 3)
  r = await shop([{ productId: String(ids.lock), qty: 3, bundle: 1 }])
  assert.equal(r.status, 201, JSON.stringify(r.data))
  assert.equal((await prod(ids.lock)).stock, 0)
})

test('the LAST bundle bought twice at the same time: exactly one order, stock never negative', opts, async () => {
  await models.Product.updateOne({ _id: ids.lock }, { $set: { stock: 4 } })
  const [a, b] = await Promise.all([shop([{ productId: String(ids.lock), qty: 1, bundle: 3 }]), shop([{ productId: String(ids.lock), qty: 1, bundle: 3 }])])
  assert.equal([a.status, b.status].filter((s) => s === 201).length, 1, `${a.status} / ${b.status}`)
  assert.equal((await prod(ids.lock)).stock, 0)
  await models.Product.updateOne({ _id: ids.lock }, { $set: { stock: 50 } })
})

test('options: own bundles per option, product bundles otherwise; two option types (combination names)', opts, async () => {
  const r = await http('POST', '/products', {
    name: { en: `${T} Strap` }, slug: 'test-r8-strap', costPrice: 5, stock: 30, isActive: true, bundleOnly: true,
    packs: [{ qty: 2, price: 30, desc: { en: 'Pair' } }],
    variants: [{ name: 'Red', stock: 10, packs: [{ qty: 3, price: 50, pieces: 4, desc: { en: '3 + 1 red' } }] }, { name: 'Blue', stock: 20 }],
  })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  ids.strap = r.data._id
  let o = await shop([{ productId: ids.strap, variantName: 'Red', qty: 2, bundle: 3 }, { productId: ids.strap, variantName: 'Blue', qty: 1, bundle: 2 }])
  assert.equal(o.status, 201, JSON.stringify(o.data))
  assert.equal(o.data.total, 100 + 30 + 15) // 2 x 50 + 1 x 30 = 130 < 150: delivery 15
  const saved = await lastOrder()
  assert.equal(saved.total, 145)
  assert.deepEqual(saved.items.map((i) => [i.variantName, i.qty, i.bundle?.count]), [['Red', 8, 2], ['Blue', 2, 1]])
  const p = await prod(ids.strap)
  assert.deepEqual(p.variants.map((v) => v.stock), [2, 18])
  o = await shop([{ productId: ids.strap, variantName: 'Red', qty: 1, bundle: 2 }]) // the product pair is not Red's
  assert.equal(o.status, 400)
})

test('old products and old orders are never rewritten when opened, listed or edited elsewhere', opts, async () => {
  const rawP = { name: { en: `${T} Old` }, slug: 'test-r8-old', price: 30, stock: 5, isActive: true, packs: [{ qty: 3, price: 80 }], createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01') }
  const { insertedId } = await models.Product.collection.insertOne(rawP)
  const before = JSON.stringify(await models.Product.collection.findOne({ _id: insertedId }))
  assert.equal((await http('GET', `/products/admin/${insertedId}`)).status < 500, true)
  assert.equal((await http('GET', '/products/slug/test-r8-old', undefined, { auth: false })).status < 500, true)
  assert.equal((await http('GET', '/products?limit=50', undefined, { auth: false })).status, 200)
  assert.equal(JSON.stringify(await models.Product.collection.findOne({ _id: insertedId })), before)
  // an old product is still priced as before: 4 pieces = 80 + 30 = 110
  const r = await shop([{ productId: String(insertedId), qty: 4 }])
  assert.equal(r.status, 201, JSON.stringify(r.data))
  assert.equal(r.data.total, 110 + 15)
  const o = await lastOrder()
  assert.equal(o.items[0].bundle, undefined)
})

// ---------------- PART 2: pieces sold by variant ----------------
test('pieces by variant: delivered / pending / returned, cancelled never, "No option", totals = rows = Reports = Excel', opts, async () => {
  const mug = await models.Product.create({ name: { en: `${T} Mug` }, slug: 'test-r8-mug', price: 30, costPrice: 8, stock: 100, isActive: true,
    variants: [{ name: 'Red', stock: 40 }, { name: 'Blue', stock: 40, cost: 9 }] })
  const mk = async (items, status, extra = {}) => {
    const r = await manual(items)
    assert.equal(r.status, 201, JSON.stringify(r.data))
    const set = { status, ...extra }
    if (status === 'delivered') set.deliveredAt = new Date()
    if (status === 'returned') set['failure.at'] = new Date()
    await models.Order.updateOne({ _id: r.data.id }, { $set: set })
    return r.data.id
  }
  const m = String(mug._id)
  await mk([{ productId: m, variantName: 'Red', qty: 3 }], 'delivered') // Red 3 delivered, 90
  await mk([{ productId: m, variantName: 'Red', qty: 2 }, { productId: m, variantName: 'Blue', qty: 1 }], 'delivered') // Red 2 + Blue 1
  await mk([{ productId: m, variantName: 'Blue', qty: 4 }], 'new') // Blue 4 pending
  await mk([{ productId: m, variantName: 'Blue', qty: 2 }], 'returned') // Blue 2 returned
  await mk([{ productId: m, variantName: 'Red', qty: 7 }], 'cancelled') // never counted
  await mk([{ productId: String(ids.lock), qty: 1, bundle: 3 }], 'delivered') // the lock: 4 pieces, "No option"
  // an OLD order without an option name: "No option"
  await models.Order.collection.insertOne({ orderNumber: `${T}-OLD-2`, customer: { name: `${T} Customer`, phone: '+97455149999' }, items: [{ product: mug._id, name: 'Mug', price: 30, qty: 1, cost: 8 }], subtotal: 30, total: 45, status: 'delivered', deliveredAt: new Date(), createdAt: new Date(), updatedAt: new Date() })

  const to = qToday()
  const from = addDays(to, -1)
  const q = `from=${from}&to=${to}&compare=previous`
  const r = await http('GET', `/insights/pieces-by-variant?${q}`)
  assert.equal(r.status, 200, JSON.stringify(r.data))
  const row = r.data.products.find((p) => p.id === m)
  const v = Object.fromEntries(row.variants.map((x) => [x.name, x]))
  assert.deepEqual([v.Red.delivered, v.Red.pending, v.Red.returned, v.Red.orders], [5, 0, 0, 2])
  assert.deepEqual([v.Blue.delivered, v.Blue.pending, v.Blue.returned, v.Blue.orders], [1, 4, 2, 1])
  assert.deepEqual([v['No option'].delivered, v['No option'].revenue], [1, 30])
  assert.equal(v.Red.revenue, 150) // 5 x 30
  assert.equal(v.Red.profit, 110) // 150 - 5 x 8
  assert.equal(v.Blue.profit, 21) // 30 - 1 x 9
  assert.equal(v.Red.prevPieces, 0) // compare on: 0 before (n/a % on the screen)
  assert.equal(v.Red.stock, (await prod(mug._id)).variants.find((x) => x.name === 'Red').stock) // stock right now
  assert.equal(v.Red.daysLeft, Math.round((v.Red.stock / (5 / 2)) * 10) / 10) // stock / (5 pieces / 2 days)
  assert.equal(row.delivered, 7)
  assert.equal(row.delivered, row.variants.reduce((s, x) => s + x.delivered, 0))
  const lockRow = r.data.products.find((p) => p.id === String(ids.lock))
  assert.equal(lockRow.variants[0].name, 'No option')
  assert.ok(lockRow.delivered >= 4)
  // totals = sum of rows
  assert.equal(r.data.totals.delivered, r.data.products.reduce((s, p) => s + p.delivered, 0))
  // = Reports products (units delivered = variant pieces + free gift pieces of that product)
  const rep = await http('GET', `/reports/profit?from=${from}&to=${to}`)
  assert.equal(rep.status, 200)
  for (const p of r.data.products) {
    const gifts = r.data.extras.filter((x) => x.kind === 'gift' && x.product === p.id).reduce((s, x) => s + x.delivered, 0)
    const addons = r.data.extras.filter((x) => x.kind === 'addon' && x.product === p.id).reduce((s, x) => s + x.revenue, 0)
    const R = rep.data.products.find((x) => x.id === p.id)
    assert.equal(p.delivered + gifts, R ? R.units : 0, `units of ${p.name.en}`)
    assert.equal(Math.round((p.revenue + addons) * 100), Math.round((R ? R.revenue : 0) * 100), `revenue of ${p.name.en}`)
  }
  // product filter
  const one = await http('GET', `/insights/pieces-by-variant?${q}&product=${m}`)
  assert.deepEqual(one.data.products.map((p) => p.id), [m])
  // Excel: the sheet, the label in row 1, the file name with the range, the same totals
  const x = await http('GET', `/insights/pieces-by-variant.xlsx?${q}`, undefined, { raw: true })
  assert.equal(x.status, 200)
  assert.match(x.headers.get('content-disposition'), new RegExp(`pieces-by-variant-${from}_to_${to}-vs-`))
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(x.buf)
  const ws = wb.getWorksheet('Pieces by variant')
  assert.ok(ws)
  assert.match(String(ws.getRow(1).getCell(1).value), /delivered pieces by delivery date/)
  let totalRow = null
  ws.eachRow((rw) => { if (rw.getCell(1).value === 'TOTAL (all products)') totalRow = rw })
  assert.equal(totalRow.getCell(3).value, r.data.totals.delivered)
  const px = await http('GET', `/reports/profit.xlsx?from=${from}&to=${to}`, undefined, { raw: true })
  const wb2 = new ExcelJS.Workbook()
  await wb2.xlsx.load(px.buf)
  assert.ok(wb2.getWorksheet('Pieces by variant'))
})

test('pieces by variant: strict parameters and login', opts, async () => {
  const to = qToday()
  for (const bad of ['from=2026-02-30&to=2026-03-01', 'from=x&to=y', `from=${to}`, `from=${to}&to=${to}&compare=yesterday`, `from=${to}&to=${to}&product=abc`,
    `from=${to}&to=${to}&product[$ne]=1`, `from[]=${to}&to=${to}`, `from=${to}&to=${to}&hack=1`, `from=2020-01-01&to=${to}`]) {
    const r = await http('GET', `/insights/pieces-by-variant?${bad}`)
    assert.equal(r.status, 400, bad)
  }
  assert.equal((await http('GET', `/insights/pieces-by-variant?from=${to}&to=${to}`, undefined, { auth: false })).status, 401)
  const empty = await http('GET', '/insights/pieces-by-variant?from=2025-01-01&to=2025-01-02')
  assert.equal(empty.status, 200)
  assert.equal(empty.data.products.length, 0)
})
