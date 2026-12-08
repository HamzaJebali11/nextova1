import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../lib/api'
import { money, reasonLabel } from '../../lib/constants'
import { C, axisProps, dayLabel } from '../chartStyle'
import { ChartCard, ChartTip } from '../components/ChartKit'
import CountUp from '../components/CountUp'
import { DUR, EASE, useFirstDraw } from '../motion'
import { optimizeImg } from '../../lib/image'

// INSIGHTS (Task 6b): four simple tabs. Delivered-only revenue, Qatar time, the same data as the tables and exports.
const qToday = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)
const addDays = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const RANGES = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['month', 'This month'], ['custom', 'Custom']]
const rangeOf = (k, custom) => {
  const t = qToday()
  if (k === 'today') return { from: t, to: t }
  if (k === '7') return { from: addDays(t, -6), to: t }
  if (k === 'month') return { from: `${t.slice(0, 7)}-01`, to: t }
  if (k === 'custom') return custom
  return { from: addDays(t, -29), to: t }
}
const TABS = [['delivery', 'Delivery'], ['funnel', 'Funnel'], ['customers', 'Customers'], ['stock', 'Stock and batches']]
const NED = 'not enough data'
const hours = (h) => (h === null || h === undefined ? NED : h >= 48 ? `${Math.round((h / 24) * 10) / 10} days` : `${h} h`)
const pc = (v) => (v === null || v === undefined ? NED : `${v}%`)

function Stat({ label, value, hint, bad }) {
  return (
    <div className="rounded-2xl border bg-white p-4 shadow-sm" data-stat={label}>
      <div className="text-xs font-medium text-gray-500">{label}</div>
      <div className={`mt-1 text-xl font-extrabold ${bad ? 'text-red-700' : ''} ${value === NED ? 'text-base font-semibold text-gray-400' : ''}`}>{value}</div>
      {hint && <div className="text-[11px] text-gray-500">{hint}</div>}
    </div>
  )
}

