import { useEffect, useState } from 'react'
import { api } from '../../lib/api'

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
  attach: (id) => post('/attach', { id }),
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
