import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, Search } from 'lucide-react'
import { api } from '../../lib/api'
import { optimizeImg } from '../../lib/image'
import { DUR, EASE, useCountUp } from '../motion'
import { useTestWeek, actions, run } from '../lib/testWeek'
import TestRow, { EmptyRow } from './TestRow'

// WEEKLY CARD (layout W1): full width under the greeting, above the KPI cards, always open. "Add and test 3 new
// products this week": 3 slots derived from the products (oldest first), extras under them, the waiting-for-a-result
// list and the history line. Calm: no pop-ups, no sounds, no red. Counters and the bar animate once.

const VIS = { visible: 'Visible', ads: 'Hidden (ads only)', hidden: 'Hidden', pending: 'Pending deletion', archived: 'Archived' }

function Picker({ onClose }) {
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const input = useRef(null)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    let cancelled = false
    const t = setTimeout(() => {
      api(`/test-products/candidates?q=${encodeURIComponent(q.trim().slice(0, 80))}`)
        .then((d) => { if (!cancelled) setList(d) })
        .catch((e) => { if (!cancelled) setError(e.message) })
    }, 200)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q])
  const pick = async (id) => {
    if (busy) return
    setBusy(id)
    setError('')
    try { await run(() => actions.attach(id)); onClose() } catch (e) { setError(e.message) } finally { setBusy('') }
  }
  return (
    <div className="rounded-xl border border-[#E7E5E4] bg-white p-3" data-picker onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <div className="flex items-center gap-2">
        <label className="flex min-h-11 flex-1 items-center gap-2 rounded-lg border border-[#E7E5E4] px-3 focus-within:ring-2 focus-within:ring-[#2563EB]/40">
          <Search size={16} className="text-[#78716C]" aria-hidden="true" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your products" aria-label="Search your products"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none" maxLength={80} />
        </label>
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-3 text-sm text-[#57534E] hover:bg-[#F5F5F4]">Close</button>
      </div>
      <p className="mt-2 text-xs text-[#78716C]">It becomes one of this week's test products. Its visibility does not change.</p>
      {error && <p className="mt-2 text-xs text-[#57534E]" role="status">{error}</p>}
      <ul className="mt-2 max-h-72 divide-y divide-[#E7E5E4] overflow-y-auto" aria-busy={list === null}>
        {list?.length === 0 && <li className="py-3 text-sm text-[#78716C]">No product found (test products, deleted and archived ones are not listed).</li>}
        {list?.map((p) => (
          <li key={p.id}>
            <button type="button" disabled={!!busy} onClick={() => pick(p.id)} data-pick={p.id}
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-start hover:bg-[#F5F5F4] disabled:opacity-60">
              <span className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-[#F5F5F4]">{p.image && <img src={optimizeImg(p.image, 80)} alt="" className="h-full w-full object-cover" loading="lazy" />}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-[#111111]">{p.name}</span>
                <span className="block text-xs text-[#78716C]">{VIS[p.visibility] || ''}</span>
              </span>
              <span className="text-xs font-semibold text-[#2563EB]">{busy === p.id ? 'Adding…' : 'Choose'}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function WeeklyTestsCard({ onAddNew }) {
  const { data, error } = useTestWeek()
  const [picking, setPicking] = useState(false)
  const added = useCountUp(data?.added ?? 0)
  const running = useCountUp(data?.running ?? 0)

  if (!data) {
    return error
      ? <section className="rounded-2xl border border-[#E7E5E4] bg-white p-5 text-sm text-[#57534E]" data-weekly-card>{error}</section>
      : <section className="h-64 animate-pulse rounded-2xl border border-[#E7E5E4] bg-white" aria-label="Loading the weekly tests" data-weekly-card />
  }
  const pct = Math.round(((data.added + data.running) / 6) * 100)
  const empty = data.slots.some((s) => !s)

  return (
    <section className="flex flex-col gap-3.5 rounded-2xl border border-[#E7E5E4] bg-white p-4 sm:p-5" data-weekly-card aria-labelledby="nx-weekly-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="nx-weekly-title" className="text-base font-semibold text-[#111111]">Add and test 3 new products this week</h2>
          <div className="text-[13px] text-[#78716C]" data-week-label>{data.week.label}</div>
        </div>
        <div className="flex flex-col items-end gap-0.5 text-xs text-[#57534E]" data-counters>
          <div>Added <span className="font-bold tabular-nums text-[#111111]" data-added>{Math.round(added)}/3</span></div>
          <div>Ads running <span className="font-bold tabular-nums text-[#2563EB]" data-running>{Math.round(running)}/3</span></div>
        </div>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-[#E7E5E4]" role="progressbar" aria-label="This week's progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <motion.div className="h-full origin-left rounded-full bg-[#2563EB] rtl:origin-right" initial={{ scaleX: 0 }} animate={{ scaleX: pct / 100 }}
          transition={{ duration: DUR.count, ease: EASE }} />
      </div>

      {data.allRunning && (
        <div className="flex items-center gap-3.5 rounded-2xl border border-[#E7E5E4] bg-[#F5F5F4] p-4" data-week-done role="status">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white" aria-hidden="true"><Check size={15} strokeWidth={3} /></span>
          <div className="flex flex-col gap-0.5">
            <div className="text-[15px] font-semibold text-[#111111]">This week is done: 3 new products with ads running.</div>
            <div className="text-[13px] text-[#57534E]">Mark each one Winner or Not winning when the ads have run. Next 3 slots appear on {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][data.settings.weekStartsOn]}.</div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2" data-slots>
        {data.slots.map((row, i) => (row
          ? <TestRow key={row.id} row={row} n={i + 1} data={data} />
          : <EmptyRow key={`empty-${i}`} n={i + 1} onAdd={onAddNew} />))}
      </div>

      {data.extras.length > 0 && (
        <div className="flex flex-col gap-2" data-extras>
          <div className="text-xs font-semibold text-[#57534E]">+{data.extras.length} extra</div>
          {data.extras.map((row) => <TestRow key={row.id} row={row} n={0} data={data} />)}
        </div>
      )}

      {picking && <Picker onClose={() => setPicking(false)} />}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#78716C]">
        <span>Missed slots do not carry over. Next week is again 3.</span>
        {!picking && (
          <button type="button" onClick={() => setPicking(true)} data-pick-existing aria-expanded={picking}
            className={`min-h-11 rounded-lg px-1 font-semibold text-[#2563EB] hover:underline sm:min-h-0 ${empty ? '' : 'opacity-90'}`}>Pick an existing product</button>
        )}
      </div>

      {data.waiting.total > 0 && (
        <div className="flex flex-col gap-2 border-t border-[#E7E5E4] pt-3" data-waiting>
          <div className="text-sm font-semibold text-[#111111]">Waiting for a result</div>
          <p className="-mt-1 text-xs text-[#78716C]">Test products of earlier weeks with ads running for more than {data.settings.reminderDays} days.</p>
          {data.waiting.items.map((row) => <TestRow key={row.id} row={row} n={0} data={data} waiting />)}
          {data.waiting.total > data.waiting.items.length && (
            <div className="text-xs text-[#78716C]" data-waiting-more>and {data.waiting.total - data.waiting.items.length} more</div>
          )}
        </div>
      )}

      <div className="text-xs text-[#78716C]" data-history>Weeks with 3 products running: {data.history.full} of the last {data.history.of}</div>
    </section>
  )
}
