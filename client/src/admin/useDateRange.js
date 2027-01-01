import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { PRESETS, clampN, compareRange, daysIn, fmtDay, granularity, presetRange, qToday, rangeProblem, rangeText, restockOk } from './dateRange'
import { local } from '../lib/safeStorage.js'

// useDateRange(page): the date range of one admin page (Part 1). Kept in the URL (?preset=&from=&to=&n=&compare=) so it
// survives a reload and is shared by the tabs of the page; the last choice per page is remembered in device storage
// (inside try/catch). A page opened without a range uses its existing default.
const store = {
  get(k) { try { return JSON.parse(local.get(k) || 'null') } catch { return null } },
  set(k, v) { try { local.set(k, JSON.stringify(v)) } catch { /* private mode: the URL still keeps it */ } },
}
const N_KEY = 'nx_range_n' // the "Last N days" number, remembered for all pages (default 10)

// the global "Last restock date" (Settings), read once per visit
let restockPromise = null
export function useGlobalRestock() {
  const [d, setD] = useState('')
  useEffect(() => {
    let off = false
    restockPromise ||= api('/settings/admin').then((s) => s?.lastRestockDate || '').catch(() => { restockPromise = null; return '' })
    restockPromise.then((v) => { if (!off) setD(v) })
    return () => { off = true }
  }, [])
  return d
}
export const forgetGlobalRestock = () => { restockPromise = null }

// 'All time' (Round 16): the Qatar day of the first order / visit / ad spend entry (GET /analytics/first-day), read
// once per visit. The last answer is kept in device storage so a reload on ?range=all does not first show another range.
const FIRST_KEY = 'nx_first_days'
let firstPromise = null
function useFirstDays() {
  const [d, setD] = useState(() => store.get(FIRST_KEY))
  useEffect(() => {
    let off = false
    firstPromise ||= api('/analytics/first-day').then((v) => { store.set(FIRST_KEY, v); return v }).catch(() => { firstPromise = null; return null })
    firstPromise.then((v) => { if (!off && v) setD(v) })
    return () => { off = true }
  }, [])
  return d
}
// a new record older than the known first day (an import, a back-dated order) is seen on the next visit
export const forgetFirstDays = () => { firstPromise = null }

const VALID = new Set([...PRESETS.map((p) => p[0]), 'all'])

// productRestock: the product's "Batch purchased on" (product views); it wins over the global date
// since: the records 'All time' starts from on this page (orders, visits, ads, purchases = batch purchase dates;
// several = the earliest of them). Profit pages include purchases: a batch's whole base cost belongs to its purchase day
export function useDateRange(page, { defaultPreset = 'last30', allowAll = true, productRestock = '', since = ['orders', 'purchases'] } = {}) {
  const [params, setParams] = useSearchParams()
  const globalRestock = useGlobalRestock()
  const firstDays = useFirstDays()
  const today = qToday()
  const key = `nx_range:${page}`
  const fromUrl = params.has('preset') || params.has('from') || params.get('range') === 'all'
  const src = fromUrl
    ? { preset: params.get('range') === 'all' ? 'all' : params.get('preset'), from: params.get('from'), to: params.get('to'), n: params.get('n'), compare: params.get('compare') }
    : (store.get(key) || {})
  const n = clampN(src.n ?? store.get(N_KEY) ?? 10)
  let compare = ['previous', 'lastMonth'].includes(src.compare) ? src.compare : 'none'
  const restock = restockOk(productRestock, today) ? productRestock : restockOk(globalRestock, today) ? globalRestock : ''
  const restockFrom = restockOk(productRestock, today) ? 'product' : restock ? 'settings' : null
  let preset = VALID.has(src.preset) ? src.preset : src.from && src.to ? 'custom' : defaultPreset
  if (preset === 'all' && !allowAll) preset = defaultPreset
  // All time = the first record of this page's kinds -> today. Not known yet (first visit, still loading): today only
  // for a moment. No record at all: today, marked empty (the page shows its empty state).
  const known = since.map((k) => firstDays?.[k]).filter((k) => k && k <= today).sort()
  const allRange = { from: known[0] || today, to: today }
  const allEmpty = !!firstDays && known.length === 0
  const allPending = !firstDays
  let note = ''
  let range = preset === 'all' ? allRange : presetRange(preset, { n, restock, custom: { from: src.from, to: src.to }, today })
  if (preset === 'custom' && (!range?.from || rangeProblem(range.from, range.to, today))) {
    note = `The dates in the link were not valid (${rangeProblem(src.from || '', src.to || '', today)}); showing the default range.`
    preset = defaultPreset
    range = preset === 'all' ? allRange : presetRange(preset, { n, today })
  }
  if (preset === 'restock' && !range) {
    // no restock date (or one in the future): the preset is hidden and the default range is used
    preset = defaultPreset
    range = preset === 'all' ? allRange : presetRange(preset, { n, today })
  }
  const all = preset === 'all'
  if (all) compare = 'none' // All time has no earlier period
  const prev = range && compare !== 'none' ? compareRange(range.from, range.to, compare) : null
  const days = range ? daysIn(range.from, range.to) : null

  const set = (patch) => {
    const next = { preset, n, compare, from: range?.from, to: range?.to, ...patch }
    if (patch.n !== undefined) store.set(N_KEY, clampN(patch.n))
    const r = next.preset === 'all' ? null : presetRange(next.preset, { n: clampN(next.n), restock, custom: { from: next.from, to: next.to }, today: qToday() })
    const saved = { preset: next.preset, n: clampN(next.n), compare: next.compare, ...(r ? { from: r.from, to: r.to } : {}) }
    store.set(key, saved)
    setParams((p) => {
      const q = new URLSearchParams(p)
      for (const k of ['preset', 'from', 'to', 'n', 'compare', 'range']) q.delete(k)
      if (saved.preset === 'all') { q.set('range', 'all'); return q } // ?range=all: the dates follow the first record
      q.set('preset', saved.preset)
      if (r) { q.set('from', r.from); q.set('to', r.to) }
      if (saved.preset === 'lastN') q.set('n', String(saved.n))
      if (saved.compare !== 'none') q.set('compare', saved.compare)
      return q
    }, { replace: true })
  }
  const query = range ? `from=${range.from}&to=${range.to}${all ? '&all=1' : compare !== 'none' ? `&compare=${compare}` : ''}` : ''
  const from = range?.from || null
  const to = range?.to || null
  return useMemo(() => ({
    page, preset, n, compare, from, to, prev, days, granularity: days ? granularity(days) : null,
    query, restock, restockFrom, allowAll, note, set, all, empty: all && allEmpty, pending: all && allPending,
  }), [page, preset, n, compare, from, to, prev?.from, prev?.to, days, query, restock, restockFrom, allowAll, note, all, allEmpty, allPending]) // eslint-disable-line react-hooks/exhaustive-deps
}

// "10 Nov - 2 Dec 2026 (23 days) | by delivery date | compared with 18 Oct - 9 Nov 2026" (the same text as the exports)
export function rangeLabelText(r, basis) {
  if (!r.from) return `All time${basis ? ` | ${basis}` : ''}`
  const head = !r.all ? rangeText(r.from, r.to) : r.empty ? 'All time (no records yet)' : r.pending ? 'All time' : `All time (since ${fmtDay(r.from)})`
  return [head, basis, r.prev ? `compared with ${rangeText(r.prev.from, r.prev.to, false)}` : null].filter(Boolean).join(' | ')
}
