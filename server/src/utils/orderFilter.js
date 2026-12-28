import mongoose from 'mongoose'
import { ORDER_STATUSES, FAIL_REASONS } from '../modules/orders/order.model.js'
import { attributionFilter } from './attribution.js'
import { areaFilter } from './areas.js'
import { FLAGGED } from './orderFlags.js'
import { OVERDUE_MS } from './deliveryRoute.js'
import { httpError } from './httpError.js'

// THE ORDER FILTER (Round 16): ONE place for the Orders list, its product counts, the Excel export and the totals, so
// they always show the same orders. Several values per filter: comma separated (status=delivered,new) or the parameter
// repeated (status=delivered&status=new). Inside one filter the values are OR; different filters are AND.
//   product: the order contains ANY of the products; productMode=all: it must contain ALL of them.
// Every value is checked against the real list (or must be an ObjectId): an unknown value is a clear 400, never part
// of a query. The older single-value links (status=delivered, source=website / other, product=<id>) keep working.
const bad = (msg) => httpError(400, msg)
const OPEN = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
// order sources: the website, the manual ones ("Register an order") and a recovered unfinished checkout.
// manual = every manual source; other (older links) = everything that is not the website.
export const MANUAL_SOURCES = ['whatsapp', 'messenger', 'instagram', 'phone', 'other']
export const SOURCE_FILTERS = ['website', 'manual', 'whatsapp', 'messenger', 'instagram', 'phone', 'recovered', 'other']
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/

// the values of one parameter: [] when it is not given
export function multi(query, name, max = 100) {
  const v = query?.[name]
  if (v === undefined || v === null || v === '') return []
  const arr = Array.isArray(v) ? v : [v]
  if (arr.some((x) => typeof x !== 'string')) throw bad(`${name}: not valid`)
  const list = [...new Set(arr.flatMap((x) => x.split(',')).map((s) => s.trim()).filter(Boolean))]
  if (list.length > max) throw bad(`${name}: too many values`)
  return list
}
const ids = (query, name, max = 200) => {
  const list = multi(query, name, max)
  if (list.some((id) => !mongoose.isValidObjectId(id) || String(new mongoose.Types.ObjectId(id)) !== id.toLowerCase())) throw bad(`${name}: unknown id`)
  return list.map((id) => new mongoose.Types.ObjectId(id))
}
const one = (query, name) => {
  const v = query?.[name]
  if (v === undefined) return undefined
  if (typeof v !== 'string') throw bad(`${name} must be a single value`)
  return v
}
const date = (v, name) => {
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) throw bad(`${name}: not a date`)
  return d
}

export function orderListFilter(query = {}, { skipProduct = false, searchKey = 'q' } = {}) {
  const filter = {}
  const and = []
  // delivery areas (keys of the list, "other" = not in the list, "none" = no area: older orders)
  const area = multi(query, 'area', 200)
  if (area.length) and.push(areaFilter(area.join(',')))

  const status = multi(query, 'status')
  if (status.some((s) => !ORDER_STATUSES.includes(s))) throw bad('status: unknown value')
  if (status.length) filter.status = status.length === 1 ? status[0] : { $in: status }

  const zone = multi(query, 'zone', 50)
  if (zone.some((z) => z.length > 40)) throw bad('zone: not valid')
  if (zone.length) filter['customer.zone'] = zone.length === 1 ? zone[0] : { $in: zone }

  const source = multi(query, 'source')
  if (source.some((s) => !SOURCE_FILTERS.includes(s))) throw bad('source: unknown value')
  if (source.length) {
    const or = []
    const exact = new Set()
    for (const s of source) {
      if (s === 'other') or.push({ source: { $ne: 'website' } }) // older links: everything that is not the website
      else if (s === 'manual') MANUAL_SOURCES.forEach((m) => exact.add(m))
      else exact.add(s)
    }
    if (exact.size) or.push({ source: exact.size === 1 ? [...exact][0] : { $in: [...exact] } })
    and.push(or.length === 1 ? or[0] : { $or: or })
  }

  const search = one(query, searchKey)
  if (search) {
    const rx = new RegExp(String(search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    filter.$or = [{ orderNumber: rx }, { 'customer.phone': rx }, { 'customer.name': rx }]
  }
  const from = one(query, 'from')
  const to = one(query, 'to')
  if (from || to) {
    filter.createdAt = {}
    if (from) filter.createdAt.$gte = date(from, 'from')
    if (to) filter.createdAt.$lte = date(to, 'to')
  }
  and.push(...attributionFilter({ campaign: one(query, 'campaign'), ad: one(query, 'ad') }))

  const event = ids(query, 'event', 50)
  if (event.length) filter['event.id'] = event.length === 1 ? event[0] : { $in: event }

  const angle = multi(query, 'angle', 50).map((a) => a.toLowerCase())
  if (angle.some((a) => a !== 'none' && !SLUG.test(a))) throw bad('angle: not valid')
  if (angle.length) {
    const named = angle.filter((a) => a !== 'none')
    const or = [...(named.length ? [{ 'angle.slug': named.length === 1 ? named[0] : { $in: named } }] : []), ...(angle.includes('none') ? [{ 'angle.slug': { $exists: false } }] : [])]
    and.push(or.length === 1 ? or[0] : { $or: or })
  }

  // failed-delivery reason ("any" = every failed order that has a reason)
  const reason = multi(query, 'reason')
  if (reason.some((r) => r !== 'any' && !FAIL_REASONS.includes(r))) throw bad('reason: unknown value')
  if (reason.includes('any')) filter['failure.reason'] = { $exists: true }
  else if (reason.length) filter['failure.reason'] = reason.length === 1 ? reason[0] : { $in: reason }

  if (one(query, 'flagged') === '1') and.push(FLAGGED)
  // Today panel: open orders older than the delivery promise (48 h, as the delivery sheet)
  if (one(query, 'overdue') === '1') {
    filter.status = { $in: OPEN }
    filter.createdAt = { ...(filter.createdAt || {}), $lt: new Date(Date.now() - OVERDUE_MS) }
  }
  const failedFrom = one(query, 'failedFrom')
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(failedFrom || ''))) {
    filter.status = 'returned'
    filter['failure.at'] = { $gte: new Date(`${failedFrom}T00:00:00+03:00`) }
  }
  // products: any line of the order (any option, pack or free gift line)
  if (!skipProduct) {
    const products = ids(query, 'product', 100)
    const mode = one(query, 'productMode')
    if (mode !== undefined && mode !== 'any' && mode !== 'all') throw bad('productMode must be any or all')
    if (products.length) filter['items.product'] = products.length === 1 ? products[0] : mode === 'all' ? { $all: products } : { $in: products }
  }
  if (and.length) filter.$and = and
  return filter
}
