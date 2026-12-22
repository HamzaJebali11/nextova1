// PIECES SOLD BY VARIANT (Insights "Stock and batches" tab, Reports, Excel, product view, Dashboard best seller).
// ONE aggregation pipeline: a single $match (indexes status+deliveredAt, status+failure.at, status+createdAt) then
// $facet (product lines / add-ons). Pieces = order line qty, which is already the REAL number of pieces (a bundle line
// of "3 + 1" x 2 is saved as 8). The option is the name SAVED on the line (variantName), never today's product.
//   delivered pieces: delivered orders, by DELIVERY date (older orders without it: their last update, like Reports)
//   pending pieces:   open orders (new, needs confirmation, confirmed, processing, out for delivery), by ORDER date
//   returned/failed:  "Failed / returned" orders, by FAILURE date (older: their last update)
//   cancelled orders: never counted
// Delivered revenue = line price x pieces (add-ons apart, in their own table; free gifts apart too), so for every product
// Σ variant revenue + its add-ons = the product revenue of Reports, and Σ variant pieces + its gift pieces = its units.
// Profit on units sold = delivered revenue - base cost x delivered pieces (cost saved on the line; none saved: the
// product's base cost, exactly like Reports). Ad spend is not in it (it is in Reports and the batch profit).
import mongoose from 'mongoose'
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import { cached } from '../analytics/charts.js'
import { addDays, daysIn, startOf } from '../../utils/dateRange.js'
import { archivedLabels } from '../../utils/visibility.js'

export const OPEN_STATUSES = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
export const NO_OPTION = 'No option'
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const r1 = (n) => Math.round(n * 10) / 10
const day = (expr) => ({ $dateToString: { format: '%Y-%m-%d', date: expr, timezone: 'Asia/Qatar' } })

// r = { from, to, prev: { from, to } | null } (utils/dateRange.js parseRange); product = an id (optional)
export function piecesByVariant(r, { product = null } = {}) {
  const key = `ins:pv:${r.from}:${r.to}:${r.prev ? `${r.prev.from}:${r.prev.to}` : '-'}:${product || ''}`
  return cached(key, () => compute(r, product), 30000)
}

