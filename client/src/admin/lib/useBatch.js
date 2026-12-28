import { useEffect, useState } from 'react'
import { api } from '../../lib/api'

// The batch tracker of every product (Round 16), from GET /analytics/batch (utils/batch.js: batchOf + trackerOf, the
// same numbers as the Dashboard's batch profit). Shared by the product tables (Ads and costs, Insights, Reports) for
// their "Recovered %" and "Profit per piece purchased" columns. One request per 30 s at most; a cost edit forgets it.
let cache = null // { at, promise }
export const forgetBatch = () => { cache = null }
export function loadBatch() {
  if (!cache || Date.now() - cache.at > 30000) {
    const promise = api('/analytics/batch').catch((e) => { cache = null; throw e })
    cache = { at: Date.now(), promise }
  }
  return cache.promise
}
// Map product id -> { ...tracker, name, unitsPurchased } (null while loading; an empty Map when it failed)
export function useBatchTrackers() {
  const [map, setMap] = useState(null)
  useEffect(() => {
    let off = false
    loadBatch()
      .then((d) => { if (!off) setMap(new Map(d.rows.map((r) => [r.id, { ...r.tracker, name: r.name, unitsPurchased: r.unitsPurchased }]))) })
      .catch(() => { if (!off) setMap(new Map()) })
    return () => { off = true }
  }, [])
  return map
}
// the value a column sorts by (rows without a tracker, or "No purchase recorded", always last)
export const trackerSortValue = (t, key) => {
  if (!t || t.status === 'no-purchase') return null
  const v = key === 'recovered' ? t.recoveredPct : t.profitPerPiece
  return v === null || v === undefined ? null : v
}
// rows sorted by a tracker column; sort = { key: 'recovered' | 'perPiece', dir: 1 | -1 } or null (unchanged)
export function sortByTracker(rows, sort, trackers, idOf = (r) => r.id) {
  if (!sort || !trackers) return rows
  return [...rows].sort((a, b) => {
    const x = trackerSortValue(trackers.get(idOf(a)), sort.key)
    const y = trackerSortValue(trackers.get(idOf(b)), sort.key)
    if (x === null && y === null) return 0
    if (x === null) return 1
    if (y === null) return -1
    return (x - y) * sort.dir
  })
}
