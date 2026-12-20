// PAID ADD-ONS (for example an electric pump for QAR 30): an extra the customer pays for, added to ONE order line.
// - flat price per add-on (never multiplied by the pieces, never discounted, never changed by packs or events)
// - its own private cost and optional stock (empty stock = not limited; a number = limited, kept apart from
//   the product stock)
// - orders save a snapshot on the line: { addon (id), name, nameAr, price, cost, qty, tracked }, where tracked
//   means "its stock was taken" (so it is given back once, exactly like the product units)
// Products and orders without add-ons never reach any code here.
import Product from '../modules/products/product.model.js'

export const MAX_ADDONS = 5 // per product
export const MAX_ADDON_QTY = 20 // highest "maximum quantity per order" the admin can set

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const isLimited = (a) => typeof a?.stock === 'number' && Number.isFinite(a.stock)
export const isActive = (a) => a?.active !== false
export const soldOut = (a) => isLimited(a) && a.stock <= 0

// money of the add-ons of one order line / of all lines (price x quantity)
export const lineAddonsTotal = (it) => r2((it?.addons || []).reduce((s, a) => s + (Number(a.price) || 0) * (Number(a.qty) || 0), 0))
export const addonsTotalOf = (items) => r2((items || []).reduce((s, it) => s + lineAddonsTotal(it), 0))
// your cost of the add-ons (from the snapshot saved on the order line)
export const lineAddonsCost = (it) => (it?.addons || []).reduce((s, a) => s + (Number(a.cost) || 0) * (Number(a.qty) || 0), 0)
export const addonsCostOf = (items) => (items || []).reduce((s, it) => s + lineAddonsCost(it), 0)

// take stock of a LIMITED add-on, atomically (two buyers can never take the last one twice)
// session (optional): inside a MongoDB transaction (order edit)
export async function reserveAddon(productId, addonId, qty, session) {
  const res = await Product.updateOne(
    { _id: productId, addons: { $elemMatch: { _id: addonId, stock: { $gte: qty } } } },
    { $inc: { 'addons.$.stock': -qty } }, session ? { session } : undefined)
  return res.modifiedCount === 1
}

// give it back (only while the add-on is still limited: an add-on made "not limited" is never turned into a number)
export async function releaseAddon(productId, addonId, qty, session) {
  await Product.updateOne(
    { _id: productId, addons: { $elemMatch: { _id: addonId, stock: { $type: 'number' } } } },
    { $inc: { 'addons.$.stock': qty } }, session ? { session } : undefined)
}

// re-opening an order: take the add-on again. 'taken' | 'skip' (no longer limited or removed) | false (not enough)
export async function retakeAddon(productId, addonId, qty) {
  if (await reserveAddon(productId, addonId, qty)) return 'taken'
  const p = await Product.findOne({ _id: productId, addons: { $elemMatch: { _id: addonId, stock: { $type: 'number' } } } }).select('_id').lean()
  return p ? false : 'skip'
}

// "Customer must choose": an active add-on with the setting on must be answered (with or without) in every order
// that contains its product. A sold-out add-on cannot be chosen, so it is not required.
export const mustChoose = (a) => a?.mustChoose === true && isActive(a) && !soldOut(a)

// rows = [{ product, extras: [{ a, qty }], declined: [addon] }] for the lines of ONE order (any line of the product
// counts). Returns { en, ar } for the first product with an unanswered add-on, or null.
export function missingChoice(rows) {
  const answered = new Map() // product id -> Set of add-on ids answered
  for (const r of rows) {
    const set = answered.get(String(r.product._id)) || new Set()
    for (const x of r.extras || []) set.add(String(x.a._id))
    for (const d of r.declined || []) set.add(String(d._id))
    answered.set(String(r.product._id), set)
  }
  for (const r of rows) {
    for (const a of r.product.addons || []) {
      if (mustChoose(a) && !answered.get(String(r.product._id)).has(String(a._id))) {
        const nameAr = a.name.ar || a.name.en
        return {
          en: `Please choose with or without ${a.name.en} for ${r.product.name.en}.`,
          ar: `يرجى الاختيار: مع ${nameAr} أو بدونها لـ ${r.product.name.ar || r.product.name.en}.`,
        }
      }
    }
  }
  return null
}

// a line of a bundle-only product (newer orders): '3 locks + 1 lock × 2 = 8 pieces' (the bundle saved with the order)
export function bundleText(it) {
  const b = it?.bundle
  if (!b) return ''
  const name = String(b.desc?.en || b.label?.en || b.desc?.ar || `${b.qty}-bundle`).slice(0, 120)
  const n = Number(it.qty) || 0
  return `${name} × ${b.count} = ${n} piece${n === 1 ? '' : 's'}`
}

// the chosen state of one order line, as text lines (e-mail, Excel, receipts, notifications); the bundle first
export function choiceTexts(it, { money = (n) => `QAR ${r2(n)}` } = {}) {
  return [
    ...(it?.bundle ? [`Bundle: ${bundleText(it)}`] : []),
    ...(it?.addons || []).map((a) => `With ${a.qty > 1 ? `${a.qty} × ` : ''}${a.name} + ${money(a.price * a.qty)}`),
    ...(it?.declined || []).map((d) => `Without ${d.name}`),
  ]
}

const twoDecimals = (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6
const money = (v) => typeof v !== 'boolean' && v !== '' && v !== null && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1e6 && twoDecimals(Number(v))

// checks the add-ons sent by the admin product form. Returns a message or null.
export function addonsProblem(body) {
  const list = body?.addons
  if (list === undefined || list === null) return null
  if (!Array.isArray(list)) return 'Invalid add-ons'
  if (list.length > MAX_ADDONS) return `At most ${MAX_ADDONS} add-ons per product`
  for (const [i, a] of list.entries()) {
    const n = `Add-on ${i + 1}`
    if (!String(a?.name?.en || '').trim()) return `${n}: enter an English name`
    if (!money(a.price)) return `${n}: the selling price must be 0 or more, with at most 2 decimals`
    if (a.cost !== undefined && a.cost !== null && a.cost !== '' && !money(a.cost)) return `${n}: the cost must be 0 or more, with at most 2 decimals`
    const max = a.maxQty === undefined || a.maxQty === null || a.maxQty === '' ? 1 : Number(a.maxQty)
    if (!Number.isInteger(max) || max < 1 || max > MAX_ADDON_QTY) return `${n}: maximum quantity per order must be a whole number from 1 to ${MAX_ADDON_QTY}`
    if (a.stock !== undefined && a.stock !== null && a.stock !== '' && !(Number.isInteger(Number(a.stock)) && Number(a.stock) >= 0 && Number(a.stock) <= 1e6)) {
      return `${n}: stock must be empty (not limited) or a whole number of 0 or more`
    }
    if (a.images !== undefined && a.images !== null && (!Array.isArray(a.images) || a.images.length > 3 || a.images.some((u) => typeof u !== 'string'))) return `${n}: at most 3 pictures`
    if (a.position !== undefined && a.position !== null && a.position !== '' && !['before', 'after'].includes(a.position)) return `${n}: position must be before or after the packs`
    for (const k of ['declineLabel', 'note']) {
      for (const l of ['en', 'ar']) if (String(a[k]?.[l] || '').length > 120) return `${n}: texts must be 120 characters or less`
    }
  }
  return null
}