async function compute(r, product) {
  const first = r.prev && r.prev.from < r.from ? r.prev.from : r.from
  const last = r.prev && r.prev.to > r.to ? r.prev.to : r.to
  const S = startOf(first)
  const E = startOf(addDays(last, 1))
  const pid = product ? new mongoose.Types.ObjectId(String(product)) : null
  const span = { $gte: S, $lt: E }
  const match = {
    $or: [
      { status: 'delivered', deliveredAt: span },
      { status: 'delivered', deliveredAt: null, updatedAt: span },
      { status: 'returned', 'failure.at': span },
      { status: 'returned', 'failure.at': null, updatedAt: span },
      { status: { $in: OPEN_STATUSES }, createdAt: span },
    ],
    ...(pid ? { 'items.product': pid } : {}),
  }
  const [out] = await Order.aggregate([
    { $match: match },
    {
      $project: {
        k: { $switch: { branches: [{ case: { $eq: ['$status', 'delivered'] }, then: 'd' }, { case: { $eq: ['$status', 'returned'] }, then: 'r' }], default: 'p' } },
        day: {
          $switch: {
            branches: [
              { case: { $eq: ['$status', 'delivered'] }, then: day({ $ifNull: ['$deliveredAt', '$updatedAt'] }) },
              { case: { $eq: ['$status', 'returned'] }, then: day({ $ifNull: ['$failure.at', '$updatedAt'] }) },
            ],
            default: day('$createdAt'),
          },
        },
        'items.product': 1, 'items.variantName': 1, 'items.qty': 1, 'items.price': 1, 'items.cost': 1, 'items.addons': 1,
      },
    },
    { $unwind: '$items' },
    ...(pid ? [{ $match: { 'items.product': pid } }] : []),
    {
      $facet: {
        lines: [{
          $group: {
            _id: { p: '$items.product', v: { $ifNull: ['$items.variantName', ''] }, k: '$k', day: '$day', g: { $lte: [{ $ifNull: ['$items.price', 0] }, 0] } },
            pieces: { $sum: { $ifNull: ['$items.qty', 0] } },
            revenue: { $sum: { $multiply: [{ $ifNull: ['$items.price', 0] }, { $ifNull: ['$items.qty', 0] }] } },
            cost: { $sum: { $multiply: [{ $ifNull: ['$items.cost', 0] }, { $ifNull: ['$items.qty', 0] }] } },
            noCost: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$items.cost', 0] }, 0] }, 0, { $ifNull: ['$items.qty', 0] }] } },
            orders: { $addToSet: '$_id' },
          },
        }],
        addons: [
          { $unwind: '$items.addons' },
          {
            $group: {
              _id: { p: '$items.product', name: '$items.addons.name', k: '$k', day: '$day' },
              qty: { $sum: { $ifNull: ['$items.addons.qty', 0] } },
              revenue: { $sum: { $multiply: [{ $ifNull: ['$items.addons.price', 0] }, { $ifNull: ['$items.addons.qty', 0] }] } },
            },
          },
        ],
      },
    },
  ]).option({ maxTimeMS: 15000 })

  const inCur = (d) => d >= r.from && d <= r.to
  const inPrev = (d) => !!r.prev && d >= r.prev.from && d <= r.prev.to
  const ids = [...new Set([...out.lines, ...out.addons].map((x) => String(x._id.p)).filter((x) => x && x !== 'null'))]
  const prods = await Product.find({ _id: { $in: ids } }).select('+costPrice name lifecycle stock variants.name variants.stock variants.enabled').lean().then(archivedLabels)
  const P = new Map(prods.map((p) => [String(p._id), p]))

  const rows = new Map() // product -> variant -> numbers
  const gifts = new Map()
  const blank = () => ({ delivered: 0, pending: 0, returned: 0, revenue: 0, cost: 0, orders: new Set(), prevPieces: 0, prevRevenue: 0 })
  for (const x of out.lines) {
    const pidS = x._id.p ? String(x._id.p) : 'deleted'
    const v = x._id.v || ''
    const target = x._id.g ? gifts : rows
    if (!target.has(pidS)) target.set(pidS, new Map())
    const m = target.get(pidS)
    if (!m.has(v)) m.set(v, blank())
    const o = m.get(v)
    const unitCost = Number(P.get(pidS)?.costPrice) || 0
    if (inCur(x._id.day)) {
      if (x._id.k === 'd') {
        o.delivered += x.pieces
        o.revenue += x.revenue
        o.cost += x.cost + x.noCost * unitCost
        for (const id of x.orders) o.orders.add(String(id))
      } else if (x._id.k === 'p') o.pending += x.pieces
      else o.returned += x.pieces
    }
    if (x._id.k === 'd' && inPrev(x._id.day)) { o.prevPieces += x.pieces; o.prevRevenue += x.revenue }
  }

  const days = daysIn(r.from, r.to)
  const nameOf = (id) => P.get(id)?.name || { en: 'Deleted product', ar: 'منتج محذوف' }
  const stockOf = (p, v) => {
    if (!p) return null
    const list = p.variants || []
    if (!v) return list.length ? null : Number(p.stock) || 0
    const found = list.find((x) => x.name === v)
    return found ? Number(found.stock) || 0 : null // an option renamed or removed since: no stock to show
  }
  const finish = (o, stock) => {
    const rate = o.delivered / days
    return {
      delivered: o.delivered, pending: o.pending, returned: o.returned, orders: o.orders.size,
      revenue: r2(o.revenue), cost: r2(o.cost), profit: r2(o.revenue - o.cost),
      prevPieces: r.prev ? o.prevPieces : null, prevRevenue: r.prev ? r2(o.prevRevenue) : null,
      stock, daysLeft: stock === null || rate <= 0 ? null : r1(stock / rate),
    }
  }

  const products = [...rows.entries()].map(([id, m]) => {
    const p = P.get(id)
    const variants = [...m.entries()].map(([v, o]) => ({ name: v || NO_OPTION, noOption: !v, ...finish(o, stockOf(p, v)) }))
      .sort((a, b) => b.delivered - a.delivered || b.pending - a.pending || a.name.localeCompare(b.name))
    const sum = (k) => variants.reduce((s, x) => s + (x[k] || 0), 0)
    const orders = new Set([...m.values()].flatMap((o) => [...o.orders])).size
    return {
      id, name: nameOf(id), variants,
      delivered: sum('delivered'), pending: sum('pending'), returned: sum('returned'), orders,
      revenue: r2(sum('revenue')), cost: r2(sum('cost')), profit: r2(sum('revenue') - sum('cost')),
      prevPieces: r.prev ? sum('prevPieces') : null, prevRevenue: r.prev ? r2(sum('prevRevenue')) : null,
      // with options: the sum of the options' stock (what can still be sold); without: the product stock
      stock: !p ? null : (p.variants || []).length ? p.variants.reduce((n, x) => n + (x.enabled === false ? 0 : Number(x.stock) || 0), 0) : Number(p.stock) || 0,
    }
  }).sort((a, b) => b.delivered - a.delivered || b.pending - a.pending)

  const giftRows = [...gifts.entries()].flatMap(([id, m]) => [...m.entries()].map(([v, o]) => ({
    kind: 'gift', product: id, productName: nameOf(id), name: v || NO_OPTION, delivered: o.delivered, pending: o.pending, returned: o.returned, revenue: 0,
  })))
  const add = new Map()
  for (const x of out.addons) {
    const id = x._id.p ? String(x._id.p) : 'deleted'
    const k = `${id}|${x._id.name || ''}`
    const o = add.get(k) || { kind: 'addon', product: id, productName: nameOf(id), name: x._id.name || 'Add-on', delivered: 0, pending: 0, returned: 0, revenue: 0 }
    if (inCur(x._id.day)) {
      if (x._id.k === 'd') { o.delivered += x.qty; o.revenue += x.revenue } else if (x._id.k === 'p') o.pending += x.qty
      else o.returned += x.qty
    }
    add.set(k, o)
  }
  const extras = [...[...add.values()].map((o) => ({ ...o, revenue: r2(o.revenue) })), ...giftRows]
    .filter((o) => o.delivered || o.pending || o.returned)
    .sort((a, b) => b.delivered - a.delivered)

  const tot = (k) => products.reduce((s, x) => s + (x[k] || 0), 0)
  return {
    from: r.from, to: r.to, prev: r.prev || null, days,
    products,
    extras,
    totals: {
      delivered: tot('delivered'), pending: tot('pending'), returned: tot('returned'),
      revenue: r2(tot('revenue')), cost: r2(tot('cost')), profit: r2(tot('revenue') - tot('cost')),
      prevPieces: r.prev ? tot('prevPieces') : null, prevRevenue: r.prev ? r2(tot('prevRevenue')) : null,
      orders: new Set([...rows.values()].flatMap((m) => [...m.values()].flatMap((o) => [...o.orders]))).size,
    },
  }
}

