import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'

// REPORTS › Orders by area: orders placed in the chosen range, by delivery area or by municipality (switch).
// A horizontal bar chart (orders, one blue) and the table: orders, delivered rate (delivered / not cancelled),
// delivered revenue and the average time to deliver. Older orders without an area: "Not set" (last).
const hoursText = (h) => (h === null || h === undefined ? '–' : h < 48 ? `${Math.round(h)} h` : `${Math.round((h / 24) * 10) / 10} days`)

export default function AreaReport({ r }) {
  const [group, setGroup] = useState('area')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const key = `${r.query}|${group}`
  useEffect(() => {
    let cancelled = false
    const qs = new URLSearchParams(r.query)
    qs.delete('compare')
    qs.set('group', group)
    api(`/reports/by-area?${qs}`)
      .then((d) => { if (!cancelled) { setData({ ...d, _k: key }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message || 'Could not load the report') })
    return () => { cancelled = true }
  }, [r.query, group, key])

  const items = data?.items || []
  const max = Math.max(1, ...items.map((x) => x.orders))
  const top = items.slice(0, 12)
  const stale = data && data._k !== key
  return (
    <section className="rounded-2xl border bg-white p-4 shadow-sm" aria-labelledby="nx-area-report" data-area-report>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="nx-area-report" className="font-semibold">Orders by area</h2>
          <p className="text-xs text-gray-500">Orders placed in the range · revenue of the delivered ones · delivered rate = delivered ÷ not cancelled</p>
        </div>
        <div className="flex rounded-lg border p-0.5 text-sm" role="group" aria-label="Group by">
          {[['area', 'Area'], ['municipality', 'Municipality']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={group === k} onClick={() => setGroup(k)} data-area-group={k}
              className={`min-h-9 rounded-md px-3 font-semibold transition-colors duration-150 ${group === k ? 'bg-[#2563EB] text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {!data && !error && <div className="h-40 animate-pulse rounded-xl bg-gray-100" />}
      {data && items.length === 0 && <p className="text-sm text-gray-500">No orders in this range.</p>}
      {data && items.length > 0 && (
        <div className={`grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] ${stale ? 'opacity-60' : ''}`}>
          <figure aria-label={`Orders by ${group}, top ${top.length}`} data-area-chart>
            <ul className="flex flex-col gap-1.5" aria-hidden="true">
              {top.map((x) => (
                <li key={x.key} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] items-center gap-2 text-xs">
                  <span className="truncate text-gray-700" title={x.name.en}>{x.name.en}</span>
                  <span className="flex items-center gap-1.5">
                    <span className={`h-3 rounded-e ${x.key === 'none' ? 'bg-gray-300' : 'bg-[#2563EB]'}`} style={{ width: `${Math.max(2, (x.orders / max) * 100)}%` }} />
                    <span className="tabular-nums font-semibold text-gray-800">{x.orders}</span>
                  </span>
                </li>
              ))}
            </ul>
            {items.length > top.length && <figcaption className="mt-1 text-[11px] text-gray-500">Top {top.length} of {items.length}: every row is in the table.</figcaption>}
          </figure>
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-sm" data-area-table>
              <thead className="sticky top-0 bg-white text-xs text-gray-500">
                <tr>
                  <th className="p-2 text-start">{group === 'area' ? 'Area' : 'Municipality'}</th>
                  <th className="p-2 text-end">Orders</th>
                  <th className="p-2 text-end">Delivered rate</th>
                  <th className="p-2 text-end">Delivered revenue</th>
                  <th className="p-2 text-end">Avg. time to deliver</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((x) => (
                  <tr key={x.key} data-area-row={x.key}>
                    <td className="p-2">
                      <div className="font-medium">{x.name.en}</div>
                      {x.municipality && x.municipality.key !== 'none' && x.municipality.key !== 'other' && <div className="text-xs text-gray-500">{x.municipality.en}</div>}
                    </td>
                    <td className="p-2 text-end tabular-nums">{x.orders}</td>
                    <td className="p-2 text-end tabular-nums">{x.deliveredRate === null ? '–' : `${x.deliveredRate}%`}</td>
                    <td className="p-2 text-end tabular-nums">{money(x.revenue)}</td>
                    <td className="p-2 text-end tabular-nums">{hoursText(x.avgDeliveryHours)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
