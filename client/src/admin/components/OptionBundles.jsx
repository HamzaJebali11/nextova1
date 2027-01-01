import { useId } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { MAX_BUNDLE_DESC, MAX_OPTION_PACKS, bundlesProblem, optionPacksProblem, priceFor } from '../../lib/pricing'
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
export default function OptionBundles({ name, unit, cost, rows = [], onChange, others = [], bundleOnly = false, open = false, title }) {
  if (bundleOnly) return <BundleOnlyRows name={name} cost={cost} rows={rows} onChange={onChange} others={others} open={open} title={title} />
  return <PricedBundles name={name} unit={unit} cost={cost} rows={rows} onChange={onChange} others={others} />
}

// the bundles of a normal option with its own price (unchanged)
function PricedBundles({ name, unit, cost, rows = [], onChange, others = [] }) {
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
            <div key={r.k} className="rounded-md bg-a-card p-2 shadow-sm" data-bundle-row>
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
              <p className="mt-1 min-h-4 text-xs font-medium text-a-blue-strong" aria-live="polite" data-bundle-preview>{pv}</p>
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
            className="flex items-center gap-1 rounded-md border bg-a-card px-2 py-1 text-xs hover:bg-gray-100 disabled:opacity-40" data-bundle-add>
            <Plus size={14} /> Add a bundle
          </button>
          {withPacks.length > 0 && (
            <label className="flex items-center gap-1 text-xs" htmlFor={`${id}-copy`}>Copy bundles from
              <select id={`${id}-copy`} value="" onChange={(e) => copyFrom(e.target.value)} className="max-w-[12rem] rounded-md border bg-a-card px-1.5 py-1 text-xs" data-bundle-copy>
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

// "3 locks + 1 lock · QAR 80 · 4 pieces": how the bundle card looks on the product page (text only)
function bundleTitle(r) {
  return (r.descEn || '').trim() || (r.en || '').trim() || (String(r.qty).trim() ? `${r.qty}-bundle` : 'New bundle')
}

// SOLD IN BUNDLES ONLY: the bundles of the product (title "Product bundles") or of one option. Each bundle: pack size,
// price of the whole bundle, pieces included (what leaves the stock; empty = the pack size), label and description in
// English and Arabic. Shows the card as customers see it and the profit per bundle (price - pieces x cost).
function BundleOnlyRows({ name, cost, rows = [], onChange, others = [], open, title }) {
  const id = useId()
  const problem = bundlesProblem(title ? '' : name, packsPayload(rows, { bundleOnly: true }))
  const set = (k, patch) => onChange(rows.map((r) => (r.k === k ? { ...r, ...patch } : r)))
  const add = () => {
    const last = Math.max(0, ...rows.map((r) => Number(r.qty) || 0))
    onChange([...rows, packRow({ qty: Math.min(100, last + 1), price: '' })])
  }
  const copyFrom = (other) => {
    const src = others.find((o) => o.name === other)
    if (src) onChange(sortRows(src.rows.map((r) => packRow(r))))
  }
  const withPacks = others.filter((o) => o.rows.some((r) => String(r.qty).trim() !== ''))
  const c = Number(cost) || 0
  const summary = rows.filter((r) => String(r.qty).trim() !== '').map((r) => `${bundleTitle(r)} = ${r.price === '' ? '…' : qar(Number(r.price))}`).join(' · ')

  return (
    <details className="group rounded-md border border-dashed bg-gray-50/60 px-2 py-1" open={open || undefined} data-option-bundles={name} data-bundle-only>
      <summary className="cursor-pointer select-none py-0.5 text-xs text-gray-700">
        <span className="font-semibold">{title || 'Bundles'}</span>{' '}
        {rows.length ? <span className="break-words">({rows.length}): {summary}</span> : <span className="text-gray-500">{title ? 'none yet: add at least one' : 'none: the product bundles are used'}</span>}
        {problem && <span className="ms-1 font-semibold text-red-700">· needs a fix</span>}
      </summary>
      <div className="space-y-2 py-2">
        {rows.map((r) => {
          const q = Number(r.qty), p = Number(r.price)
          const pieces = String(r.pieces).trim() === '' ? q : Number(r.pieces)
          const valid = Number.isInteger(q) && q >= 1 && Number.isInteger(pieces) && pieces >= 1 && String(r.price).trim() !== '' && p > 0
          const fewer = Number.isInteger(q) && Number.isInteger(pieces) && pieces < q
          const profit = valid && c > 0 ? r2(p - pieces * c) : null
          return (
            <div key={r.k} className="rounded-md bg-a-card p-2 shadow-sm" data-bundle-row>
              <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[5rem_7rem_6rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Pack size</span>
                  <input type="number" inputMode="numeric" min="1" max="100" step="1" className={cell} value={r.qty} data-bundle-qty
                    aria-label={`${name}: pack size the customer sees`}
                    onChange={(e) => set(r.k, { qty: e.target.value })} onBlur={() => onChange(sortRows(rows))} /></label>
                <label className="block"><span className="mb-0.5 block truncate text-[11px] text-gray-500">Price, whole bundle (QAR)</span>
                  <input type="number" inputMode="decimal" min="0.01" step="0.01" className={cell} value={r.price} data-bundle-price
                    aria-label={`${name}: price of the whole bundle`} onChange={(e) => set(r.k, { price: e.target.value })} /></label>
                <label className="block"><span className="mb-0.5 block truncate text-[11px] text-gray-500">Pieces included</span>
                  <input type="number" inputMode="numeric" min="1" max="100" step="1" className={cell} value={r.pieces} data-bundle-pieces
                    placeholder={String(r.qty || '')} aria-label={`${name}: pieces included (empty = the pack size)`}
                    onChange={(e) => set(r.k, { pieces: e.target.value })} /></label>
                <label className="block"><span className="mb-0.5 block truncate text-[11px] text-gray-500">Label EN (optional)</span>
                  <input className={cell} maxLength={40} value={r.en} placeholder="e.g. Best value" onChange={(e) => set(r.k, { en: e.target.value })} /></label>
                <label className="block"><span className="mb-0.5 block truncate text-[11px] text-gray-500">Label AR (optional)</span>
                  <input dir="rtl" className={cell} maxLength={40} value={r.ar} onChange={(e) => set(r.k, { ar: e.target.value })} /></label>
                <button type="button" onClick={() => onChange(rows.filter((x) => x.k !== r.k))} aria-label={`Delete the bundle ${bundleTitle(r)}`}
                  className="self-end justify-self-end rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
                <label className="col-span-2 block sm:col-span-3"><span className="mb-0.5 block text-[11px] text-gray-500">Description EN (what the customer reads, e.g. "3 locks + 1 lock")</span>
                  <input className={cell} maxLength={MAX_BUNDLE_DESC} value={r.descEn} data-bundle-desc-en onChange={(e) => set(r.k, { descEn: e.target.value })} /></label>
                <label className="col-span-2 block sm:col-span-3"><span className="mb-0.5 block text-[11px] text-gray-500">Description AR</span>
                  <input dir="rtl" className={cell} maxLength={MAX_BUNDLE_DESC} value={r.descAr} data-bundle-desc-ar onChange={(e) => set(r.k, { descAr: e.target.value })} /></label>
              </div>
              {/* the card as the customer sees it, and the profit per bundle (one block, always the same height) */}
              <div className="mt-2 flex min-h-[3.25rem] flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-gray-50 px-2 py-1.5 text-xs" aria-live="polite" data-bundle-preview>
                {valid ? (
                  <>
                    <span className="rounded-lg border bg-a-card px-2.5 py-1.5" data-bundle-card-preview>
                      <span className="block text-sm font-bold text-ink [overflow-wrap:anywhere]">{bundleTitle(r)}</span>
                      <span className="text-gray-600">{qar(p)} · {pieces} piece{pieces === 1 ? '' : 's'}{pieces > 1 ? ` · ${qar(r2(p / pieces))} per piece` : ''}</span>
                    </span>
                    {profit !== null
                      ? <span className={profit >= 0 ? 'font-semibold text-emerald-800' : 'font-semibold text-red-700'} data-bundle-profit>Profit per bundle: {qar(p)} − {pieces} × {qar(c)} = {qar(profit)}</span>
                      : <span className="text-gray-500">Enter your cost per piece to see the profit per bundle.</span>}
                  </>
                ) : <span className="text-gray-500">Enter the pack size and the price to see the card.</span>}
                {fewer && <span className="basis-full font-medium text-amber-800" data-bundle-warning>Pieces included ({pieces}) is lower than the pack size ({q}): check it (only {pieces} leave the stock).</span>}
              </div>
            </div>
          )
        })}
        {problem && <p className="text-xs font-semibold text-red-700" role="alert" data-bundle-problem>{problem}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={add} disabled={rows.length >= MAX_OPTION_PACKS}
            className="flex items-center gap-1 rounded-md border bg-a-card px-2 py-1 text-xs hover:bg-gray-100 disabled:opacity-40" data-bundle-add>
            <Plus size={14} /> Add a bundle
          </button>
          {withPacks.length > 0 && (
            <label className="flex items-center gap-1 text-xs" htmlFor={`${id}-copy`}>Copy bundles from
              <select id={`${id}-copy`} value="" onChange={(e) => copyFrom(e.target.value)} className="max-w-[12rem] rounded-md border bg-a-card px-1.5 py-1 text-xs" data-bundle-copy>
                <option value="">another option…</option>
                {withPacks.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
              </select>
            </label>
          )}
        </div>
      </div>
    </details>
  )
}
