import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { local } from '../../lib/safeStorage.js'

// WEEKLY TEST PRODUCTS (client): the Dashboard card and the "Tests 1/3" pill read the SAME answer from
// /test-products/week. One request at a time, kept 15 seconds, fetched again after every action and when another
// tab or the product form changed something (event nx:tests-changed).

const TTL = 15 * 1000
let state = { data: null, at: 0, error: '' }
let pending = null
const subs = new Set()
const emit = () => subs.forEach((fn) => fn(state))

export function loadWeek(force = false) {
  if (!force && state.data && Date.now() - state.at < TTL) return Promise.resolve(state.data)
  if (pending) return pending
  pending = api('/test-products/week')
    .then((data) => { state = { data, at: Date.now(), error: '' }; return data })
    .catch((e) => { state = { ...state, error: e.message || 'Could not load the weekly tests' }; return state.data })
    .finally(() => { pending = null; emit() })
  return pending
}

export function testsChanged() {
  state = { ...state, at: 0 }
  try { window.dispatchEvent(new Event('nx:tests-changed')) } catch { /* old browser */ }
  return loadWeek(true)
}

export function useTestWeek() {
  const [s, setS] = useState(state)
  useEffect(() => {
    subs.add(setS)
    loadWeek()
    const again = () => loadWeek(true)
    const onFocus = () => loadWeek()
    window.addEventListener('nx:tests-changed', again)
    window.addEventListener('focus', onFocus)
    // a new week (Sunday 00:00) or the blue dot day: checked once a minute while a page is open
    const id = setInterval(() => loadWeek(), 60 * 1000)
    return () => {
      subs.delete(setS)
      window.removeEventListener('nx:tests-changed', again)
      window.removeEventListener('focus', onFocus)
      clearInterval(id)
    }
  }, [])
  return s
}

// the actions (each one is checked again by the server; a second click changes nothing)
const post = (path, body) => api(`/test-products${path}`, { method: 'POST', body })
export const actions = {
  ads: (id, on) => post(`/${id}/ads`, { on }),
  win: (id) => post(`/${id}/win`),
  undoWin: (id) => post(`/${id}/win/undo`),
  lose: (id) => post(`/${id}/lose`, { confirm: true }),
  restore: (id) => post(`/${id}/restore`),
  // "Choose from catalog": retest true only after the "Test it again?" confirmation of a winner
  choose: (id, retest = false) => post('/choose', retest ? { id, retest: true } : { id }),
}

// an empty slot (nothing in it, or its product was removed)
export const isEmptySlot = (row) => !row || !!row.removed
// the slot whose catalog panel shows: the one opened, or (if another tab or admin filled it meanwhile) the first
// empty one; -1 when no slot is empty any more
export function pickerSlot(slots, picking) {
  if (picking < 0) return -1
  return isEmptySlot(slots[picking]) ? picking : slots.findIndex(isEmptySlot)
}

// the catalog list (20 per page, search by name)
export function loadCatalog(q, page = 1) {
  const p = new URLSearchParams()
  const t = String(q || '').trim().slice(0, 100)
  if (t) p.set('q', t)
  if (page > 1) p.set('page', String(page))
  const qs = p.toString()
  return api(`/test-products/catalog${qs ? `?${qs}` : ''}`)
}

// "never tested" / "tested last week · 15 Dec" / "tested 5 weeks ago · 16 Nov" / "winner"
export function testedText(last) {
  if (!last) return 'never tested'
  if (last.winner) return 'winner'
  const d = new Date(last.weekStart)
  const day = Number.isNaN(d.getTime()) ? '' : ` · ${new Date(d.getTime() + 3 * 3600 * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`
  const w = last.weeksAgo
  return `${w <= 0 ? 'tested this week' : w === 1 ? 'tested last week' : `tested ${w} weeks ago`}${day}`
}
export async function run(fn) {
  try { return await fn() } finally { await testsChanged() }
}

