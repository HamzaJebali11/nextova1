import { useEffect, useMemo, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { api } from '../../lib/api'
import { downloadFile } from '../../lib/download'
import { money } from '../../lib/constants'
import { Delta } from './ChartKit'
import CountUp from './CountUp'

// PIECES SOLD BY VARIANT (Part 2): Insights "Stock and batches", Reports, the product view (product = its id, compact).
// One server aggregation (server/src/modules/insights/variants.js). Pieces are real pieces (a bundle "3 + 1" x 2 = 8).
// Delivered pieces by DELIVERY date, pending by ORDER date, returned / failed by FAILURE date; cancelled never counted.
const SHADES = ['bg-blue-800', 'bg-blue-600', 'bg-blue-400', 'bg-blue-300', 'bg-blue-200', 'bg-slate-300']
const SORTS = [['delivered', 'Delivered pieces'], ['pending', 'Pending pieces'], ['revenue', 'Delivered revenue'], ['name', 'Name']]
const n0 = (v) => Math.round(v).toLocaleString('en-US')
const days = (v) => (v === null || v === undefined ? '–' : v >= 999 ? '999+' : `${v}`)

export default function PiecesByVariant({ range, product = '', compact = false, title = 'Pieces sold by variant' }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [pick, setPick] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('delivered')
  const key = `${range.query}${product ? `&product=${product}` : ''}`
  useEffect(() => {
    let off = false
    api(`/insights/pieces-by-variant?${key}`).then((x) => { if (!off) { setD({ ...x, _key: key }); setErr('') } })
      .catch((e) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [key])
  const ready = d && d._key === key
  // opened from the link of the Delivery tab (#pieces-by-variant): bring the table into view once it is there
  useEffect(() => {
    if (ready && window.location.hash === '#pieces-by-variant') document.getElementById('pieces-by-variant')?.scrollIntoView({ block: 'start' })
  }, [ready])
  const cmp = !!range.prev

  const list = useMemo(() => {
    if (!d) return []
    const term = q.trim().toLowerCase()
    const by = (a, b) => (sort === 'name' ? String(a.name?.en || a.name).localeCompare(String(b.name?.en || b.name)) : (b[sort] || 0) - (a[sort] || 0))
    return d.products
      .filter((p) => !pick || p.id === pick)
      .map((p) => {
        const hit = !term || (p.name?.en || '').toLowerCase().includes(term) || (p.name?.ar || '').includes(q.trim())
        const variants = hit ? p.variants : p.variants.filter((v) => v.name.toLowerCase().includes(term))
        return { ...p, variants: [...variants].sort(by) }
      })
      .filter((p) => p.variants.length)
      .sort(by)
  }, [d, pick, q, sort])

  if (err) return <p className="nx-card text-sm text-red-600" role="alert">{err}</p>
  const file = `pieces-by-variant-${range.from}_to_${range.to}${range.prev ? `-vs-${range.prev.from}_to_${range.prev.to}` : ''}.xlsx`
  const T = d?.totals

  return (
    <section className={`nx-card p-3 md:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none ${d && !ready ? 'opacity-60' : ''}`}
      data-pieces-by-variant aria-busy={!ready}>
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold">{title}</h2>
          <p className="text-xs text-gray-500" data-pieces-basis>Delivered pieces by delivery date · pending by order date · returned / failed by failure date. Cancelled orders are not counted. Option = the name saved on the order.</p>
        </div>
        {!compact && (
          <button type="button" onClick={() => downloadFile(`/insights/pieces-by-variant.xlsx?${range.query}`, file).catch((e) => setErr(e.message))}
            className="flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-sm hover:bg-gray-50" title={`File: ${file}`} data-pieces-export>
            <Download size={15} aria-hidden="true" /> Excel
          </button>
        )}
      </div>

      {!ready && !d && <div className="nx-a-skel h-40 rounded-xl" aria-label="Loading" />}

      {d && (
        <>
          {!compact && (
            <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
              <label className="relative block">
                <span className="sr-only">Search a product or an option</span>
                <Search size={15} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a product or an option"
                  className="min-h-10 w-full rounded-lg border ps-8 pe-2 text-sm" data-pieces-search />
              </label>
              <label className="block"><span className="sr-only">Product</span>
                <select value={pick} onChange={(e) => setPick(e.target.value)} className="min-h-10 w-full rounded-lg border bg-a-card px-2 text-sm" data-pieces-product>
                  <option value="">All products</option>
                  {d.products.map((p) => <option key={p.id} value={p.id}>{p.name?.en}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-sm"><span className="whitespace-nowrap text-gray-600">Sort by</span>
                <select value={sort} onChange={(e) => setSort(e.target.value)} className="min-h-10 rounded-lg border bg-a-card px-2 text-sm" data-pieces-sort>
                  {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            </div>
          )}

          {T && (T.delivered || T.pending || T.returned) && !compact ? (
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" data-pieces-totals>
              <Tot label="Delivered pieces" value={<CountUp value={T.delivered} format={n0} />} strong cmp={cmp && <Delta now={T.delivered} before={T.prevPieces} format={n0} prevLabel="the compared period" />} />
              <Tot label="Pending pieces" value={<CountUp value={T.pending} format={n0} />} />
              <Tot label="Returned / failed" value={<CountUp value={T.returned} format={n0} />} />
              <Tot label="Delivered revenue" value={<CountUp value={T.revenue} format={money} />} cmp={cmp && <Delta now={T.revenue} before={T.prevRevenue} format={money} prevLabel="the compared period" />} />
            </div>
          ) : null}

          {list.length === 0 ? (
            <p className="rounded-xl bg-gray-50 p-6 text-center text-sm text-gray-500" data-no-data>{d.products.length ? 'Nothing matches this search.' : 'No data for this period.'}</p>
          ) : (
            <div className="space-y-3">
              {list.map((p) => <ProductGroup key={p.id} p={p} cmp={cmp} compact={compact} />)}
            </div>
          )}

          {!compact && d.extras.length > 0 && (
            <details className="mt-3 rounded-xl border px-3 py-2 text-sm" data-pieces-extras>
              <summary className="cursor-pointer select-none text-xs font-semibold text-gray-700">Add-ons and free gifts ({d.extras.length}): not in the pieces above</summary>
              <ul className="mt-2 divide-y">
                {d.extras.map((x, i) => (
                  <li key={`${x.kind}-${x.product}-${x.name}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5 text-xs">
                    <span className="min-w-0 [overflow-wrap:anywhere]"><b>{x.name}</b> <span className="text-gray-500">({x.kind === 'gift' ? 'free gift' : 'add-on'} of {x.productName?.en})</span></span>
                    <span className="tabular-nums"><b>{x.delivered}</b> delivered · <span className="text-gray-500">{x.pending} pending</span> · {x.returned} returned{x.revenue ? ` · ${money(x.revenue)}` : ''}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}

function Tot({ label, value, strong, cmp }) {
  return (
    <div className="rounded-xl bg-gray-50 p-2.5">
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className={strong ? 'text-lg font-extrabold' : 'font-bold'}>{value}</div>
      {cmp}
    </div>
  )
}

// one product: summary "3 Red, 8 Blue" + share bar, then its options (table from 768 px, cards below)
function ProductGroup({ p, cmp, compact }) {
  const total = p.variants.reduce((s, v) => s + v.delivered, 0)
  const summary = p.variants.filter((v) => v.delivered > 0).map((v) => `${v.delivered} ${v.name}`).join(', ')
  return (
    <div className="rounded-xl border" data-pieces-product={p.id}>
      <div className="border-b bg-gray-50/70 px-3 py-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          {!compact && <h3 className="min-w-0 font-semibold [overflow-wrap:anywhere]">{p.name?.en}</h3>}
          <span className="text-xs text-gray-600" data-pieces-summary>{summary || 'nothing delivered yet'}</span>
        </div>
        {total > 0 && (
          <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-gray-100" role="img" aria-label={`Share of delivered pieces: ${summary}`} data-pieces-bar>
            {p.variants.filter((v) => v.delivered > 0).map((v, i) => (
              <div key={v.name} className={`${SHADES[Math.min(i, SHADES.length - 1)]} h-2 border-e border-a-card last:border-e-0`} style={{ width: `${(v.delivered / total) * 100}%` }} title={`${v.name}: ${Math.round((v.delivered / total) * 100)}%`} />
            ))}
          </div>
        )}
      </div>

      {/* 768 px and up: a table */}
      <table className="hidden w-full text-sm md:table" data-pieces-table>
        <thead>
          <tr className="text-xs text-gray-500">
            <th className="px-3 py-1.5 text-start font-medium">Option</th>
            <th className="text-end font-medium">Delivered pieces</th>
            <th className="text-end font-medium">Pending</th>
            <th className="text-end font-medium">Returned / failed</th>
            <th className="text-end font-medium">Orders</th>
            <th className="text-end font-medium">Delivered revenue</th>
            <th className="text-end font-medium" title="Delivered revenue − unit cost × delivered pieces. A margin per piece, not the profit: the profit counts the whole batch when it is bought (Reports, Product costs).">Margin on pieces sold</th>
            <th className="px-3 text-end font-medium">Stock left</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {p.variants.map((v) => (
            <tr key={v.name} data-pieces-row={v.name}>
              <td className={`px-3 py-1.5 [overflow-wrap:anywhere] ${v.noOption ? 'italic text-gray-500' : 'font-medium'}`}>{v.name}</td>
              <td className="text-end">
                <b className="text-base tabular-nums">{v.delivered}</b>
                {cmp && <div className="flex justify-end"><Delta now={v.delivered} before={v.prevPieces} prevLabel="" /></div>}
              </td>
              <td className="text-end tabular-nums text-gray-500">{v.pending}</td>
              <td className="text-end tabular-nums">{v.returned}</td>
              <td className="text-end tabular-nums">{v.orders}</td>
              <td className="text-end tabular-nums">{money(v.revenue)}</td>
              <td className={`text-end tabular-nums ${v.profit < 0 ? 'text-red-700' : ''}`}>{money(v.profit)}</td>
              <td className="px-3 text-end tabular-nums">{v.stock ?? '–'}{v.stock !== null && <span className="block text-[11px] text-gray-500">{days(v.daysLeft)} days</span>}</td>
            </tr>
          ))}
        </tbody>
        {p.variants.length > 1 && (
          <tfoot>
            <tr className="border-t bg-gray-50/60 text-xs font-semibold">
              <td className="px-3 py-1.5">Total</td>
              <td className="text-end tabular-nums text-sm">{p.delivered}</td>
              <td className="text-end tabular-nums text-gray-500">{p.pending}</td>
              <td className="text-end tabular-nums">{p.returned}</td>
              <td className="text-end tabular-nums">{p.orders}</td>
              <td className="text-end tabular-nums">{money(p.revenue)}</td>
              <td className="text-end tabular-nums">{money(p.profit)}</td>
              <td className="px-3 text-end tabular-nums">{p.stock ?? '–'}</td>
            </tr>
          </tfoot>
        )}
      </table>

      {/* phones: one card per option (no sideways scrolling) */}
      <ul className="divide-y md:hidden" data-pieces-cards>
        {p.variants.map((v) => (
          <li key={v.name} className="px-3 py-2" data-pieces-card={v.name}>
            <div className="flex items-baseline justify-between gap-3">
              <span className={`min-w-0 [overflow-wrap:anywhere] ${v.noOption ? 'italic text-gray-500' : 'font-semibold'}`}>{v.name}</span>
              <span className="shrink-0 text-end"><b className="text-lg tabular-nums">{v.delivered}</b> <span className="text-xs text-gray-500">delivered</span></span>
            </div>
            {cmp && <div className="flex justify-end"><Delta now={v.delivered} before={v.prevPieces} prevLabel="" /></div>}
            <dl className="mt-1 grid grid-cols-3 gap-x-2 gap-y-1 text-xs">
              <div><dt className="text-gray-500">Pending</dt><dd className="tabular-nums text-gray-500">{v.pending}</dd></div>
              <div><dt className="text-gray-500">Returned</dt><dd className="tabular-nums">{v.returned}</dd></div>
              <div><dt className="text-gray-500">Orders</dt><dd className="tabular-nums">{v.orders}</dd></div>
              <div><dt className="text-gray-500">Revenue</dt><dd className="tabular-nums">{money(v.revenue)}</dd></div>
              <div><dt className="text-gray-500">Margin on pieces sold</dt><dd className={`tabular-nums ${v.profit < 0 ? 'text-red-700' : ''}`}>{money(v.profit)}</dd></div>
              <div><dt className="text-gray-500">Stock left</dt><dd className="tabular-nums">{v.stock ?? '–'}{v.stock !== null ? ` · ${days(v.daysLeft)} d` : ''}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  )
}
