import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Plus, Search, X } from 'lucide-react'
import { api } from '../../lib/api'
import { toast } from '../lib/toast'
import { optimizeImg } from '../../lib/image'
import { testsChanged } from '../lib/testWeek'

// WEEKLY AD SPEND (Dashboard › Weekly routine › Ad spend, and the "Tests" pill). One row per product: the products
// with "Ads running" ticked that week and those with ad spend in the last 4 weeks (+ "Add another product"). Saving
// writes the existing Ads and costs entries (7 daily parts, flagged "weekly reminder"); saving again replaces only those.
// Manual entries of that week: a warning first ("Save anyway" / "Cancel"). Missed weeks carry over, oldest first.

const AMOUNT = /^(0|[1-9]\d{0,5})(\.\d{1,2})?$/
const MAX = 100000
const money = (n) => `QAR ${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
const btn = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition-colors duration-150 disabled:opacity-50'

// '' = 0; else a message or null
function amountProblem(v) {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (!AMOUNT.test(s)) return 'Numbers only, 0 or more, at most 2 decimals'
  if (Number(s) > MAX) return `At most ${MAX.toLocaleString('en-US')} QAR a week`
  return null
}

export default function AdSpendTab({ state: given, compact = false }) {
  // right after a save, the state the server answered is used until the card has reloaded (no stale week chips)
  const [after, setAfter] = useState(null) // { base: the state it replaces, value }
  const state = after && after.base === given ? after.value : given
  const pending = state?.pending || []
  const [week, setWeek] = useState(() => pending[0]?.key || state?.lastWeek?.key || '')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [values, setValues] = useState({}) // product id -> typed text
  const [added, setAdded] = useState([]) // rows added with "Add another product"
  const [busy, setBusy] = useState('')
  const [warn, setWarn] = useState(null) // [{ product, name, amount }] manual entries: confirm first
  const [done, setDone] = useState(null) // { label, total, profit }
  const [adding, setAdding] = useState(false)
  const [loadedFor, setLoadedFor] = useState('')
  const busyRef = useRef(false)

  // a week saved elsewhere (another tab) or the first pending week changed: follow it unless one was chosen here
  const firstPending = pending[0]?.key || ''
  const [followed, setFollowed] = useState(firstPending)
  if (firstPending !== followed) {
    setFollowed(firstPending)
    if (firstPending && !pending.some((p) => p.key === week)) setWeek(firstPending)
  }

  const load = useCallback((key) => api(`/adspend/weekly${key ? `?week=${encodeURIComponent(key)}` : ''}`)
    .then((d) => {
      setData(d)
      setLoadedFor(d.week.key)
      setValues(Object.fromEntries(d.rows.map((r) => [r.id, r.amount === null || r.amount === undefined ? '' : String(r.amount)])))
      setAdded([])
      setError('')
    })
    .catch((e) => setError(e.message || 'Could not load the ad spend')), [])

  useEffect(() => { if (week) load(week) }, [week, load])

  const rows = data ? [...data.rows, ...added] : []
  const problems = Object.fromEntries(rows.map((r) => [r.id, amountProblem(values[r.id])]))
  const invalid = rows.some((r) => problems[r.id])
  const isPending = pending.some((p) => p.key === week)
  const loading = !data || loadedFor !== week

  async function save({ noAds = false, confirmManual = false } = {}) {
    if (busyRef.current || invalid) return
    // the warning first (the server checks again)
    if (!noAds && !confirmManual) {
      const manual = rows.filter((r) => r.manual > 0 && Number(values[r.id] || 0) > 0)
      if (manual.length) { setWarn(manual.map((r) => ({ product: r.id, name: r.name, amount: r.manual }))); return }
    }
    busyRef.current = true
    setBusy(noAds ? 'noads' : 'save')
    setError('')
    try {
      const body = {
        week,
        rows: rows.map((r) => ({ product: r.id, amount: noAds ? '0' : String(values[r.id] || '').trim() || '0' })),
        ...(noAds ? { noAds: true } : {}),
        ...(confirmManual ? { confirmManual: true } : {}),
      }
      const r = await api('/adspend/weekly', { method: 'POST', body })
      setWarn(null)
      if (r.state) setAfter({ base: given, value: r.state })
      setDone({ label: r.week.label, last: r.week.key === state?.lastWeek?.key, total: r.total, profit: r.profit, noAds })
      toast('Ad spend saved')
      const next = r.state.pending[0]?.key
      await testsChanged() // the card, the pill and the Due tag follow at once
      if (next && next !== week) setWeek(next)
      else await load(week)
    } catch (e) {
      if (e.status === 409 && e.data?.code === 'MANUAL') setWarn(e.data.manual)
      else setError(e.message || 'Could not save')
    } finally {
      busyRef.current = false
      setBusy('')
    }
  }

  async function later() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy('later')
    try { const r = await api('/adspend/weekly/snooze', { method: 'POST' }); if (r?.state) setAfter({ base: given, value: r.state }); await testsChanged() } catch (e) { setError(e.message || 'Could not save') } finally { busyRef.current = false; setBusy('') }
  }

  if (error && !data) return <p className="rounded-xl bg-[#F5F5F4] p-3 text-sm text-[#57534E]" data-adspend-error>{error}</p>
  if (!data) return <div className="h-40 animate-pulse rounded-xl bg-[#F5F5F4]" aria-label="Loading the ad spend" />

  const allSaved = pending.length === 0
  return (
    <div className="flex flex-col gap-3" data-adspend-tab data-week={week}>
      {/* the weeks to enter, oldest first (missed weeks carry over) */}
      {pending.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weeks to enter" data-adspend-weeks>
          {pending.map((p) => (
            <button key={p.key} type="button" onClick={() => { setDone(null); setWarn(null); setWeek(p.key) }} aria-pressed={p.key === week}
              className={`min-h-11 rounded-full border px-3 text-xs font-semibold transition-colors duration-150 sm:min-h-9 ${p.key === week ? 'border-[#2563EB] bg-[#2563EB]/5 text-[#2563EB]' : 'border-[#E7E5E4] bg-white text-[#57534E] hover:bg-[#F5F5F4]'}`}>
              {p.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm font-semibold text-[#111111]" data-adspend-week-label>{data.week.label}</div>
        {isPending
          ? <div className="text-xs text-[#78716C]">{pending.length > 1 ? `${pending.length} weeks to enter, oldest first` : 'Enter what you spent on ads this week'}</div>
          : <div className="text-xs text-[#78716C]">{data.saved ? `Saved, total ${money(data.saved.total)}` : ''}</div>}
      </div>

      {done && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#E7E5E4] bg-[#F5F5F4] p-3" role="status" data-adspend-done>
          <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
          <div className="flex min-w-0 flex-col gap-0.5 text-sm">
            <div className="font-semibold text-[#111111]">{done.noAds ? `No ads saved for ${done.label}` : `Saved ${money(done.total)} for ${done.label}`}</div>
            {done.profit && (
              <div className="text-xs text-[#57534E]" data-profit-line>
                {done.last ? 'Last week' : done.label}: delivered revenue {money(done.profit.revenue)}, full cost {money(done.profit.fullCost)}, profit {money(done.profit.profit)}
              </div>
            )}
          </div>
        </div>
      )}

      {allSaved && !done && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#E7E5E4] bg-[#F5F5F4] p-3 text-sm font-semibold text-[#111111]" data-adspend-saved>
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
          Ad spend saved for this week
        </div>
      )}

      {loading ? <div className="h-24 animate-pulse rounded-xl bg-[#F5F5F4]" /> : (
        <div className="flex flex-col gap-2" data-adspend-rows>
          {rows.length === 0 && <p className="text-xs text-[#78716C]">No product had ads running or ad spend in the last 4 weeks.</p>}
          {rows.map((r) => {
            const bad = problems[r.id]
            const id = `nx-ad-${r.id}`
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-[#E7E5E4] bg-white px-3 py-2" data-adspend-row={r.id}>
                {r.image
                  ? <img src={optimizeImg(r.image, 80)} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
                  : <div className="h-9 w-9 shrink-0 rounded-lg bg-[#F5F5F4]" aria-hidden="true" />}
                <div className="min-w-0 flex-1 basis-32">
                  <label htmlFor={id} className="block truncate text-sm font-semibold text-[#111111]">{r.name}</label>
                  <div className="text-xs text-[#78716C]">
                    {r.lastWeek > 0 ? `Last week ${money(r.lastWeek)}` : 'Last week: none'}
                    {r.adsRunning ? ' · Ads running' : ''}
                    {r.manual > 0 ? ` · ${money(r.manual)} entered by hand` : ''}
                  </div>
                  {!compact && (
                    <Link to={`/admin/ads?week=${data.week.key}&product=${r.id}`} className="inline-flex min-h-8 items-center text-xs font-semibold text-[#2563EB] hover:underline" data-per-day>
                      Enter per day instead
                    </Link>
                  )}
                </div>
                <div className="flex w-full flex-col gap-0.5 sm:w-36">
                  <div className={`flex h-11 items-center rounded-lg border bg-white px-2.5 focus-within:ring-2 focus-within:ring-[#2563EB] ${bad ? 'border-red-600' : 'border-[#E7E5E4]'}`}>
                    <span className="me-1.5 text-xs text-[#78716C]">QAR</span>
                    <input id={id} inputMode="decimal" autoComplete="off" placeholder={r.lastWeek > 0 ? String(r.lastWeek) : '0'} dir="ltr"
                      value={values[r.id] ?? ''} onChange={(e) => { setDone(null); setValues((v) => ({ ...v, [r.id]: e.target.value.replace(',', '.') })) }}
                      aria-invalid={bad ? 'true' : undefined} aria-describedby={bad ? `${id}-err` : undefined}
                      className="w-full min-w-0 bg-transparent text-end text-sm tabular-nums text-[#111111] outline-none placeholder:text-[#A8A29E]" data-adspend-input />
                  </div>
                  {bad && <span id={`${id}-err`} className="text-[11px] text-red-600" data-adspend-field-error>{bad}</span>}
                </div>
              </div>
            )
          })}

          {adding
            ? <ProductSearch exclude={new Set(rows.map((r) => r.id))} onClose={() => setAdding(false)}
                onPick={(p) => { setAdded((a) => [...a, { ...p, lastWeek: 0, manual: 0, amount: null, adsRunning: false }]); setAdding(false) }} />
            : (
              <button type="button" onClick={() => setAdding(true)} data-add-product
                className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-[#2563EB] hover:underline">
                <Plus size={15} aria-hidden="true" />Add another product
              </button>
            )}
        </div>
      )}

      {warn && (
        <div className="flex flex-col gap-2 rounded-xl border border-[#2563EB] bg-[#2563EB]/5 p-3" role="alertdialog" aria-label="Manual ad spend this week" data-manual-warning>
          {warn.map((m) => (
            <p key={m.product} className="text-sm text-[#111111]">
              <span className="font-semibold">{m.name}</span>: You already have manual ad spend for this product this week ({money(m.amount)}). Saving will add the weekly amount on top.
            </p>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={() => save({ confirmManual: true })} data-save-anyway
              className={`${btn} bg-[#2563EB] text-white hover:bg-[#1D4ED8]`}>Save anyway</button>
            <button type="button" onClick={() => setWarn(null)} data-cancel-warning
              className={`${btn} border border-[#E7E5E4] bg-white text-[#111111] hover:bg-[#F5F5F4]`}>Cancel</button>
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600" role="alert" data-adspend-error>{error}</p>}

      {!warn && (
        <div className="flex flex-wrap items-center gap-2" data-adspend-actions>
          <button type="button" disabled={!!busy || invalid || loading} onClick={() => save()} data-save-week
            className={`${btn} bg-[#2563EB] text-white hover:bg-[#1D4ED8]`}>{busy === 'save' ? 'Saving…' : isPending ? 'Save week' : 'Save again'}</button>
          <button type="button" disabled={!!busy || loading} onClick={() => save({ noAds: true })} data-no-ads
            className={`${btn} border border-[#E7E5E4] bg-white text-[#111111] hover:bg-[#F5F5F4]`}>{busy === 'noads' ? 'Saving…' : 'No ads this week'}</button>
          {state?.due && (
            <button type="button" disabled={!!busy} onClick={later} data-remind-later
              className={`${btn} text-[#57534E] hover:bg-[#F5F5F4]`}>Remind me tomorrow</button>
          )}
        </div>
      )}
      {state?.snoozedUntil && <p className="text-xs text-[#78716C]" data-snoozed>Reminder hidden until tomorrow. Nothing is lost.</p>}
      {!isPending && !done && <p className="text-xs text-[#78716C]">Saving again replaces only the amounts saved here, never the entries you added on the Ads and costs page.</p>}
    </div>
  )
}

// "Add another product": search by name (debounced), arrows / Enter / Escape
function ProductSearch({ exclude, onPick, onClose }) {
  const [q, setQ] = useState('')
  const [items, setItems] = useState(null)
  const [active, setActive] = useState(0)
  const input = useRef(null)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    let cancelled = false
    const t = setTimeout(() => {
      api(`/adspend/weekly/products${q.trim() ? `?q=${encodeURIComponent(q.trim().slice(0, 100))}` : ''}`)
        .then((d) => { if (!cancelled) { setItems(d.items); setActive(0) } })
        .catch(() => { if (!cancelled) setItems([]) })
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q])
  const list = (items || []).filter((p) => !exclude.has(p.id))
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(list.length - 1, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (list[active]) onPick(list[active]) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
  }
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-[#E7E5E4] bg-white p-2" data-product-search>
      <div className="flex items-center gap-2">
        <div className="flex h-11 flex-1 items-center gap-2 rounded-lg border border-[#E7E5E4] px-2.5 focus-within:ring-2 focus-within:ring-[#2563EB]">
          <Search size={15} className="text-[#A8A29E]" aria-hidden="true" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} maxLength={100}
            placeholder="Search a product" role="combobox" aria-expanded="true" aria-controls="nx-ad-products" aria-autocomplete="list"
            aria-activedescendant={list[active] ? `nx-ad-p-${list[active].id}` : undefined}
            className="w-full min-w-0 bg-transparent text-sm outline-none" />
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-lg text-[#57534E] hover:bg-[#F5F5F4]"><X size={16} /></button>
      </div>
      <ul id="nx-ad-products" role="listbox" aria-label="Products" className="max-h-60 overflow-y-auto">
        {items === null && <li className="p-2 text-xs text-[#78716C]">Loading…</li>}
        {items !== null && list.length === 0 && <li className="p-2 text-xs text-[#78716C]">No product found</li>}
        {list.map((p, i) => (
          <li key={p.id} id={`nx-ad-p-${p.id}`} role="option" aria-selected={i === active}
            onMouseEnter={() => setActive(i)} onClick={() => onPick(p)} data-product-option
            className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm ${i === active ? 'bg-[#F5F5F4]' : ''}`}>
            {p.image ? <img src={optimizeImg(p.image, 64)} alt="" className="h-7 w-7 rounded-md object-cover" /> : <span className="h-7 w-7 rounded-md bg-[#F5F5F4]" />}
            <span className="truncate text-[#111111]">{p.name}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