export const siteOf = (data) => (data?.site || window.location.origin).replace(/\/+$/, '')

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // older browsers / no permission: a hidden text box
    try {
      const t = document.createElement('textarea')
      t.value = text
      t.setAttribute('readonly', '')
      t.style.position = 'fixed'
      t.style.opacity = '0'
      document.body.appendChild(t)
      t.select()
      const ok = document.execCommand('copy')
      t.remove()
      return ok
    } catch {
      return false
    }
  }
}

// "Added today", "Added 2 days ago" (Qatar calendar days)
export function addedText(at, now = Date.now()) {
  if (!at) return 'Added'
  const day = (ms) => Math.floor((ms + 3 * 3600 * 1000) / 86400000)
  const d = day(now) - day(new Date(at).getTime())
  return d <= 0 ? 'Added today' : d === 1 ? 'Added yesterday' : `Added ${d} days ago`
}
export function daysLeft(at, now = Date.now()) {
  const ms = new Date(at).getTime() - now
  return Math.max(0, Math.ceil(ms / 86400000))
}

// WEEKLY ROUTINE (card + pill): the ad spend reminder lives in the same answer (data.adSpend)
export const adDue = (data) => !!data?.adSpend?.due
// the tab that needs attention: Ad spend when it is due and the tests are done or it is the first day of the week
export function defaultTab(data) {
  if (!adDue(data)) return 'tests'
  return data.allRunning || data.resolved || data.week?.day === 0 ? 'adspend' : 'tests'
}
// the pill dot: blue from the "Blue dot" day while fewer than 3 run, and while ad spend is due
export const pillBlue = (data) => !!data?.week?.blueDot || adDue(data)
// everything done (3 slots decided and no week of ad spend left to enter): the card folds to one line
export const routineDone = (data) => !!data?.resolved && !(data?.adSpend?.pending?.length)

// THE CLOSABLE BAR (Dashboard "Weekly routine", option C1): open / closed is remembered on this device
const CHOICE = 'nx_routine_open' // { open: true | false, day: 'YYYY-MM-DD' (Qatar day of the choice) }
const qNow = (now = Date.now()) => new Date(now + 3 * 3600 * 1000)
export const qDay = (now = Date.now()) => qNow(now).toISOString().slice(0, 10)
export function readChoice() {
  try {
    const v = JSON.parse(local.get(CHOICE) || 'null')
    return v && typeof v === 'object' && typeof v.open === 'boolean' ? { open: v.open, day: typeof v.day === 'string' ? v.day : '' } : null
  } catch { return null } // no storage, private mode, broken value
}
export function saveChoice(open, now = Date.now()) {
  try { local.set(CHOICE, JSON.stringify({ open: !!open, day: qDay(now) })) } catch { /* not kept: this visit only */ }
}
// it opens by itself only: on Sunday while ad spend is due; on Thursday, Friday or Saturday while fewer than 3 tests run
export function autoOpen(data, now = Date.now()) {
  const wd = qNow(now).getUTCDay()
  return (wd === 0 && adDue(data)) || (wd >= 4 && (data?.running ?? 0) < 3)
}
// the first state: a choice made TODAY wins (closed today = stays closed today); else the automatic rule; else the last
// choice on this device; else closed
export function firstOpen(data, choice = readChoice(), now = Date.now()) {
  if (choice && choice.day === qDay(now)) return choice.open
  if (autoOpen(data, now)) return true
  return choice ? choice.open : false
}

// ONLY ONE weekly routine panel is open at a time: the Dashboard "Weekly routine" bar or the top-bar "Tests" panel.
// Opening one tells the other (event nx:routine-open, detail = who opened); the other closes itself.
export function claimRoutine(who) {
  try { window.dispatchEvent(new CustomEvent('nx:routine-open', { detail: who })) } catch { /* old browser */ }
}
export function useRoutineClaim(who, open, close) {
  useEffect(() => {
    if (!open) return undefined
    const on = (e) => { if (e.detail !== who) close() }
    window.addEventListener('nx:routine-open', on)
    return () => window.removeEventListener('nx:routine-open', on)
  }, [who, open, close])
}
