import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, Pencil, Trash2, X } from 'lucide-react'
import { api } from '../../lib/api'
import { toast } from '../lib/toast'
import { money } from '../../lib/constants'
import { RangeHeader } from '../components/DateRange'
import { useDateRange } from '../useDateRange'
import { useBatchTrackers, sortByTracker } from '../lib/useBatch'
import { PerPieceCell, RecoveredCell, SortTh } from '../components/BatchCells'
import { CountsSwitch, TestTag } from '../components/CountsSwitch'
import { AnimatePresence } from 'framer-motion'
import { Sheet, ErrorBox, HistoryButton } from '../components/CostForms'
import { useSubmit, toWestern, errText } from '../lib/costForm'

const inputCls =
  'w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900'

// Get date in Qatar timezone (UTC+3)
const qDate = (d = Date.now()) => {
  const date = new Date(d)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const get = (type) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

// Add days without timezone conversion problems
const addDays = (key, n) => {
  if (!key || !Number.isFinite(Number(n))) return ''
  const [year, month, day] = key.split('-').map(Number)
  if (!year || !month || !day) return ''
  const date = new Date(Date.UTC(year, month - 1, day + Number(n)))
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-')
}

const dash = (v) => (v === null || v === undefined ? '–' : money(v))
const emptyForm = () => ({ startDate: qDate(), days: 7, amount: '', platform: 'Facebook', note: '', product: '', counts: true })

export default function AdSpend() {
  const [list, setList] = useState([])
  const trackers = useBatchTrackers() // Round 16: Recovered % and Profit per piece purchased (the batch tracker)
  const [sort, setSort] = useState(null)
  const navigate = useNavigate()
  const [products, setProducts] = useState([])
  // Part 1: the shared date range (the old 7 / 30 / 90 days buttons are presets of it)
  const r = useDateRange('ads', { defaultPreset: 'last30', since: ['ads', 'orders', 'purchases'] })
  const [report, setReport] = useState(null)
  // "Enter per day instead" (Dashboard › Weekly routine › Ad spend): ?week=YYYY-MM-DD&product=<id> opens the form on
  // the first day of that week, 1 day, that product
  const [params] = useSearchParams()
  const [f, setF] = useState(() => {
    const week = params.get('week') || ''
    const product = params.get('product') || ''
    return /^\d{4}-\d{2}-\d{2}$/.test(week)
      ? { ...emptyForm(), startDate: week, days: 1, product: /^[a-f0-9]{24}$/i.test(product) ? product : '' }
      : emptyForm()
  })
  const [editing, setEditing] = useState(null) // id of the entry being edited
  const [version, setVersion] = useState('') // Round 21: the saved version of the entry being edited (two tabs)
  const [confirm, setConfirm] = useState(null) // Round 21: the entry to delete (confirmation dialog)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const load = useCallback(() => api('/adspend').then(setList).catch((err) => console.error('Failed to load ad costs:', err)), [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    let cancelled = false
    api('/products/admin/all?limit=100')
      .then((data) => { if (!cancelled) setProducts(data.items || []) })
      .catch((err) => console.error('Failed to load products:', err))
    return () => { cancelled = true }
  }, [])

  // the report reloads whenever the list changes, so the real cost follows every add / edit / delete
  useEffect(() => {
    let cancelled = false
    api(`/adspend/by-product?${r.query}`)
      .then((data) => { if (!cancelled) setReport({ ...data, forQuery: r.query }) })
      .catch((err) => { if (!cancelled) console.error('Failed to load ad spend report:', err) })
    return () => { cancelled = true }
  }, [r.query, list])

  // orders and revenue per ad (from the ad data saved on each website order)
  const [byAd, setByAd] = useState(null)
  useEffect(() => {
    let cancelled = false
    api(`/orders/by-ad?${r.query}`)
      .then((d) => { if (!cancelled) setByAd({ ...d, forQuery: r.query }) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [r.query])

  // orders and revenue per ad angle page (?angle=slug)
  const [byAngle, setByAngle] = useState(null)
  useEffect(() => {
    let cancelled = false
    api(`/orders/by-angle?${r.query}`)
      .then((d) => { if (!cancelled) setByAngle({ ...d, forQuery: r.query }) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [r.query])

  function startEdit(a) {
    setEditing(a._id)
    setVersion(a.updatedAt ? new Date(a.updatedAt).toISOString() : '')
    setError('')
    setSaved('')
    setF({
      startDate: qDate(a.startDate),
      days: a.days,
      amount: a.amount,
      platform: a.platform || '',
      note: a.note || '',
      product: a.product?._id || a.product || '',
      counts: a.countsInCost !== false, // Round 19: no field = real
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function cancelEdit() {
    setEditing(null)
    setF(emptyForm())
  }

  async function submit(e) {
    e.preventDefault()
    setError('')
    setSaved('')
    const { counts, ...rest } = f
    const amt = toWestern(f.amount)
    if (!/^\d+(\.\d{1,2})?$/.test(amt)) { setError('Amount: a number, 0 or more, with at most 2 decimals'); return }
    const body = { ...rest, days: Number(f.days), amount: Number(amt), product: f.product || '', countsInCost: counts !== false }
    try {
      if (editing) {
        await api(`/adspend/${editing}`, { method: 'PUT', body: { ...body, ...(version ? { version } : {}) } })
        setSaved('Entry updated ✓ Real cost per unit recalculated.')
        toast('Ad spend saved')
        setEditing(null)
        setF(emptyForm())
      } else {
        await api('/adspend', { method: 'POST', body: { ...body, product: f.product || undefined } })
        setSaved('Ad cost added ✓ Real cost per unit recalculated.')
        toast('Ad spend saved')
        setF((prev) => ({ ...prev, amount: '', note: '' }))
      }
      await load()
    } catch (err) {
      setError(errText(err))
      if (err?.data?.code === 'conflict') await load()
    }
  }

  // Round 21: delete = a confirmation (the entry and its effect), then Undo for 10 s (a soft delete, restorable once)
  async function remove(id) {
    await api(`/adspend/${id}`, { method: 'DELETE' })
    if (editing === id) cancelEdit()
    setConfirm(null)
    await load()
    toast('Ad spend entry deleted', { stay: 10000, action: { label: 'Undo', onClick: () => api(`/adspend/${id}/restore`, { method: 'POST' }).then(() => { toast('Entry restored'); return load() }).catch((e) => toast(errText(e))) } })
  }

  // spending this month
  const month = qDate().slice(0, 7)
  const thisMonth = list.reduce((sum, a) => {
    const start = qDate(a.startDate)
    if (!start || !a.days || !Number.isFinite(Number(a.amount)) || a.countsInCost === false) return sum // Round 19: test only: not spent
    let total = 0
    for (let i = 0; i < Number(a.days); i++) {
      if (addDays(start, i).startsWith(month)) total += Number(a.amount) / Number(a.days)
    }
    return sum + total
  }, 0)

  const ready = report && report.forQuery === r.query
  const prevOf = new Map((ready && report.previous ? report.previous.rows : []).map((x) => [x.id, x]))
  const cmp = ready && !!report.previous

  return (
    <div>
      <div className="mb-5 space-y-2">
        <RangeHeader title="Ads & costs" r={r} quick={['last7', 'last30', 'month']}
          basis="ad spend by entry date, orders by order date"
          note="Ad spend counts on the days each entry covers (spread evenly). Units, orders and revenue: orders PLACED in the range that were delivered. The entries list below is not filtered by the range." />
      </div>
      <p className="mb-5 text-sm text-gray-500">
        Enter what you spent on ads. Choose 7 days to enter a weekly total, or 1 day for a daily amount. It is spread
        evenly across those days. Pick a <b>product</b> when the ad promotes one product: its spend is then added to that
        product&apos;s <b>real cost per unit</b>.
      </p>

      {/* Add / edit ad cost */}
      <form onSubmit={submit} className={`nx-card mb-6 ${editing ? 'ring-2 ring-ink' : ''}`}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-semibold">{editing ? 'Edit ad cost' : 'Add ad cost'}</h2>
          {editing && (
            <button type="button" onClick={cancelEdit} className="flex items-center gap-1 text-sm text-gray-600 hover:underline">
              <X size={14} /> Cancel editing
            </button>
          )}
        </div>
        {error && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}
        {saved && <div className="mb-3 rounded-lg bg-gray-100 p-3 text-sm text-ink">{saved}</div>}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Start date</span>
            <input type="date" required className={inputCls} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Covers (days)</span>
            <input type="number" min="1" max="366" required className={inputCls} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Total amount (QAR)</span>
            <input inputMode="decimal" autoComplete="off" required className={inputCls} value={f.amount} onChange={(e) => setF({ ...f, amount: toWestern(e.target.value) })} data-amount />
          </label>
          <label className="block lg:col-span-2">
            <span className="mb-1 block text-xs font-medium">Product (optional)</span>
            <select className={inputCls} value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })}>
              <option value="">Not for one product (general)</option>
              {products.map((p) => (
                <option key={p._id} value={p._id}>{p.name?.en || 'Unnamed product'}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Platform</span>
            <input className={inputCls} value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} />
          </label>
          <label className="block lg:col-span-6">
            <span className="mb-1 block text-xs font-medium">Note (optional)</span>
            <input className={inputCls} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </label>
          <div className="lg:col-span-6">
            <CountsSwitch kind="ads" name="adsCounts" value={f.counts !== false} onChange={(v) => setF({ ...f, counts: v })} />
          </div>
        </div>

        <button type="submit" className="mt-4 rounded-lg px-5 py-2 bg-accent font-bold text-white hover:bg-accent-hover">
          {editing ? 'Save changes' : 'Add ad cost'}
        </button>
      </form>

      {/* Real cost and profit per product */}
      <section className="nx-card mb-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Real cost and profit per product</h2>
        </div>

        {!ready && <p className="text-sm text-gray-500">Loading…</p>}
        {ready && report.rows.length === 0 && (
          <p className="text-sm text-gray-500">No data for this period: no ad costs assigned to a product and no sales in these dates.</p>
        )}

        {ready && report.rows.length > 0 && (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[72rem] text-sm">
              <thead>
                <tr className="border-b text-xs text-gray-500">
                  <th className="py-2 text-start">Product</th>
                  <th className="text-end">Base cost</th>
                  <th className="text-end" title="All ad spend linked to the product ÷ units purchased">Ads / unit</th>
                  <th className="text-end">Real cost / unit</th>
                  <th className="text-end">Units purchased</th>
                  <th className="text-end">Ad spend (range)</th>
                  <th className="text-end">Units delivered</th>
                  <th className="text-end">Delivered orders</th>
                  <th className="text-end">Revenue (delivered)</th>
                  <th className="text-end">Profit</th>
                  <th className="text-end">Profit / unit</th>
                  {cmp && <th className="text-end">Profit, vs compared</th>}
                  <SortTh k="recovered" sort={sort} setSort={setSort} />
                  <SortTh k="perPiece" sort={sort} setSort={setSort} />
                  <th className="w-10"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {sortByTracker(report.rows, sort, trackers).map((row) => (
                  // the whole row opens the product's costs page (the chevron is the keyboard / screen reader link)
                  <tr key={row.id} onClick={(e) => { if (trackers?.has(row.id) && !e.target.closest('a,button')) navigate(`/admin/ads-costs/${row.id}`) }}
                    className={`border-b last:border-0 ${trackers?.has(row.id) ? 'cursor-pointer hover:bg-[#F1F4FA]' : ''}`} data-cost-row={row.id}>
                    <td className="py-2 font-medium">
                      {row.name}
                      {row.needsUnits && <div className="text-xs font-semibold text-red-600">Enter units purchased</div>}
                    </td>
                    <td className="text-end">{dash(row.baseCost)}</td>
                    <td className="text-end">
                      {dash(row.adPerUnit)}
                      {row.adSpendTotal > 0 && <div className="text-[11px] text-gray-500">{money(row.adSpendTotal)} total</div>}
                    </td>
                    <td className="text-end font-semibold">{dash(row.realCost)}</td>
                    <td className="text-end">
                      {row.unitsPurchased ?? '–'}
                      {row.unitsPurchasedIsDefault && <div className="text-[11px] text-gray-500">stock + sold</div>}
                    </td>
                    <td className="text-end">{money(row.spend)}</td>
                    <td className="text-end">{row.units}</td>
                    <td className="text-end">{row.orders}</td>
                    <td className="text-end">{money(row.revenue)}</td>
                    <td className={`text-end font-semibold ${row.profit >= 0 ? 'text-ink' : 'text-red-600'}`}>{money(row.profit)}</td>
                    <td className="text-end">{dash(row.profitPerUnit)}</td>
                    {cmp && <td className="text-end text-xs text-gray-600">{prevOf.has(row.id) ? money(prevOf.get(row.id).profit) : 'n/a'}</td>}
                    <RecoveredCell tr={trackers ? trackers.get(row.id) || { status: 'no-purchase' } : null} />
                    <PerPieceCell tr={trackers ? trackers.get(row.id) || { status: 'no-purchase' } : null} />
                    <td className="text-end">
                      {trackers?.has(row.id) && (
                        <Link to={`/admin/ads-costs/${row.id}`} aria-label={`Product costs: ${row.name}`}
                          className="inline-grid h-11 w-11 place-items-center rounded-lg text-gray-500 hover:bg-white hover:text-[#2563EB] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]">
                          <ChevronRight size={18} className="rtl:rotate-180" aria-hidden="true" />
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {ready && (
          <p className="mt-3 text-xs text-gray-500">
            Real cost / unit = base cost + (all ad spend linked to the product ÷ units purchased). Profit = revenue − units
            sold × real cost / unit, before delivery costs and general ads (ads are already inside the real cost, so they
            are not taken off a second time). Units and revenue count paid items in orders placed in the period that were not
            cancelled or returned.
            {report.unassigned > 0 && ` General ad spend (not linked to a product) in this period: ${money(report.unassigned)}.`}
          </p>
        )}
      </section>

      {/* Which ads sell */}
      <section className="nx-card mb-8">
        <h2 className="font-semibold">Orders and revenue per ad (the range)</h2>
        <p className="mb-3 text-xs text-gray-500">
          Website orders grouped by the ad that first brought the customer (first visit in the 30 days before the order).
          Names come from the ad&apos;s URL parameters: campaign = utm_campaign, ad set = utm_term, ad = utm_content.
        </p>
        {!byAd || byAd.forQuery !== r.query ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : byAd.rows.length === 0 ? (
          <p className="text-sm text-gray-500">No website orders in this period.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm">
              <thead>
                <tr className="border-b text-xs text-gray-500">
                  <th className="py-2 text-start">Campaign</th>
                  <th className="text-start">Ad set</th>
                  <th className="text-start">Ad</th>
                  <th className="text-end">Orders</th>
                  <th className="text-end">Delivered</th>
                  <th className="text-end">Cancelled / returned</th>
                  <th className="text-end">Revenue (delivered)</th>
                  <th className="text-end" title="Orders not delivered yet: information only, never revenue">Pending</th>
                </tr>
              </thead>
              <tbody>
                {byAd.rows.map((r, i) => {
                  const cell = (name, id) => (
                    <>
                      <div className="font-medium">{name || (id ? '–' : '')}</div>
                      {id && <div className="font-mono text-[11px] text-gray-500">#{id}</div>}
                    </>
                  )
                  return (
                    <tr key={i} className="border-b align-top last:border-0">
                      {r.noAd ? (
                        <td colSpan={3} className="py-2 text-gray-500">
                          {r.source ? `${r.source} (no campaign / ad data)` : 'No ad (direct visit or before tracking)'}
                        </td>
                      ) : (
                        <>
                          <td className="py-2 pe-3">{cell(r.campaign, r.campaignId)}</td>
                          <td className="py-2 pe-3">{cell(r.adset, r.adsetId)}</td>
                          <td className="py-2 pe-3">{cell(r.ad, r.adId)}</td>
                        </>
                      )}
                      <td className="py-2 text-end">{r.orders}</td>
                      <td className="py-2 text-end">{r.delivered}</td>
                      <td className="py-2 text-end">{r.cancelled}</td>
                      <td className="py-2 text-end font-semibold">{money(r.revenue)}</td>
                      <td className="py-2 text-end text-gray-600">{money(r.pending || 0)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-gray-500">Revenue leaves out cancelled and returned orders. Filter the Orders page by campaign or ad to see the orders themselves.</p>
      </section>

      <section className="nx-card mb-8">
        <h2 className="font-semibold">Orders and revenue per angle (the range)</h2>
        <p className="mb-3 text-xs text-gray-500">Website orders grouped by the ad angle page (?angle=slug) the customer saw. Set angles in each product.</p>
        {!byAngle || byAngle.forQuery !== r.query ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : byAngle.rows.length === 0 ? (
          <p className="text-sm text-gray-500">No website orders in this period.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b text-xs text-gray-500">
                  <th className="py-2 text-start">Angle</th>
                  <th className="text-start">Product</th>
                  <th className="text-end">Orders</th>
                  <th className="text-end">Delivered</th>
                  <th className="text-end">Cancelled / returned</th>
                  <th className="text-end">Revenue (delivered)</th>
                </tr>
              </thead>
              <tbody>
                {byAngle.rows.map((r, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-2 font-mono font-semibold">{r.slug || <span className="font-sans font-normal text-gray-500">No angle (normal page)</span>}</td>
                    <td className="py-2">{r.product || '–'}</td>
                    <td className="text-end">{r.orders}</td>
                    <td className="text-end">{r.delivered}</td>
                    <td className="text-end">{r.cancelled}</td>
                    <td className="text-end font-semibold">{money(r.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="mb-3 text-sm text-gray-600">
        Spent this month: <b>{money(Math.round(thisMonth * 100) / 100)}</b>
      </div>

      {/* Ad cost history */}
      <div className="nx-card p-0 overflow-hidden">
        {list.length === 0 && <div className="p-6 text-gray-500">No ad costs yet.</div>}
        <ul className="divide-y">
          {list.map((a) => {
            const start = qDate(a.startDate)
            return (
              <li key={a._id} className={`flex items-center justify-between gap-3 p-4 ${editing === a._id ? 'bg-gray-100' : a.countsInCost === false ? 'bg-[#F6F7F9] text-gray-500' : ''}`} data-counts={a.countsInCost === false ? 'test' : 'real'}>
                <div>
                  <div className="font-semibold">
                    <span className={a.countsInCost === false ? 'text-gray-500' : ''}>{money(a.amount)}</span>{a.countsInCost === false && <TestTag />}{' '}
                    <span className="text-sm font-normal text-gray-500">
                      · {a.platform}{a.product?.name?.en ? ` · ${a.product.name.en}` : ' · general'}
                    </span>
                  </div>
                  <div className="text-xs text-gray-500">
                    {start} → {addDays(start, a.days - 1)} ({a.days} day{a.days > 1 ? 's' : ''}, about{' '}
                    {money(Math.round((a.amount / a.days) * 100) / 100)} per day){a.note ? ` · ${a.note}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  <HistoryButton load={() => api(`/adspend/${a._id}/history`).then((d) => d.items)} label={`History of the entry of ${start}`} />
                  <button type="button" onClick={() => startEdit(a)} title="Edit" aria-label={`Edit entry of ${start}`} data-edit-entry={a._id}
                    className="grid h-11 w-11 place-items-center rounded-xl text-[#2563EB] hover:bg-[#EFF4FF]"><Pencil size={18} /></button>
                  <button type="button" onClick={() => setConfirm(a)} title="Delete" aria-label={`Delete entry of ${start}`} data-delete-entry={a._id}
                    className="grid h-11 w-11 place-items-center rounded-xl text-red-600 hover:bg-red-50"><Trash2 size={18} /></button>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
      <AnimatePresence>
        {confirm && <DeleteEntry key="del" entry={confirm} onClose={() => setConfirm(null)} onConfirm={() => remove(confirm._id)} />}
      </AnimatePresence>
    </div>
  )
}

// Round 21: the delete confirmation: the entry (date, days, amount) and what it changes
function DeleteEntry({ entry, onClose, onConfirm }) {
  const s = useSubmit(onConfirm, () => {})
  const start = qDate(entry.startDate)
  const real = entry.countsInCost !== false
  return (
    <Sheet title="Delete this ad spend entry?" onClose={onClose} data="delete-entry-dialog">
      <form onSubmit={s.run} className="space-y-3" data-confirm>
        <ErrorBox text={s.error} />
        <p className="rounded-xl bg-[#F1F4FA] p-3 text-sm font-semibold"><span dir="ltr">{money(entry.amount)}</span> · {start} → {addDays(start, entry.days - 1)} ({entry.days} day{entry.days > 1 ? 's' : ''}) · {entry.platform}{entry.product?.name?.en ? ` · ${entry.product.name.en}` : ' · general'}</p>
        <p className="text-sm" data-delete-effect>{real ? `Profit will change by ${money(entry.amount)} (the ad spend of these days goes down).` : 'Test only: no effect on cost or profit.'}</p>
        <p className="text-xs text-gray-500">Undo for 10 seconds, then restorable for 30 days from the product costs page (Deleted entries).</p>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-[#E7EAF3] bg-white px-3 text-sm font-medium hover:bg-[#F1F4FA]">Cancel</button>
          <button type="submit" disabled={s.busy} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60" data-confirm-yes>Delete</button>
        </div>
      </form>
    </Sheet>
  )
}
