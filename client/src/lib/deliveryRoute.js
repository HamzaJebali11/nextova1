// DELIVERY ROUTE ORDER (same rules as server/src/utils/deliveryRoute.js, so the Excel export matches the screen)
//
// mode 'route' (default): zones in NUMBER order (2 before 10, never 1 → 20 → 1), orders without a zone last;
//   inside a zone: oldest order first, then street, then building (numeric).
// mode 'oldest': every order by date, oldest first.
// pinOverdue: zones that have an order older than 2 days come first (still in number order among themselves).
// mode 'area': by municipality (in the order of the areas list, muniOrder), then area (A-Z); orders whose area is not in
//   the list ("other") after them, orders without an area last ("No area"); inside an area: the zone route order.

export const OVERDUE_MS = 2 * 24 * 60 * 60 * 1000

const numOrInf = (v) => {
  const m = String(v ?? '').match(/\d+/)
  return m ? Number(m[0]) : Number.POSITIVE_INFINITY
}
const natural = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true })
const time = (o) => new Date(o.createdAt).getTime()

export const isOverdue = (o, now = Date.now()) => now - time(o) > OVERDUE_MS
export const zoneKey = (o) => String(o.customer?.zone ?? '').trim()

// the area group of an order: { muni: municipality key | '~other' | '~none', area: the area's name (or typed text) }
export function areaGroup(o) {
  const c = o.customer || {}
  if (c.areaKey === 'other') return { muni: '~other', area: String(c.areaOther || c.area || '').trim() }
  if (c.areaKey && c.municipalityKey) return { muni: c.municipalityKey, area: String(c.areaNameEn || c.area || '') }
  return { muni: '~none', area: '' }
}

const byZone = (a, b) => {
  const za = zoneKey(a)
  const zb = zoneKey(b)
  return numOrInf(za) - numOrInf(zb) || natural(za, zb) || time(a) - time(b)
    || natural(a.customer?.street, b.customer?.street) || natural(a.customer?.building, b.customer?.building)
}

export function routeSort(list, { mode = 'route', pinOverdue = false, now = Date.now(), muniOrder = [] } = {}) {
  const out = [...list]
  if (mode === 'oldest') return out.sort((a, b) => time(a) - time(b))
  if (mode === 'area') {
    const rank = (m) => (m === '~none' ? 1e6 + 1 : m === '~other' ? 1e6 : muniOrder.indexOf(m) < 0 ? 1e5 : muniOrder.indexOf(m))
    return out.sort((a, b) => {
      const ga = areaGroup(a)
      const gb = areaGroup(b)
      return rank(ga.muni) - rank(gb.muni) || natural(ga.muni, gb.muni) || ga.area.localeCompare(gb.area) || byZone(a, b)
    })
  }

  const overdueZones = new Set(pinOverdue ? out.filter((o) => isOverdue(o, now)).map(zoneKey) : [])
  return out.sort((a, b) => {
    const za = zoneKey(a)
    const zb = zoneKey(b)
    if (pinOverdue) {
      const pa = overdueZones.has(za) ? 0 : 1
      const pb = overdueZones.has(zb) ? 0 : 1
      if (pa !== pb) return pa - pb
    }
    return (
      numOrInf(za) - numOrInf(zb) ||
      natural(za, zb) ||
      time(a) - time(b) ||
      natural(a.customer?.street, b.customer?.street) ||
      natural(a.customer?.building, b.customer?.building)
    )
  })
}

// "Products to prepare": units per product and option. In this store a pack is already stored as
// its number of units (2 packs = qty 2), so units = quantity on the order line. Free gifts are listed too.
export function productsToPrepare(list) {
  const map = new Map()
  for (const o of list) {
    for (const it of o.items || []) {
      const gift = it.price === 0
      const name = String(it.name || '').replace(/ \(free gift\)$/, '')
      const key = `${name}|${it.variantName || ''}|${gift ? 'gift' : ''}`
      const row = map.get(key) || { name, variant: it.variantName || '', gift, units: 0, orders: 0 }
      row.units += Number(it.qty) || 0
      row.orders += 1
      map.set(key, row)
      // paid add-ons (for example the pump): their own line, so they are packed too ("PUMP: YES")
      for (const a of it.addons || []) {
        const k = `${a.name}||addon`
        const r = map.get(k) || { name: a.name, variant: '', gift: false, addon: true, units: 0, orders: 0 }
        r.units += Number(a.qty) || 0
        r.orders += 1
        map.set(k, r)
      }
      // add-ons the customer declined ("PUMP: NO"): orders only, nothing to pack
      for (const d of it.declined || []) {
        const k = `${d.name}||declined`
        const r = map.get(k) || { name: d.name, variant: '', gift: false, addon: true, declined: true, units: 0, orders: 0 }
        r.orders += 1
        map.set(k, r)
      }
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name) || natural(a.variant, b.variant) || Number(a.gift) - Number(b.gift))
}
