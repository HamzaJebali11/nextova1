import { session } from './safeStorage.js'
// PAID ADD-ONS on the storefront (display only: the server recalculates everything from the database).
// A cart / order line may carry addons: [{ id, qty, price, name, image }]. Their price is flat (per line, not per
// piece), never discounted and never changed by packs or sales events. Lines without add-ons are not affected.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const MAX_ADDON_QTY = 20

export const lineAddonsTotal = (line) => r2((line?.addons || []).reduce((s, a) => s + (Number(a.price) || 0) * (Number(a.qty) || 0), 0))
export const addonsTotalOf = (lines) => r2((lines || []).reduce((s, l) => s + lineAddonsTotal(l), 0))

// add-ons the customer can tick on a product: switched on (sold-out ones are shown, disabled)
export const activeAddons = (product) => (product?.addons || []).filter((a) => a && a._id && a.active !== false)
export const addonSoldOut = (a) => typeof a?.stock === 'number' && a.stock <= 0
export const addonMax = (a) => {
  const max = Math.max(1, Math.min(MAX_ADDON_QTY, Number(a?.maxQty) || 1))
  return typeof a?.stock === 'number' ? Math.max(0, Math.min(max, a.stock)) : max
}

// the add-on's pictures (up to 3; older add-ons: their one picture); the first is the card picture
export const addonPictures = (a) => (a?.images?.length ? a.images : a?.image ? [a.image] : []).filter(Boolean)

// "Customer must choose" (with / without): only while it can be bought (a sold-out add-on is not asked)
export const isMust = (a) => a?.mustChoose === true && !addonSoldOut(a)
const nameIn = (a, lang) => (lang === 'ar' ? a?.name?.ar || a?.name?.en : a?.name?.en) || ''
// text of the decline card and of the "not included" note (admin text, else the default in that language)
export const declineLabelOf = (a, lang) => a?.declineLabel?.[lang] || (lang === 'ar' ? `بدون ${nameIn(a, 'ar')}` : `Without ${nameIn(a, 'en')}`)
export const noteOf = (a, lang) => a?.note?.[lang] || (lang === 'ar' ? `${nameIn(a, 'ar')} غير مشمول` : `${nameIn(a, 'en')} not included`)

// a cart line chosen again: the latest choice wins (with -> without or without -> with), quantities add up
export function mergeChoices(oldLine, newLine) {
  const declinedNow = new Set((newLine.declined || []).map((d) => d.id))
  const withNow = new Set((newLine.addons || []).map((a) => a.id))
  const addons = mergeAddons((oldLine.addons || []).filter((a) => !declinedNow.has(a.id)), newLine.addons || [])
  const withIds = new Set((addons || []).map((a) => a.id))
  const declined = [...(oldLine.declined || []).filter((d) => !withNow.has(d.id)), ...(newLine.declined || [])]
    .filter((d, i, all) => !withIds.has(d.id) && all.findIndex((x) => x.id === d.id) === i)
  return { addons: addons?.length ? addons : undefined, declined: declined.length ? declined : undefined }
}

// merging the same product line twice: quantities of the same add-on add up (never above its maximum)
export function mergeAddons(a = [], b = []) {
  if (!a.length && !b.length) return undefined
  const out = a.map((x) => ({ ...x }))
  for (const x of b) {
    const same = out.find((y) => y.id === x.id)
    if (same) same.qty = Math.min(x.max || same.max || MAX_ADDON_QTY, same.qty + x.qty)
    else out.push({ ...x })
  }
  return out
}

// the choice on the product page is kept for this tab (like the order form draft), per product
const KEY = (productId) => `nx_addons:${productId}`
export function loadAddonChoice(productId) {
  try {
    const v = JSON.parse(session.get(KEY(productId)) || '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}
export function saveAddonChoice(productId, choice) {
  try {
    if (Object.keys(choice).length) session.set(KEY(productId), JSON.stringify(choice))
    else session.remove(KEY(productId))
  } catch { /* storage blocked: the choice still works on this page */ }
}
