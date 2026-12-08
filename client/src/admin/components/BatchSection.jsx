import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import BatchInfo, { Signed } from './BatchInfo'

// BATCH PROFIT (ALL TIME) per product + totals (= the sum of the rows). Pending orders are information only.
// Same numbers as Products, the product cost panel, Reports and the Excel export (server/src/utils/batch.js).
// data: the batch numbers when the page already has them (Reports); otherwise they are loaded here
export default function BatchSection({ data = null }) {
  const [loaded, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (data) return undefined
    let off = false
    api('/analytics/batch').then((x) => { if (!off) setD(x) }).catch((e) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [data])
  const d = data || loaded
  if (err) return <div className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{err}</div>
  const rows = (d?.rows || []).filter((r) => r.unitsDelivered > 0 || r.fullCost > 0).sort((a, b) => b.revenue - a.revenue || a.fullProfit - b.fullProfit)
  const T = d?.totals
  const card = (label, node, hint) => (
    <div className="rounded-2xl border bg-white p-4 shadow-sm">
      <div className="text-xs font-medium text-gray-500">{label}</div>
      <div className="mt-1 text-xl font-extrabold">{node}</div>
      {hint && <div className="text-[11px] text-gray-500">{hint}</div>}
    </div>
  )
  return (
    <section className="space-y-3" data-batch-section aria-busy={!d}>
      <div>
        <h2 className="font-semibold">Batch profit (all time)</h2>
        <p className="text-xs text-gray-500">Per product: what the whole purchase cost and what delivered orders brought in.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {card('Revenue (delivered)', d ? money(T.revenue) : '…', d && `${T.unitsDelivered} units delivered`)}
        {card('Full cost', d ? money(T.fullCost) : '…', d && `${T.unitsPurchased} units purchased`)}
        {card('Full profit', d ? <Signed value={T.fullProfit} /> : '…', 'Revenue (delivered) − full cost')}
        {card('Pending orders value', d ? money(d.pending.value) : '…', d && `${d.pending.count} open orders · information only, not revenue`)}
      </div>
      <div className="overflow-x-auto rounded-2xl border bg-white shadow-sm">
        <table className="w-full min-w-[56rem] text-sm">
          <thead>
            <tr className="border-b text-xs text-gray-500">
              <th className="p-3 text-start">Product</th>
              <th className="whitespace-nowrap p-3 text-end">Purchased</th>
              <th className="whitespace-nowrap p-3 text-end">Delivered</th>
              <th className="whitespace-nowrap p-3 text-end">Revenue (delivered)</th>
              <th className="whitespace-nowrap p-3 text-end">Full cost</th>
              <th className="whitespace-nowrap p-3 text-end">Unit cost</th>
              <th className="whitespace-nowrap p-3 text-end">Unit profit</th>
              <th className="whitespace-nowrap p-3 text-end">Full profit</th>
              <th className="whitespace-nowrap p-3 text-end">In stock</th>
            </tr>
          </thead>
          <tbody className="nx-a-rows divide-y">
            {!d && [0, 1, 2].map((i) => <tr key={i}><td colSpan={9} className="p-3"><div className="h-6 animate-pulse rounded bg-gray-100" /></td></tr>)}
            {d && rows.length === 0 && <tr><td colSpan={9} className="p-6 text-center text-gray-500">No purchases or deliveries yet.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} data-batch-row={r.id}>
                <td className="p-3 font-medium"><Link to="/admin/products" className="hover:underline">{r.name}</Link>{r.estimated && <span className="ms-1 text-[11px] font-normal text-gray-500">≈ estimated</span>}</td>
                <td className="whitespace-nowrap p-3 text-end">{r.unitsPurchased}</td>
                <td className="whitespace-nowrap p-3 text-end">{r.unitsDelivered}</td>
                <td className="whitespace-nowrap p-3 text-end">{money(r.revenue)}</td>
                <td className="whitespace-nowrap p-3 text-end">{money(r.fullCost)}</td>
                <td className="whitespace-nowrap p-3 text-end">{money(r.unitCost)}</td>
                <td className="whitespace-nowrap p-3 text-end"><Signed value={r.unitProfit} /></td>
                <td className="whitespace-nowrap p-3 text-end font-semibold"><Signed value={r.fullProfit} /></td>
                <td className="whitespace-nowrap p-3 text-end">{r.stock}</td>
              </tr>
            ))}
          </tbody>
          {d && (
            <tfoot>
              <tr className="border-t font-semibold" data-batch-total>
                <td className="p-3">Total (all products)</td>
                <td className="whitespace-nowrap p-3 text-end">{T.unitsPurchased}</td>
                <td className="whitespace-nowrap p-3 text-end">{T.unitsDelivered}</td>
                <td className="whitespace-nowrap p-3 text-end">{money(T.revenue)}</td>
                <td className="whitespace-nowrap p-3 text-end">{money(T.fullCost)}</td>
                <td className="p-3" />
                <td className="p-3" />
                <td className="whitespace-nowrap p-3 text-end"><Signed value={T.fullProfit} /></td>
                <td className="whitespace-nowrap p-3 text-end">{T.stock}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {d?.orderLevel && (
        <p className="text-xs text-gray-500">
          Delivered orders also paid {money(d.orderLevel.deliveryFees)} in delivery fees{d.orderLevel.discounts > 0 ? ` and got ${money(d.orderLevel.discounts)} in discounts` : ''} (order level, not product revenue).
        </p>
      )}
      <BatchInfo />
    </section>
  )
}
