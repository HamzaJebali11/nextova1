import { useId } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { MAX_OPTION_PACKS, optionPacksProblem, priceFor } from '../../lib/pricing'
import { packRow, packsPayload } from './optionsForm'

const cell = 'w-full rounded-md border px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-gray-900'
const r2 = (n) => Math.round(n * 100) / 100
const qar = (n) => `QAR ${Number.isInteger(n) ? n : r2(n).toFixed(2)}`
const sortRows = (rows) => [...rows].sort((a, b) => (Number(a.qty) || 1e9) - (Number(b.qty) || 1e9))

// "3 pieces = QAR 80 (QAR 26.67 each, saves QAR 10)" for one bundle row, with the cost of the pieces when known
function preview(row, unit, cost) {
  const q = Number(row.qty), p = Number(row.price)
  if (!(Number.isInteger(q) && q >= 2) || String(row.price).trim() === '' || !Number.isFinite(p)) return ''
  const save = r2(q * unit - p)
  const costText = cost > 0 ? ` · cost ${qar(r2(q * cost))}` : ''
  return `${q} pieces = ${qar(p)} (${qar(p / q)} each${save > 0 ? `, saves ${qar(save)}` : ''})${costText}`
}

// The BUNDLES of one option (or combination): its own pack prices, only for an option with its own price.
// rows = form rows (optionsForm.js packRow); onChange(rows). Nothing is saved until "Save product".
// others = [{ name, rows }] of the other options (for "Copy bundles from another option").
export default function OptionBundles({ name, unit, cost, rows = [], onChange, others = [] }) {
  const id = useId()
  const own = Number(unit) > 0
  const problem = own ? optionPacksProblem(name, Number(unit), packsPayload(rows)) : ''
  const set = (k, patch) => onChange(rows.map((r) => (r.k === k ? { ...r, ...patch } : r)))
  const add = () => {
    const last = Math.max(1, ...rows.map((r) => Number(r.qty) || 0))
    onChange([...rows, packRow({ qty: Math.min(100, last + 1), price: '' })])
  }
  const copyFrom = (other) => {
    const src = others.find((o) => o.name === other)
    if (src) onChange(sortRows(src.rows.map((r) => packRow(r))))
  }
  const withPacks = others.filter((o) => o.rows.some((r) => String(r.qty).trim() !== ''))
  const summary = rows.filter((r) => String(r.qty).trim() !== '').map((r) => `${r.qty} = ${r.price === '' ? '…' : qar(Number(r.price))}`).join(' · ')

  if (!own) {
    return rows.length > 0
      ? <p className="text-xs font-medium text-red-700" role="alert">This option has bundles but no own price: give it its own price, or delete its bundles.
        <button type="button" onClick={() => onChange([])} className="ms-2 underline">Delete its bundles</button></p>
      : <p className="text-[11px] text-gray-500">Bundles: give this option its own price to give it its own bundles (empty price = the product price and the product packs).</p>
  }

  return (
    <details className="group rounded-md border border-dashed bg-gray-50/60 px-2 py-1" data-option-bundles={name}>
      <summary className="cursor-pointer select-none py-0.5 text-xs text-gray-700">
        <span className="font-semibold">Bundles</span>{' '}
        {rows.length ? <span>({rows.length}): {summary}</span> : <span className="text-gray-500">none: {qar(Number(unit))} × quantity</span>}
        {problem && <span className="ms-1 font-semibold text-red-700">· needs a fix</span>}
      </summary>
      <div className="space-y-2 py-2">
        {rows.map((r) => {
          const above = Number(r.price) > r2(Number(r.qty) * Number(unit)) && Number(r.qty) >= 2
          const pv = preview(r, Number(unit), Number(cost) || 0)
          return (
            <div key={r.k} className="rounded-md bg-white p-2 shadow-sm" data-bundle-row>
              <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[4.5rem_7rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Pieces</span>
                  <input type="number" inputMode="numeric" min="2" max="100" step="1" className={cell} value={r.qty} data-bundle-qty
                    aria-label={`${name}: pieces in this bundle`}
                    onChange={(e) => set(r.k, { qty: e.target.value })} onBlur={() => onChange(sortRows(rows))} /></label>
                <label className="block"><span className="mb-0.5 block truncate text-[11px] text-gray-500">Total price (QAR)</span>
                  <input type="number" inputMode="decimal" min="0" step="0.01" className={cell} value={r.price} data-bundle-price
                    aria-label={`${name}: total price of ${r.qty || 'this'} pieces`}
                    onChange={(e) => set(r.k, { price: e.target.value })} /></label>
                <label className="col-span-2 block sm:col-span-1"><span className="mb-0.5 block truncate text-[11px] text-gray-500">Label EN (optional)</span>
                  <input className={cell} maxLength={40} value={r.en} placeholder="e.g. Best value" onChange={(e) => set(r.k, { en: e.target.value })} /></label>
                <label className="col-span-2 block sm:col-span-1"><span className="mb-0.5 block truncate text-[11px] text-gray-500">Label AR (optional)</span>
                  <input dir="rtl" className={cell} maxLength={40} value={r.ar} onChange={(e) => set(r.k, { ar: e.target.value })} /></label>
                <button type="button" onClick={() => onChange(rows.filter((x) => x.k !== r.k))} aria-label={`Delete the bundle of ${r.qty || 'this many'} pieces`}
                  className="self-end rounded-lg p-2 text-red-600 hover:bg-red-50 max-sm:col-start-3 max-sm:row-start-1"><Trash2 size={16} /></button>
              </div>
              {/* one line high always: no jump while typing */}
              <p className="mt-1 min-h-4 text-xs font-medium text-[#1D4ED8]" aria-live="polite" data-bundle-preview>{pv}</p>
              {above && (
                <label className="mt-1 flex items-center gap-2 text-xs text-amber-800">
                  <input type="checkbox" checked={r.allowHigher} onChange={(e) => set(r.k, { allowHigher: e.target.checked })} data-bundle-allow />
                  Allow a higher price ({r.qty} × {qar(Number(unit))} = {qar(r2(Number(r.qty) * Number(unit)))})
                </label>
              )}
            </div>
          )
        })}
        {problem && <p className="text-xs font-semibold text-red-700" role="alert" data-bundle-problem>{problem}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={add} disabled={rows.length >= MAX_OPTION_PACKS}
            className="flex items-center gap-1 rounded-md border bg-white px-2 py-1 text-xs hover:bg-gray-100 disabled:opacity-40" data-bundle-add>
            <Plus size={14} /> Add a bundle
          </button>
          {withPacks.length > 0 && (
            <label className="flex items-center gap-1 text-xs" htmlFor={`${id}-copy`}>Copy bundles from
              <select id={`${id}-copy`} value="" onChange={(e) => copyFrom(e.target.value)} className="max-w-[12rem] rounded-md border bg-white px-1.5 py-1 text-xs" data-bundle-copy>
                <option value="">another option…</option>
                {withPacks.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
              </select>
            </label>
          )}
          {rows.length > 0 && !problem && (
            <span className="text-[11px] text-gray-500">e.g. {rows.length ? `${Math.max(...rows.map((r) => Number(r.qty) || 0)) + 1} pieces = ${qar(priceFor(Math.max(...rows.map((r) => Number(r.qty) || 0)) + 1, Number(unit), packsPayload(rows)))}` : ''} (cheapest mix)</span>
          )}
        </div>
      </div>
    </details>
  )
}
