import { useId, useState } from 'react'
import { CalendarRange, Info } from 'lucide-react'
import { COMPARES, MAX_DAYS, PRESETS, qToday, rangeProblem } from '../dateRange'
import { rangeLabelText } from '../useDateRange'

// The shared date range control (Part 1): quick presets (Day / Week / Month = the old buttons), every preset in one
// list, "Last N days", Custom (From / To pickers) and the Compare switch. Native inputs: keyboard and phone friendly.
// r = useDateRange(...) from ../useDateRange.js
const pill = (on) => `min-h-9 rounded-full px-3 text-sm font-medium transition-colors ${on ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`
const field = 'min-h-9 rounded-lg border bg-white px-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]'

export function DateRangeControl({ r, quick = ['today', 'week', 'month'], compareOff = false }) {
  const id = useId()
  const today = qToday()
  const [draft, setDraft] = useState({ from: r.from || today, to: r.to || today })
  const [nDraft, setNDraft] = useState(String(r.n))
  // follow a change made elsewhere (a quick button, the URL): adjusted while rendering, no effect needed
  const sync = `${r.preset}|${r.from}|${r.to}|${r.n}`
  const [seen, setSeen] = useState(sync)
  if (seen !== sync) {
    setSeen(sync)
    if (r.preset !== 'custom') setDraft({ from: r.from || today, to: r.to || today })
    setNDraft(String(r.n))
  }
  const problem = r.preset === 'custom' ? rangeProblem(draft.from, draft.to, today) : ''
  const options = PRESETS.filter(([k]) => k !== 'restock' || r.restock)
  const choose = (preset) => {
    if (preset === 'custom') r.set({ preset, from: r.from || today, to: r.to || today })
    else r.set({ preset })
  }
  const onDate = (k, v) => {
    const d = { ...draft, [k]: v && v > today ? today : v } // "To" in the future is capped to today
    setDraft(d)
    if (!rangeProblem(d.from, d.to, today)) r.set({ preset: 'custom', from: d.from, to: d.to })
  }
  const onN = (v) => {
    setNDraft(v)
    const k = Number(v)
    if (Number.isInteger(k) && k >= 1 && k <= MAX_DAYS) r.set({ preset: 'lastN', n: k })
  }
  const nBad = r.preset === 'lastN' && !(Number.isInteger(Number(nDraft)) && Number(nDraft) >= 1 && Number(nDraft) <= MAX_DAYS)
  return (
    <div className="flex flex-wrap items-center gap-2" data-range-control>
      <div className="flex rounded-full border bg-white p-0.5" role="group" aria-label="Quick ranges">
        {r.allowAll && <button type="button" className={pill(r.preset === 'all')} aria-pressed={r.preset === 'all'} onClick={() => choose('all')}>All time</button>}
        {quick.map((k) => {
          const p = PRESETS.find((x) => x[0] === k)
          return <button key={k} type="button" className={pill(r.preset === k)} aria-pressed={r.preset === k} onClick={() => choose(k)} title={p[1]}>{p[2] || p[1]}</button>
        })}
      </div>
      <label className="sr-only" htmlFor={`${id}-p`}>Date range</label>
      <select id={`${id}-p`} value={r.preset} onChange={(e) => choose(e.target.value)} className={`${field} pe-7`} data-range-preset>
        {r.allowAll && <option value="all">All time</option>}
        {options.map(([k, l]) => <option key={k} value={k}>{k === 'lastN' ? `Last ${r.n} days (choose N)` : k === 'restock' ? `Since last restock (${r.restock})` : l}</option>)}
      </select>
      {r.preset === 'lastN' && (
        <span className="flex items-center gap-1 text-sm text-gray-600">
          <label htmlFor={`${id}-n`}>Last</label>
          <input id={`${id}-n`} type="number" inputMode="numeric" min={1} max={MAX_DAYS} step={1} value={nDraft} onChange={(e) => onN(e.target.value)}
            aria-invalid={nBad} aria-describedby={nBad ? `${id}-err` : undefined} className={`${field} w-20`} data-range-n />
          <span>days</span>
        </span>
      )}
      {r.preset === 'custom' && (
        <span className="flex flex-wrap items-center gap-1 text-sm text-gray-600">
          <label htmlFor={`${id}-f`}>From</label>
          <input id={`${id}-f`} type="date" value={draft.from} max={today} onChange={(e) => onDate('from', e.target.value)}
            aria-invalid={!!problem} aria-describedby={problem ? `${id}-err` : undefined} className={field} data-range-from />
          <label htmlFor={`${id}-t`}>To</label>
          <input id={`${id}-t`} type="date" value={draft.to} min={draft.from || undefined} max={today} onChange={(e) => onDate('to', e.target.value)}
            aria-invalid={!!problem} aria-describedby={problem ? `${id}-err` : undefined} className={field} data-range-to />
        </span>
      )}
      {!compareOff && r.preset === 'all' && (
        // All time has no earlier period to compare with: the switch stays visible but off, with the reason
        <span className="flex min-h-9 cursor-not-allowed items-center gap-2 rounded-full px-1 text-sm font-medium text-gray-400" title="No earlier period" data-range-compare-off>
          <button type="button" role="switch" aria-checked="false" aria-disabled="true" disabled aria-describedby={`${id}-nc`}
            className="flex items-center gap-2 disabled:cursor-not-allowed">
            <span aria-hidden="true" className="relative h-5 w-9 shrink-0 rounded-full bg-gray-200">
              <span className="absolute start-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow" />
            </span>
            Compare
          </button>
          <span id={`${id}-nc`} className="sr-only">No earlier period</span>
        </span>
      )}
      {!compareOff && r.preset !== 'all' && (
        <span className="flex items-center gap-2">
          <button type="button" role="switch" aria-checked={r.compare !== 'none'} onClick={() => r.set({ compare: r.compare === 'none' ? 'previous' : 'none' })}
            className="flex min-h-9 items-center gap-2 rounded-full px-1 text-sm font-medium text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]" data-range-compare>
            <span aria-hidden="true" className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${r.compare !== 'none' ? 'bg-[#2563EB]' : 'bg-gray-300'}`}>
              <span className={`absolute start-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${r.compare !== 'none' ? 'translate-x-4 rtl:-translate-x-4' : ''}`} />
            </span>
            Compare
          </button>
          {r.compare !== 'none' && (
            <>
              <label className="sr-only" htmlFor={`${id}-c`}>Compare with</label>
              <select id={`${id}-c`} value={r.compare} onChange={(e) => r.set({ compare: e.target.value })} className={field} data-range-compare-mode>
                {COMPARES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </>
          )}
        </span>
      )}
      {(problem || nBad) && <p id={`${id}-err`} role="alert" className="basis-full text-xs font-medium text-red-700">{nBad ? `Enter a whole number of days from 1 to ${MAX_DAYS}.` : problem}</p>}
    </div>
  )
}

// the date label, directly under the page title and sticky on scroll, with (i): which date is used
export function RangeLabel({ r, basis, note }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="sticky top-[57px] z-20 -mx-[var(--nx-main-pad)] border-b border-[#E7EAF3] bg-white/95 px-[var(--nx-main-pad)] py-2 backdrop-blur lg:top-0" data-range-label>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <CalendarRange size={15} className="shrink-0 text-[#2563EB]" aria-hidden="true" />
        <span className="font-semibold text-ink" aria-live="polite" data-range-text>{rangeLabelText(r, basis)}</span>
        {r.preset === 'restock' && <span className="text-xs text-gray-500">(since the restock of {r.restock}{r.restockFrom === 'product' ? ', this product' : ', from Settings'})</span>}
        {note && (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id}
            className="grid h-7 w-7 place-items-center rounded-full text-gray-500 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]" aria-label="Which date is used">
            <Info size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {note && open && <p id={id} className="mt-1 max-w-3xl text-xs text-gray-600">{note} Qatar time: a day runs from 00:00:00 to 23:59:59, and the first and last days are both included.</p>}
      {r.note && <p className="mt-1 text-xs font-medium text-red-700" role="status">{r.note}</p>}
    </div>
  )
}

// title + control + sticky label, the same on every page
export function RangeHeader({ title, subtitle, r, basis, note, quick, children, compareOff }) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold">{title}</h1>
          {subtitle && <p className="text-sm text-gray-500">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {children}
          <DateRangeControl r={r} quick={quick} compareOff={compareOff} />
        </div>
      </div>
      <RangeLabel r={r} basis={basis} note={note} />
    </>
  )
}
