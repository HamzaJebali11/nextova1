import { useEffect, useRef, useState } from 'react'
import { MapPin } from 'lucide-react'
import { api } from '../../lib/api'

// SETTINGS › DELIVERY AREAS: the areas of the server list (config/areas.js), grouped by municipality. Per area:
// "Delivery available" (switched off = gone from the checkout list) and its fee (empty = the store's delivery fee, so
// nothing changes until you type one). "Set fee for the whole municipality" fills the fee of each of its areas.
// Saved on its own (not with "Save settings"); the free-delivery threshold applies to every area as before.
const FEE = /^(0|[1-9]\d{0,4})(\.\d{1,2})?$/
const feeProblem = (v) => (String(v).trim() === '' || (FEE.test(String(v).trim()) && Number(v) <= 10000) ? null : 'An amount from 0 to 10,000, at most 2 decimals')

export default function DeliveryAreasCard() {
  const [data, setData] = useState(null)
  const [rows, setRows] = useState({}) // key -> { enabled, fee (text) }
  const [bulk, setBulk] = useState({}) // municipality key -> fee text
  const [open, setOpen] = useState({})
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const fill = (d) => {
    setData(d)
    setRows(Object.fromEntries(d.municipalities.flatMap((m) => m.areas.map((a) => [a.key, { enabled: a.enabled !== false, fee: a.ownFee ? String(a.fee) : '' }]))))
  }
  useEffect(() => { api('/areas/admin').then(fill).catch((e) => setError(e.message || 'Could not load the areas')) }, [])

  const set = (key, patch) => { setMsg(''); setRows((r) => ({ ...r, [key]: { ...r[key], ...patch } })) }
  const invalid = Object.values(rows).some((r) => feeProblem(r.fee))
  async function save() {
    if (busyRef.current || invalid) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const areas = Object.entries(rows).map(([key, r]) => ({ key, enabled: r.enabled, fee: String(r.fee).trim() === '' ? null : Number(r.fee) }))
      fill(await api('/areas/admin', { method: 'PUT', body: { areas } }))
      setMsg('Delivery areas saved')
    } catch (e) {
      setError(e.status === 403 ? 'Only the owner account can change the delivery areas.' : e.message || 'Could not save')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <section className="rounded-2xl border bg-white p-5 shadow-sm" aria-labelledby="nx-areas-title" data-delivery-areas>
      <div className="mb-1 flex items-center gap-2">
        <MapPin size={18} aria-hidden="true" />
        <h2 id="nx-areas-title" className="font-semibold">Delivery areas</h2>
      </div>
      <p className="mb-3 text-xs text-gray-500">
        The areas customers choose in the checkout. Fee empty = the store delivery fee ({data ? `QAR ${data.deliveryFee}` : '…'}).
        Free delivery from the threshold still applies everywhere. Saved separately with the button below.
      </p>
      {error && <p className="mb-2 rounded-lg bg-red-50 p-2 text-sm text-red-700" role="alert">{error}</p>}
      {!data && !error && <div className="h-32 animate-pulse rounded-xl bg-gray-100" />}
      {data && (
        <div className="flex flex-col gap-2">
          {data.municipalities.map((m) => {
            const on = m.areas.filter((a) => rows[a.key]?.enabled).length
            const b = bulk[m.key] ?? ''
            return (
              <div key={m.key} className="rounded-xl border" data-areas-municipality={m.key}>
                <button type="button" onClick={() => setOpen((o) => ({ ...o, [m.key]: !o[m.key] }))} aria-expanded={!!open[m.key]}
                  className="flex min-h-11 w-full items-center justify-between gap-2 bg-[#F5F5F4] px-3 text-start text-sm font-semibold first:rounded-t-xl">
                  <span>{m.nameEn} <span className="text-xs font-normal text-gray-500" dir="rtl" lang="ar">{m.nameAr}</span></span>
                  <span className="text-xs font-normal text-gray-500">{on}/{m.areas.length} available</span>
                </button>
                {open[m.key] && (
                  <div className="p-3">
                    <div className="mb-3 flex flex-wrap items-end gap-2">
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium">Set fee for the whole municipality (QAR)</span>
                        <input inputMode="decimal" value={b} onChange={(e) => setBulk((x) => ({ ...x, [m.key]: e.target.value }))} placeholder="empty = store fee"
                          className="min-h-11 w-40 rounded-lg border px-3 text-sm outline-none focus:ring-2 focus:ring-gray-900" data-bulk-fee={m.key} />
                      </label>
                      <button type="button" disabled={!!feeProblem(b)} data-bulk-apply={m.key}
                        onClick={() => { setMsg(''); setRows((r) => ({ ...r, ...Object.fromEntries(m.areas.map((a) => [a.key, { ...r[a.key], fee: String(b).trim() }])) })) }}
                        className="min-h-11 rounded-lg border px-3 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50">Apply to {m.areas.length} areas</button>
                    </div>
                    <table className="w-full text-sm">
                      <thead className="text-xs text-gray-500"><tr><th className="py-1 text-start">Area</th><th className="py-1 text-start">Delivery available</th><th className="py-1 text-start">Fee (QAR)</th></tr></thead>
                      <tbody className="divide-y">
                        {m.areas.map((a) => {
                          const r = rows[a.key] || { enabled: true, fee: '' }
                          const bad = feeProblem(r.fee)
                          return (
                            <tr key={a.key} data-area-row={a.key}>
                              <td className="py-1.5 pe-2">{a.nameEn} <span className="text-xs text-gray-500" dir="rtl" lang="ar">{a.nameAr}</span></td>
                              <td className="py-1.5 pe-2">
                                <label className="inline-flex min-h-11 items-center gap-2">
                                  <input type="checkbox" checked={r.enabled} onChange={(e) => set(a.key, { enabled: e.target.checked })} data-area-enabled={a.key} />
                                  <span className="text-xs text-gray-600">{r.enabled ? 'Yes' : 'No'}</span>
                                </label>
                              </td>
                              <td className="py-1.5">
                                <input inputMode="decimal" value={r.fee} onChange={(e) => set(a.key, { fee: e.target.value })} placeholder={String(data.deliveryFee)}
                                  aria-label={`Fee of ${a.nameEn}`} aria-invalid={bad ? 'true' : undefined} data-area-fee={a.key}
                                  className={`min-h-11 w-28 rounded-lg border px-3 text-sm outline-none focus:ring-2 focus:ring-gray-900 ${bad ? 'border-red-600' : ''}`} />
                                {bad && <div className="text-[11px] text-red-600">{bad}</div>}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={save} disabled={busy || invalid} data-save-areas
              className="min-h-11 rounded-lg bg-[#2563EB] px-4 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50">{busy ? 'Saving…' : 'Save delivery areas'}</button>
            {msg && <span className="text-sm text-gray-700" role="status">{msg}</span>}
          </div>
        </div>
      )}
    </section>
  )
}
