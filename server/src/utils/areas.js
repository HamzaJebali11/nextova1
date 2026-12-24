import { AREAS, MUNICIPALITIES, AREA_BY_KEY, MUNICIPALITY_BY_KEY, OTHER } from '../config/areas.js'
import { httpError } from './httpError.js'

// DELIVERY AREAS: the list (config/areas.js) + what you changed in Settings › Delivery areas (settings.areaSettings:
// [{ key, enabled, fee }]). One function decides the fee of an area (areaFee) and one checks what a browser sends
// (resolveArea): names always come from the list, never from the browser.

export { AREAS, MUNICIPALITIES, OTHER }
const isFee = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10000

// key -> { enabled, fee } of the areas you changed
export function areaOverrides(settings) {
  const out = new Map()
  for (const o of settings?.areaSettings || []) if (o && AREA_BY_KEY.has(o.key)) out.set(o.key, { enabled: o.enabled !== false, fee: isFee(o.fee) ? o.fee : null })
  return out
}

// the delivery fee of an area BEFORE the free-delivery threshold: your fee for that area, else the store's delivery fee
// (also for "other" and for an order without an area). utils/pricing.js deliveryFeeFor applies the threshold.
export function areaFee(settings, key) {
  const o = key && key !== OTHER ? areaOverrides(settings).get(key) : null
  return o && o.fee !== null ? o.fee : Number(settings?.deliveryFee) || 0
}

// every area with its state: [{ key, nameEn, nameAr, municipalityKey, enabled, fee, ownFee }]
export function areaList(settings) {
  const ov = areaOverrides(settings)
  const base = Number(settings?.deliveryFee) || 0
  return AREAS.map((a) => {
    const o = ov.get(a.key)
    return { ...a, enabled: o ? o.enabled : true, fee: o && o.fee !== null ? o.fee : base, ownFee: !!(o && o.fee !== null) }
  })
}

// grouped by municipality (list order): [{ key, nameEn, nameAr, areas: [...] }]; enabledOnly for the storefront
export function groupedAreas(settings, { enabledOnly = true } = {}) {
  const list = areaList(settings).filter((a) => !enabledOnly || a.enabled)
  return MUNICIPALITIES.map((m) => ({
    ...m,
    areas: list.filter((a) => a.municipalityKey === m.key).map(({ key, nameEn, nameAr, fee, enabled, ownFee }) => (
      enabledOnly ? { key, nameEn, nameAr, fee } : { key, nameEn, nameAr, fee, enabled, ownFee })),
  })).filter((m) => m.areas.length)
}

// "My area is not listed": trimmed text, 1-80 characters, no HTML or control characters
export function cleanOther(raw) {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
  if (!s || s.length > 80 || /[<>]/.test(s) || /[\u0000-\u001f\u007f]/.test(s)) return null
  return s
}

// what a browser (or the admin) sent -> the area fields saved on the order / unfinished order (customer.*), or a 400.
//   areaKey: one of the areas (switched on), or exactly "other" with areaOther (the typed text)
//   keep: the area the order already has (Edit order): it stays valid even if it was switched off since
// Returns { areaKey, areaNameEn, areaNameAr, municipalityKey, areaOther, area } (area = the text older screens read).
export function resolveArea(settings, areaKey, areaOther, { keep = null } = {}) {
  if (areaKey === OTHER) {
    const text = cleanOther(areaOther)
    if (!text) throw httpError(400, 'Type your area (at most 80 characters)', 'اكتب منطقتك (80 حرفًا كحد أقصى)')
    return { areaKey: OTHER, areaNameEn: undefined, areaNameAr: undefined, municipalityKey: undefined, areaOther: text, area: text }
  }
  const a = typeof areaKey === 'string' ? AREA_BY_KEY.get(areaKey) : null
  const on = a && (areaKey === keep || areaOverrides(settings).get(a.key)?.enabled !== false)
  if (!on) throw httpError(400, 'Choose your area from the list', 'اختر منطقتك من القائمة')
  return { areaKey: a.key, areaNameEn: a.nameEn, areaNameAr: a.nameAr, municipalityKey: a.municipalityKey, areaOther: undefined, area: a.nameEn }
}

// apply resolveArea to a customer object (removes what is not set, so no empty field is written)
export function withArea(customer, fields) {
  const out = { ...customer }
  for (const k of ['areaKey', 'areaNameEn', 'areaNameAr', 'municipalityKey', 'areaOther', 'area']) {
    if (fields[k] === undefined) delete out[k]
    else out[k] = fields[k]
  }
  return out
}

// display names for reports and exports (an order keeps its own snapshot; this is only for grouping labels)
export const municipalityName = (key) => MUNICIPALITY_BY_KEY.get(key)?.nameEn || ''
export const areaName = (key) => AREA_BY_KEY.get(key)?.nameEn || ''

// Settings › Delivery areas: the list sent back [{ key, enabled, fee|null }]; only areas you changed are stored
export function cleanAreaSettings(list) {
  if (!Array.isArray(list) || list.length > AREAS.length) throw httpError(400, 'The area list is not valid')
  const seen = new Set()
  const out = []
  for (const x of list) {
    if (!x || typeof x !== 'object' || Array.isArray(x) || !AREA_BY_KEY.has(x.key) || seen.has(x.key)) throw httpError(400, 'The area list is not valid')
    const extra = Object.keys(x).filter((k) => !['key', 'enabled', 'fee'].includes(k))
    if (extra.length || typeof x.enabled !== 'boolean') throw httpError(400, 'The area list is not valid')
    if (x.fee !== null && x.fee !== undefined && !(isFee(x.fee) && Math.abs(Math.round(x.fee * 100) - x.fee * 100) < 1e-6)) {
      throw httpError(400, `Fee of ${AREA_BY_KEY.get(x.key).nameEn}: an amount from 0 to 10,000 with at most 2 decimals, or empty for the store fee`)
    }
    seen.add(x.key)
    const fee = x.fee === null || x.fee === undefined ? null : x.fee
    if (x.enabled && fee === null) continue // the default: nothing stored
    out.push({ key: x.key, enabled: x.enabled, ...(fee !== null ? { fee } : {}) })
  }
  return out
}

// Orders list / Excel export filter ?area=k1,k2: keys of the list, "other" (not in the list), "none" (no area: older
// orders). Returns the condition to add to $and, or throws a clear 400 (an unknown key never silently shows every order).
export function areaFilter(raw) {
  if (typeof raw !== 'string' || raw.length > 4000) throw httpError(400, 'Area filter: not valid')
  const keys = [...new Set(raw.split(','))]
  if (!keys.length || keys.length > AREAS.length + 2 || keys.some((k) => k !== OTHER && k !== 'none' && !AREA_BY_KEY.has(k))) throw httpError(400, 'Area filter: unknown area')
  const named = keys.filter((k) => k !== 'none')
  const or = [...(named.length ? [{ 'customer.areaKey': { $in: named } }] : []), ...(keys.includes('none') ? [{ 'customer.areaKey': { $exists: false } }] : [])]
  return or.length === 1 ? or[0] : { $or: or }
}
