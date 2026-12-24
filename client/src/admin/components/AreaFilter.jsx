import { useEffect, useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { searchAreas, loadAdminAreas, adminAreasNow } from '../../lib/areas'

// ORDERS › Area filter: several areas, grouped by municipality like the storefront list (a municipality heading picks
// all its areas), plus "Other (not in the list)" and "Not set" (older orders). Every area is listed, also the ones
// switched off (older orders may have them). value: array of keys; onChange(next array).
export default function AreaFilter({ value, onChange, autoFocus = true }) {
  const [data, setData] = useState(adminAreasNow)
  const [q, setQ] = useState('')
  useEffect(() => {
    let alive = true
    loadAdminAreas().then((d) => { if (alive) setData(d) }).catch(() => {})
    return () => { alive = false }
  }, [])
  const groups = useMemo(() => searchAreas(data?.municipalities || [], q), [data, q])
  const on = new Set(value)
  const toggle = (keys, add) => {
    const next = new Set(value)
    for (const k of keys) { if (add) next.add(k); else next.delete(k) }
    onChange([...next])
  }
  const row = (key, label, extra = '') => (
    <button key={key} type="button" onClick={() => toggle([key], !on.has(key))} aria-pressed={on.has(key)} data-area-filter={key}
      className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-sm transition hover:bg-gray-100 ${on.has(key) ? 'font-semibold' : ''} ${extra}`}>
      <Check size={15} aria-hidden="true" className={on.has(key) ? 'shrink-0 text-[#2563EB]' : 'shrink-0 opacity-0'} />
      <span className="flex-1 truncate">{label}</span>
    </button>
  )
  return (
    <div className="flex flex-col gap-1" data-area-filter-menu>
      <label className="relative mb-1 block">
        <Search size={14} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <input autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} placeholder='Search an area, e.g. "man"'
          aria-label="Search an area" className="w-full rounded-lg border px-3 py-2 ps-8 text-sm outline-none focus:ring-2 focus:ring-gray-900" />
      </label>
      <div className="max-h-72 overflow-y-auto">
        {!data && <p className="p-2 text-xs text-gray-500">Loading…</p>}
        {groups.map((g) => {
          const keys = g.areas.map((a) => a.key)
          const all = keys.every((k) => on.has(k))
          return (
            <div key={g.key} role="group" aria-label={g.nameEn}>
              <button type="button" onClick={() => toggle(keys, !all)} aria-pressed={all}
                className="flex w-full items-center justify-between rounded-md bg-[#F5F5F4] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-[#78716C] hover:text-[#111111]">
                <span>{g.nameEn}</span><span className="normal-case tracking-normal">{all ? 'Clear all' : 'Select all'}</span>
              </button>
              {g.areas.map((a) => row(a.key, `${a.nameEn}${a.enabled === false ? ' (off)' : ''}`))}
            </div>
          )
        })}
        <div className="mt-1 border-t pt-1">
          {row('other', 'Other (not in the list)')}
          {row('none', 'Not set (older orders)')}
        </div>
      </div>
    </div>
  )
}