function useTab(path, range) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const key = `${path}?from=${range.from}&to=${range.to}`
  useEffect(() => {
    let off = false
    api(`/insights/${key}`).then((x) => { if (!off) { setD({ ...x, _key: key }); setErr('') } }).catch((e) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [key])
  return { d: d && d._key === key ? d : null, err }
}

function Delivery({ range }) {
  const { d, err } = useTab('delivery', range)
  const draw = useFirstDraw(!!d)
  if (err) return <p className="text-sm text-red-600">{err}</p>
  if (!d) return <Loading />
  return (
    <div className="space-y-4">
      <div className="nx-a-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Delivery success rate" value={pc(d.successRate)} hint={`${d.delivered} delivered / ${d.delivered + d.failed} finished (orders that reached shipping)`} />
        <Stat label="Average delivery time" value={hours(d.avgHours)} hint={`Confirmed → delivered · median ${hours(d.medianHours)} · ${d.timedOrders} orders with times`} />
        <Stat label="Delivered within the promise" value={pc(d.withinPromise)} hint="Within 48 h of the order (the delivery-sheet rule; no working-day calendar exists)" />
        <Stat label="Cash to collect" value={money(d.cashToCollect.value)} hint={`${d.cashToCollect.orders} order(s) on the way, not delivered yet`} />
        <Stat label="Cost per delivered order" value={d.costPerDelivered === null ? NED : money(d.costPerDelivered)} hint={`Ad spend ${money(d.adSpend)} ÷ delivered orders`} />
        <Stat label="ROAS (delivered revenue)" value={d.roas === null ? NED : `${d.roas}×`} hint={`Delivered revenue ${money(d.revenue)} ÷ ad spend`} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard title="Failure rate by delivery zone" hint="Failed ÷ (delivered + failed) of the orders placed in the range." empty={d.zones.length ? null : NED}
          columns={[['zone', 'Zone'], ['delivered', 'Delivered'], ['failed', 'Failed'], ['failRate', 'Failure %', (v) => pc(v)]]} rows={d.zones}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.zones} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="zone" {...axisProps} interval={0} />
              <YAxis {...axisProps} axisLine={false} unit="%" width={40} tickCount={5} />
              <Tooltip content={<ChartTip format={(v) => `${v}%`} titleFormat={(t) => `Zone ${t}`} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
              <Bar dataKey="failRate" name="Failure rate" radius={[4, 4, 0, 0]} maxBarSize={22} {...draw}>
                {d.zones.map((z) => <Cell key={z.zone} fill={z.failRate > 20 ? C.loss : C.revenue} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <section className="rounded-2xl border bg-white p-4 shadow-sm">
          <h2 className="mb-2 font-semibold">Top failure reasons</h2>
          {d.reasons.length === 0 ? <p className="text-sm text-gray-500">No failed deliveries with a reason in this range.</p> : (
            <ul className="space-y-2 text-sm">
              {d.reasons.map((r) => (
                <li key={r.reason}>
                  <div className="flex justify-between"><span>{reasonLabel(r.reason)}</span><b>{r.n}</b></div>
                  <div className="mt-1 h-2 rounded-full bg-red-50"><div className="h-2 rounded-full bg-red-600" style={{ width: `${(r.n / d.reasons[0].n) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

function Funnel({ range }) {
  const { d, err } = useTab('funnel', range)
  if (err) return <p className="text-sm text-red-600">{err}</p>
  if (!d) return <Loading />
  const first = d.steps[0].n || 0
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border bg-white p-4 shadow-sm" data-funnel-steps>
        <h2 className="mb-3 font-semibold">From visit to delivery</h2>
        <ol className="space-y-2">
          {d.steps.map((s) => (
            <li key={s.step}>
              <div className="flex justify-between text-sm"><span className="font-medium">{s.step}</span><span>{s.n === null ? <span className="text-gray-400">not collected</span> : <b><CountUp value={s.n} /></b>}{s.drop !== null && <span className="ms-2 text-xs text-gray-500">{s.drop >= 0 ? `−${s.drop}%` : `+${Math.abs(s.drop)}%`}</span>}</span></div>
              <div className="mt-1 h-3 rounded-full bg-blue-50">{s.n !== null && <div className="h-3 rounded-full bg-accent" style={{ width: `${first ? Math.max(1, (s.n / first) * 100) : 0}%` }} />}</div>
            </li>
          ))}
        </ol>
        <ul className="mt-3 list-disc space-y-0.5 ps-5 text-xs text-gray-500">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      </section>
      {[['byDevice', 'By device', 'device'], ['byAngle', 'By ad angle', 'angle']].map(([k, title, key]) => (
        <section key={k} className="overflow-x-auto rounded-2xl border bg-white p-4 shadow-sm">
          <h2 className="mb-2 font-semibold">{title}</h2>
          <table className="w-full min-w-[32rem] text-sm">
            <thead><tr className="border-b text-xs text-gray-500"><th className="py-2 text-start">{key === 'device' ? 'Device' : 'Angle'}</th><th className="text-end">Visitors</th><th className="text-end">Product views</th><th className="text-end">Orders</th><th className="text-end">Delivered</th><th className="text-end">Conversion</th></tr></thead>
            <tbody className="nx-a-rows divide-y">
              {d[k].map((r) => <tr key={r[key]}><td className="py-2">{r[key]}</td><td className="text-end">{r.visitors}</td><td className="text-end">{r.viewers}</td><td className="text-end">{r.placed}</td><td className="text-end">{r.delivered}</td><td className="text-end">{pc(r.conversion)}</td></tr>)}
              {d[k].length === 0 && <tr><td colSpan={6} className="py-4 text-center text-gray-500">{NED}</td></tr>}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  )
}

function Customers({ range }) {
  const { d, err } = useTab('customers', range)
  if (err) return <p className="text-sm text-red-600">{err}</p>
  if (!d) return <Loading />
  return (
    <div className="space-y-4">
      <div className="nx-a-stagger grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Repeat customer rate (all time)" value={pc(d.repeatRate)} hint={`${d.repeatCustomers} of ${d.customers} customers with a delivered order came back`} />
        <Stat label="Average order value" value={d.aov === null ? NED : money(d.aov)} hint="Delivered orders of the range" />
        <Stat label="Orders per customer" value={d.ordersPerCustomer ?? NED} hint="Delivered orders of the range ÷ customers" />
        <Stat label="New customers" value={d.newCustomers} hint="First delivered order in the range" />
        <Stat label="Returning customers" value={d.returningCustomers} hint="Delivered before the range too" />
        <Stat label="Repeat refusers" value={d.repeatRefusers} hint="Phones with 2 or more failed deliveries" bad={d.repeatRefusers > 0} />
      </div>
      <section className="overflow-x-auto rounded-2xl border bg-white p-4 shadow-sm">
        <h2 className="mb-2 font-semibold">Top customers by delivered revenue</h2>
        <table className="w-full min-w-[28rem] text-sm">
          <thead><tr className="border-b text-xs text-gray-500"><th className="py-2 text-start">Customer</th><th className="text-end">Delivered orders</th><th className="text-end">Revenue (delivered)</th></tr></thead>
          <tbody className="nx-a-rows divide-y">
            {d.top.map((c) => <tr key={c.phone}><td className="py-2"><Link to={`/admin/customers?q=${encodeURIComponent(c.phone)}`} className="font-medium hover:underline">{c.name}</Link> <span className="text-xs text-gray-500" dir="ltr">{c.phone}</span></td><td className="text-end">{c.orders}</td><td className="text-end">{money(c.revenue)}</td></tr>)}
            {d.top.length === 0 && <tr><td colSpan={3} className="py-4 text-center text-gray-500">{NED}</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  )
}

function Stock() {
  const { d, err } = useTab('stock', { from: '', to: '' })
  if (err) return <p className="text-sm text-red-600">{err}</p>
  if (!d) return <Loading />
  return (
    <section className="overflow-x-auto rounded-2xl border bg-white p-4 shadow-sm">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Stock and batches</h2>
        <p className="text-xs text-gray-500">Low stock = fewer than {d.settings.lowStockDays} days left or fewer than {d.settings.lowStockUnits} units (<Link to="/admin/settings" className="underline">Settings</Link>). Days left = stock ÷ average daily units of the last 14 days (else 30 days).</p>
      </div>
      <table className="w-full min-w-[44rem] text-sm" data-stock-table>
        <thead><tr className="border-b text-xs text-gray-500"><th className="py-2 text-start">Product</th><th className="text-end">Stock</th><th className="text-end">Units / day</th><th className="text-end">Days left</th><th className="w-56 text-start ps-4">Batch recovery (delivered revenue ÷ full cost)</th><th className="text-end">Recovered by</th></tr></thead>
        <tbody className="nx-a-rows divide-y">
          {d.rows.map((r) => (
            <tr key={r.id} data-stock-row={r.id} className={r.low ? 'bg-red-50/40' : ''}>
              <td className="py-2"><span className="flex items-center gap-2">{r.image ? <img src={optimizeImg(r.image, 80)} alt="" width={32} height={32} className="h-8 w-8 rounded-lg object-cover" /> : <span className="h-8 w-8 rounded-lg bg-gray-100" />}<span className="min-w-0 font-medium">{r.name}</span>{r.low && <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">LOW</span>}</span></td>
              <td className="text-end">{r.stock}</td>
              <td className="text-end">{r.perDay || '–'}</td>
              <td className={`text-end ${r.low ? 'font-semibold text-red-700' : ''}`}>{r.daysLeft === null ? <span className="text-gray-400">{r.stock <= 0 ? 'sold out' : NED}</span> : r.daysLeft}</td>
              <td className="ps-4">
                {r.recovery === null ? <span className="text-xs text-gray-400">no cost entered</span> : (
                  <div title={`${money(r.revenue)} of ${money(r.fullCost)}`}>
                    <div className="flex justify-between text-xs"><span>{r.recovery}%</span><span className="text-gray-500">{money(r.revenue)} / {money(r.fullCost)}</span></div>
                    <div className="mt-1 h-2 rounded-full bg-gray-100" role="progressbar" aria-valuenow={Math.min(100, r.recovery)} aria-valuemin={0} aria-valuemax={100}><div className={`h-2 rounded-full ${r.recovery >= 100 ? 'bg-green-700' : 'bg-accent'}`} style={{ width: `${Math.min(100, r.recovery)}%` }} /></div>
                  </div>
                )}
              </td>
              <td className="whitespace-nowrap ps-2 text-end text-xs">{r.recovery !== null && r.recovery >= 100 ? 'recovered' : r.recoveredBy ? dayLabel(r.recoveredBy) : <span className="text-gray-400">{NED}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function Loading() {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Loading">{[0, 1, 2, 3].map((i) => <div key={i} className="nx-a-skel h-24 rounded-2xl" />)}</div>
}

export default function Insights() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'delivery'
  const [rangeKey, setRangeKey] = useState('30')
  const [custom, setCustom] = useState(() => ({ from: addDays(qToday(), -29), to: qToday() }))
  const range = rangeOf(rangeKey, custom)
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Insights</h1>
          <p className="text-sm text-gray-500">Simple numbers from your own data. Revenue = delivered orders only. Qatar time.</p>
        </div>
        {tab !== 'stock' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap rounded-full border bg-white p-0.5 text-xs" role="group" aria-label="Date range">
              {RANGES.map(([k, l]) => <button key={k} type="button" aria-pressed={rangeKey === k} onClick={() => setRangeKey(k)} className={`min-h-8 rounded-full px-3 ${rangeKey === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>)}
            </div>
            {rangeKey === 'custom' && (
              <span className="flex items-center gap-1 text-xs">
                <input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} className="rounded-lg border px-2 py-1" />–
                <input type="date" aria-label="To" value={custom.to} min={custom.from} max={qToday()} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} className="rounded-lg border px-2 py-1" />
              </span>
            )}
          </div>
        )}
      </div>
      <div role="tablist" aria-label="Insights" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setParams(k === 'delivery' ? {} : { tab: k }, { replace: true })}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? 'border-ink text-ink' : 'border-transparent text-gray-500 hover:text-ink'}`}>{l}</button>
        ))}
      </div>
      {/* tabs cross-fade */}
      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.press, ease: EASE }}>
          {tab === 'delivery' && <Delivery range={range} />}
          {tab === 'funnel' && <Funnel range={range} />}
          {tab === 'customers' && <Customers range={range} />}
          {tab === 'stock' && <Stock />}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

