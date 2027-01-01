// PURCHASE EDITS (Round 21): the pure rules shared by "Add purchase", "Edit" (the main purchase and every added batch),
// delete and restore on the Product costs page (modules/adspend/costs.routes.js). No database here: unit tested.
//
// STOCK: only an added batch whose units went into the stock ("Also add these units to stock") moves the stock, and
// always by the DIFFERENCE, never by a re-add:
//   units in stock because of a batch = addedToStock ? units : 0
//   edit:    change = (new addedToStock ? new units : 0) - (old addedToStock ? old units : 0)
//            400 -> 350 (added): -50;  switch "added" off: -units;  on: +units;  date / unit cost / note: 0
//   delete:  change = -(addedToStock ? units : 0)        restore: + exactly what the delete took off (kept with it)
// The stock can never go below 0: a change that would is refused, unless the admin confirms "set the stock to 0"
// (clampStock), which is then recorded with what was really taken off.
// The main purchase (the product's own unit cost x units purchased) never moves the stock: the product's stock is set
// in the product form, as before.
import crypto from 'node:crypto'

export const MAX_UNITS = 1000000
export const MAX_UNIT_COST = 100000
export const MAX_TOTAL = 10000000
export const MAX_NOTE = 300
export const MIN_DAY = '2000-01-01'

const bad = (message) => Object.assign(new Error(message), { status: 400, statusCode: 400 })

// Arabic-Indic and Persian digits, the Arabic decimal and thousands marks -> 123.45 (what the phone keyboards type)
export function western(v) {
  if (typeof v !== 'string') return v
  return v
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\u066B/g, '.')
    .replace(/[\u066C,\s]/g, '')
    .trim()
}
const numText = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : typeof v === 'string' ? western(v) : '')

export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100 + 0
export const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000 + 0

// a whole number of units, 1 .. MAX_UNITS
export function parseUnits(v, name = 'Units') {
  const s = numText(v)
  if (!/^\d+$/.test(s)) throw bad(`${name}: a whole number, at least 1`)
  const n = Number(s)
  if (n < 1) throw bad(`${name}: a whole number, at least 1`)
  if (n > MAX_UNITS) throw bad(`${name}: at most ${MAX_UNITS.toLocaleString('en')}`)
  return n
}
// money with at most `dp` decimals, 0 .. max
export function parseMoney(v, name, { dp = 2, max = MAX_TOTAL } = {}) {
  const s = numText(v)
  const re = dp === 3 ? /^\d+(\.\d{1,3})?$/ : /^\d+(\.\d{1,2})?$/
  if (!re.test(s)) throw bad(`${name}: a number, 0 or more, with at most ${dp} decimals`)
  const n = Number(s)
  if (n > max) throw bad(`${name}: at most ${max.toLocaleString('en')}`)
  return n
}
export function parseDay(v, today, name = 'Purchase date') {
  const s = typeof v === 'string' ? western(v) : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw bad(`${name} must be a real date written YYYY-MM-DD`)
  if (s < MIN_DAY) throw bad(`${name}: not before ${MIN_DAY}`)
  if (s > today) throw bad(`${name} cannot be in the future`)
  return s
}
export function parseNote(v, name = 'Note', max = MAX_NOTE) {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw bad(`${name} must be text`)
  const s = v.trim()
  if (s.length > max) throw bad(`${name}: at most ${max} characters`)
  return s
}
export function parseFlag(v, name) {
  if (typeof v !== 'boolean') throw bad(`${name} must be true or false`)
  return v
}

// the unit cost and the total of a purchase: send ONE of them (the one you typed); the other follows.
//   unit cost typed: total = units x unit cost, rounded to 2 decimals (shown), the unit cost kept with up to 3 decimals
//   total typed:     unit cost = total / units rounded to 3 decimals (stored); the total shown = units x that, to 2 decimals
// 0 only with confirmZero (a free batch is possible but rare).
export function costOf({ units, unitCost, total, confirmZero }) {
  if (unitCost !== undefined && total !== undefined) throw bad('Send the unit cost or the total, not both')
  let c
  let edited
  if (total !== undefined) {
    const t = parseMoney(total, 'Total', { dp: 2, max: MAX_TOTAL })
    c = r3(t / units)
    edited = 'total'
  } else if (unitCost !== undefined) {
    c = parseMoney(unitCost, 'Unit cost', { dp: 3, max: MAX_UNIT_COST })
    edited = 'unitCost'
  } else return null
  if (c > MAX_UNIT_COST) throw bad(`Unit cost: at most ${MAX_UNIT_COST.toLocaleString('en')}`)
  if (r2(units * c) > MAX_TOTAL) throw bad(`Total: at most ${MAX_TOTAL.toLocaleString('en')}`)
  if (c === 0 && confirmZero !== true) throw Object.assign(bad('A cost of 0: confirm that this batch cost nothing'), { code: 'confirm_zero', payload: { code: 'confirm_zero' }, messageAr: 'تكلفة 0: أكّد أن هذه الدفعة لم تكلّف شيئاً' })
  return { unitCost: c, total: r2(units * c), edited }
}

// the units a batch put into the stock
export const inStock = (x) => (x && x.addedToStock ? Number(x.units) || 0 : 0)
// the stock change of an edit (see the top of this file)
export const editDelta = (old, next) => inStock(next) - inStock(old)

// apply a stock change: { stock: new stock, applied: the real change } or a refusal when it would go below 0
export function applyStock(stock, delta, clampStock = false) {
  const s = Math.max(0, Number(stock) || 0)
  if (s + delta >= 0) return { stock: s + delta, applied: delta, clamped: false }
  if (!clampStock) {
    throw Object.assign(new Error(`Stock cannot go below 0: it is ${s} now and this change takes off ${-delta}. Orders already placed keep their quantities.`),
      { status: 409, statusCode: 409, code: 'stock_negative', stock: s, delta, payload: { code: 'stock_negative', stock: s, delta },
        messageAr: `لا يمكن أن ينزل المخزون تحت 0: هو ${s} الآن وهذا التغيير ينقص ${-delta}. الطلبات المسجلة تحتفظ بكمياتها.` })
  }
  return { stock: 0, applied: -s, clamped: true }
}

// the version of a purchase: a short fingerprint of its saved values. The page sends back the one it showed; when
// the purchase changed meanwhile (another tab, the product form), the save is refused instead of overwriting.
export function versionOf(values) {
  return crypto.createHash('sha1').update(JSON.stringify(values)).digest('hex').slice(0, 16)
}
export const mainValues = (p) => [p?.costPrice ?? null, p?.unitsPurchased ?? null, p?.batchPurchasedOn || '', p?.purchaseCountsInCost !== false, p?.purchaseNote || '']
export const batchValues = (x) => [Number(x?.units) || 0, Number(x?.unitCost) || 0, x?.purchasedOn || '', x?.countsInCost !== false, !!x?.addedToStock, x?.note || '']
// a value in a query filter that also matches a field that is missing (older records)
export const same = (v) => (v === undefined || v === null ? { $in: [null] } : v)
