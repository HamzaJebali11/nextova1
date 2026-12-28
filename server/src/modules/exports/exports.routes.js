import { Router } from 'express'
import mongoose from 'mongoose'
import ExcelJS from 'exceljs'
import Order from '../orders/order.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'
import { OTHER, MUNICIPALITIES } from '../../config/areas.js'
import { municipalityName } from '../../utils/areas.js'
import { orderListFilter } from '../../utils/orderFilter.js'
import { routeSort } from '../../utils/deliveryRoute.js'
import { choiceTexts } from '../../utils/addons.js'
import Product from '../products/product.model.js'
import { ARCHIVED_EN } from '../../utils/visibility.js'

const router = Router()
router.use(protect)

const OPEN = ['new', 'confirmed', 'processing', 'out_for_delivery']
const LABELS = {
  new: 'New', on_hold: 'Needs confirmation', confirmed: 'Confirmed', processing: 'Processing', out_for_delivery: 'Out for delivery',
  delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Failed / returned',
}
const OFFSET = 3 * 60 * 60 * 1000 // Qatar is UTC+3
const REASON_LABELS = { refused: 'Refused at the door', no_answer: 'No answer', wrong_address: 'Wrong address or zone', changed_mind: 'Changed mind', other: 'Other' }
const qDate = (d) => new Date(new Date(d).getTime() + OFFSET).toISOString().slice(0, 10)

function buildFilter(query) {
  // export only the orders you ticked in the list
  if (query.ids) {
    return { _id: { $in: String(query.ids).split(',').filter((id) => mongoose.isValidObjectId(id)).slice(0, 500) } }
  }
  // Round 16: the SAME filter as the Orders list (utils/orderFilter.js); the text search is called search here
  return orderListFilter(query, { searchKey: 'search' })
}

// ---- Excel file: /api/v1/exports/orders.xlsx?status=new,confirmed&zone=55&from=...&to=...&search=... ----
router.get('/orders.xlsx', asyncHandler(async (req, res) => {
  let orders = await Order.find(buildFilter(req.query)).sort({ createdAt: 1 }).limit(5000).lean()
  // the delivery sheet exports in its own order (zone route or oldest first), see utils/deliveryRoute.js
  if (['route', 'oldest', 'area'].includes(req.query.sort)) {
    orders = routeSort(orders, { mode: req.query.sort, pinOverdue: req.query.pin === '1', muniOrder: MUNICIPALITIES.map((m) => m.key) })
  }

  const wb = new ExcelJS.Workbook()
  wb.creator = 'Nextova'
  const ws = wb.addWorksheet('Orders', { views: [{ state: 'frozen', ySplit: 1 }] })

  ws.columns = [
    { header: 'Order', key: 'orderNumber', width: 11 },
    { header: 'Date', key: 'date', width: 12 },
    { header: 'Customer', key: 'name', width: 22 },
    { header: 'Mobile', key: 'phone', width: 16 },
    { header: 'Area', key: 'area', width: 18 },
    { header: 'Municipality', key: 'municipality', width: 16 },
    { header: 'Zone', key: 'zone', width: 8 },
    { header: 'Street', key: 'street', width: 9 },
    { header: 'Building', key: 'building', width: 10 },
    { header: 'Landmark / details', key: 'address', width: 30 },
    { header: 'Items (with options)', key: 'items', width: 44 },
    { header: 'Amount to collect (QAR)', key: 'total', width: 16 },
    { header: 'Status', key: 'status', width: 16 },
    { header: 'Source', key: 'source', width: 11 },
    { header: 'Notes', key: 'notes', width: 30 },
    { header: 'Failed reason', key: 'failReason', width: 16 },
    { header: 'Flags', key: 'flags', width: 22 },
    { header: 'Location link', key: 'location', width: 32 },
    { header: 'Done ✓', key: 'done', width: 9 },
  ]

  // products archived after a "Not winning" test: the saved name with "(archived)" (the order itself is unchanged)
  const archived = new Set((await Product.find({ _id: { $in: [...new Set(orders.flatMap((o) => (o.items || []).map((i) => i.product)).filter(Boolean).map(String))] }, lifecycle: 'archived' }).distinct('_id')).map(String))
  for (const o of orders) {
    const items = o.items
      .map((i) => [`${i.qty} × ${i.name}${archived.has(String(i.product)) ? ARCHIVED_EN : ''}${i.variantName ? ` (${i.variantName})` : ''}${i.price === 0 ? ' (free gift)' : ''}`,
        // the add-on choice on its own line under the product ("With ... + QAR 30" / "Without ...")
        ...choiceTexts(i).map((t) => `   ${t}`)].join('\n'))
      .join('\n')
    const row = ws.addRow({
      orderNumber: o.orderNumber,
      date: qDate(o.createdAt),
      name: o.customer.name,
      phone: o.customer.phone,
      // the area saved on the order (its own snapshot); "Other: ..." when it is not in the list; older orders: their text
      area: o.customer.areaKey === OTHER ? `Other: ${o.customer.areaOther || o.customer.area || ''}` : (o.customer.areaNameEn || o.customer.area || ''),
      municipality: o.customer.municipalityKey ? municipalityName(o.customer.municipalityKey) : '',
      zone: o.customer.zone || '',
      street: o.customer.street || '',
      building: o.customer.building || '',
      address: o.customer.address || '',
      items,
      total: o.total,
      status: LABELS[o.status] || o.status,
      source: o.source || 'website',
      notes: o.customer.notes || '',
      failReason: o.failure?.reason ? `${REASON_LABELS[o.failure.reason] || o.failure.reason}${o.failure.note ? `: ${o.failure.note}` : ''}` : '',
      flags: [o.flags?.blocked && 'Blocked', o.flags?.failedBefore > 0 && `Failed before (${o.flags.failedBefore})`, o.flags?.duplicate && `Duplicate${o.flags.duplicateOf ? ` of ${o.flags.duplicateOf}` : ''}`].filter(Boolean).join(', '),
      location: o.location?.url || '',
      done: '',
    })
    row.alignment = { vertical: 'top', wrapText: true }
  }

  const toCollect = orders
    .filter((o) => !['cancelled', 'returned'].includes(o.status))
    .reduce((s, o) => s + (o.total || 0), 0)
  ws.addRow({})
  const totalRow = ws.addRow({ name: 'TOTAL TO COLLECT', total: toCollect })
  totalRow.font = { bold: true }

  ws.getColumn('total').numFmt = '#,##0.00'
  const header = ws.getRow(1)
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111827' } }
  header.alignment = { vertical: 'middle', wrapText: true }
  header.height = 30
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="orders-${qDate(Date.now())}.xlsx"`)
  await wb.xlsx.write(res)
  res.end()
}))

// ---- data for the delivery sheet: open orders + what was delivered today ----
router.get('/delivery', asyncHandler(async (req, res) => {
  const startOfDay = new Date(`${qDate(Date.now())}T00:00:00+03:00`)
  const [open, deliveredToday] = await Promise.all([
    Order.find({ status: { $in: OPEN } }).sort({ createdAt: 1 }).limit(500).lean(),
    Order.find({ status: 'delivered', deliveredAt: { $gte: startOfDay } }).sort({ deliveredAt: -1 }).limit(500).lean(),
  ])
  res.json({ open, deliveredToday })
}))

export default router