import { useEffect, useState } from 'react'
import { api } from './api'

// DELIVERY AREAS (client): the list comes from the server (GET /areas, the ONE list in server/src/config/areas.js);
// nothing is copied here. Kept 60 seconds, one request at a time. Search ignores case, accents and Arabic diacritics,
// and matches the start of a word first ("man" → Al Mansoura, "منص" → المنصورة).

const TTL = 60 * 1000
let cache = { data: null, at: 0 }
let pending = null

export function loadAreas(force = false) {
  if (!force && cache.data && Date.now() - cache.at < TTL) return Promise.resolve(cache.data)
  if (pending) return pending
  pending = api('/areas')
    .then((data) => { cache = { data, at: Date.now() }; return data })
    .finally(() => { pending = null })
  return pending
}

export function useAreas() {
  const [state, setState] = useState(() => ({ data: cache.data, error: '' }))
  useEffect(() => {
    let alive = true
    loadAreas().then((data) => { if (alive) setState({ data, error: '' }) })
      .catch((e) => { if (alive) setState((s) => ({ data: s.data, error: e.message || 'Could not load the areas' })) })
    return () => { alive = false }
  }, [])
  return state
}

// text for matching: lower case, no accents, no Arabic diacritics or tatweel, one form of alef / ta marbuta / ya
export function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

// the words of a name, also without the Arabic article (المنصورة → منصوره) so a search can start inside it
function words(name) {
  const w = norm(name).split(' ').filter(Boolean)
  return [...w, ...w.filter((x) => x.startsWith('ال') && x.length > 2).map((x) => x.slice(2))]
}

// 3 = the name starts with the search, 2 = a word starts with it, 1 = it is inside the name (or the municipality's), 0 = no
export function scoreOf(area, muni, q) {
  const n = norm(q)
  if (!n) return 1
  let best = 0
  for (const name of [area.nameEn, area.nameAr]) {
    const full = norm(name)
    if (full.startsWith(n)) return 3
    if (words(name).some((w) => w.startsWith(n)) || (n.includes(' ') && full.includes(` ${n}`))) best = Math.max(best, 2)
    else if (full.includes(n)) best = Math.max(best, 1)
  }
  if (!best && muni && [muni.nameEn, muni.nameAr].some((m) => norm(m).startsWith(n) || words(m).some((w) => w.startsWith(n)))) best = 1
  return best
}

// the groups with the matching areas, best matches first (groups whose best match is better come first)
export function searchAreas(groups, q) {
  const out = []
  for (const [gi, g] of (groups || []).entries()) {
    const areas = g.areas.map((a, i) => ({ a, i, s: scoreOf(a, g, q) })).filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s || x.i - y.i).map((x) => x.a)
    if (areas.length) out.push({ ...g, areas, best: Math.max(...areas.map((a) => scoreOf(a, g, q))), gi })
  }
  return out.sort((x, y) => (norm(q) ? y.best - x.best : 0) || x.gi - y.gi)
}

export function findArea(data, key) {
  for (const g of data?.municipalities || []) {
    const a = g.areas.find((x) => x.key === key)
    if (a) return { ...a, municipality: g }
  }
  return null
}

// the area's fee before the free-delivery threshold (the server decides it again): the area's own fee, else the store fee
export function areaFeeOf(data, key) {
  const a = key && key !== 'other' ? findArea(data, key) : null
  return a ? Number(a.fee) : undefined
}

// ADMIN: every area (also the ones switched off: older orders may have them), for the Orders filter and its chips
let adminCache = null
export const adminAreasNow = () => adminCache
export function loadAdminAreas() {
  if (adminCache) return Promise.resolve(adminCache)
  return api('/areas/admin').then((d) => { adminCache = d; return d })
}
// the chip label of one filter key
export function areaFilterLabel(key) {
  if (key === 'other') return 'Other area'
  if (key === 'none') return 'Area not set'
  return findArea(adminCache, key)?.nameEn || key
}