// the Excel sheet "Pieces by variant": row 1 = the date label (as on the screen), row 2 = the column names
export function addPiecesSheet(wb, data, label) {
  const ws = wb.addWorksheet('Pieces by variant')
  ws.columns = [
    { key: 'product', width: 30 }, { key: 'variant', width: 22 }, { key: 'delivered', width: 12 }, { key: 'pending', width: 11 },
    { key: 'returned', width: 12 }, { key: 'orders', width: 10 }, { key: 'revenue', width: 14 }, { key: 'cost', width: 12 },
    { key: 'profit', width: 14 }, { key: 'prev', width: 14 }, { key: 'stock', width: 10 }, { key: 'days', width: 12 },
  ]
  ws.addRow([label])
  ws.addRow(['Product', 'Option', 'Delivered pieces', 'Pending pieces', 'Returned / failed', 'Delivered orders', 'Delivered revenue (QAR)',
    'Base cost (QAR)', 'Profit on units sold (QAR)', 'Delivered pieces, compared period', 'Stock left', 'Days of stock left'])
  for (const p of data.products) {
    for (const v of p.variants) {
      ws.addRow({ product: p.name?.en || '', variant: v.name, delivered: v.delivered, pending: v.pending, returned: v.returned, orders: v.orders,
        revenue: v.revenue, cost: v.cost, profit: v.profit, prev: v.prevPieces ?? 'n/a', stock: v.stock ?? '', days: v.daysLeft ?? '' })
    }
    ws.addRow({ product: `${p.name?.en || ''}: total`, delivered: p.delivered, pending: p.pending, returned: p.returned, orders: p.orders,
      revenue: p.revenue, cost: p.cost, profit: p.profit, prev: p.prevPieces ?? 'n/a', stock: p.stock ?? '' }).font = { bold: true }
  }
  const T = data.totals
  ws.addRow({ product: 'TOTAL (all products)', delivered: T.delivered, pending: T.pending, returned: T.returned, orders: T.orders,
    revenue: T.revenue, cost: T.cost, profit: T.profit, prev: T.prevPieces ?? 'n/a' }).font = { bold: true }
  if (data.extras.length) {
    ws.addRow({})
    ws.addRow(['Add-ons and free gifts (not in the pieces above)', 'Name', 'Delivered', 'Pending', 'Returned / failed', '', 'Delivered revenue (QAR)']).font = { bold: true }
    for (const x of data.extras) ws.addRow([`${x.productName?.en || ''} (${x.kind === 'gift' ? 'free gift' : 'add-on'})`, x.name, x.delivered, x.pending, x.returned, '', x.revenue])
  }
  ws.addRow({})
  ws.addRow(['Delivered pieces: by delivery date. Pending: open orders by order date. Returned / failed: by failure date. Cancelled orders are not counted. Option = the name saved on the order.'])
  ws.getRow(1).font = { bold: true, color: { argb: 'FF1E3A8A' } }
  ws.getRow(2).font = { bold: true }
  return ws
}
