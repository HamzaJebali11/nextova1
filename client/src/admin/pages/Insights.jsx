import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../lib/api'
import { money, reasonLabel } from '../../lib/constants'
import { C, axisProps, dayLabel } from '../chartStyle'
import { ChartCard, ChartTip, Delta } from '../components/ChartKit'
import { RangeHeader } from '../components/DateRange'
import { useDateRange } from '../useDateRange'
import CountUp from '../components/CountUp'
import { DUR, EASE, useFirstDraw } from '../lib/motion'
import { optimizeImg } from '../../lib/image'
import PiecesByVariant from '../components/PiecesByVariant'
import ConversionCard from '../components/ConversionCard'
import { rateLabel } from '../conversion'
import { useBatchTrackers, sortByTracker } from '../lib/useBatch'
import { PerPieceCell, SortTh } from '../components/BatchCells'

// INSIGHTS (Task 6b): four simple tabs. Delivered-only revenue, Qatar time, the same data as the tables and exports.
// Part 1: one date range for the four tabs (components/DateRange.jsx), kept in the URL when you switch tabs.
const BASIS = {
  delivery: 'success and zones by order date, delivery times by delivery date',
  funnel: 'by order date (visits by visit day)',
  customers: 'by delivery date',
  stock: 'sold = delivered, by delivery date',
}
const NOTE = {
  delivery: 'Success rate, failures by zone and reasons: orders PLACED in the range. Delivery times: orders DELIVERED in the range. Cash to collect is always "right now".',
  funnel: 'Visitors by the day of the visit; orders by the day they were PLACED; delivered = those orders that were delivered later.',
  customers: 'An order counts on the day it was DELIVERED. The repeat rate and repeat refusers are all time.',
  stock: 'Stock, days left and the batch recovery % are right now / all time (unchanged). "Sold in range" = units DELIVERED in the range. With "Since last restock", each product starts at its own "Batch purchased on" date when it has one, otherwise the Settings date.',
}
const TABS = [['delivery', 'Delivery'], ['funnel', 'Funnel'], ['customers', 'Customers'], ['stock', 'Stock and batches']]
const NED = 'not enough data'
const hours = (h) => (h === null || h === undefined ? NED : h >= 48 ? `${Math.round((h / 24) * 10) / 10} days` : `${h} h`)
const pc = (v) => (v === null || v === undefined ? NED : `${v}%`)

// cmp: [now, before, goodWhenUp = true, format] when Compare is on (before null = n/a)
function Stat({ label, value, hint, bad, cmp, hero = false }) {
  return (
    <div className={`nx-card${hero ? ' nx-card-hero' : ''}`} data-stat={label} data-hero={hero || undefined}>
      <div className="text-xs font-medium text-gray-500">{label}</div>
      <div className={`mt-1 text-xl font-extrabold ${bad ? 'text-red-700' : ''} ${value === NED ? 'text-base font-semibold text-gray-400' : ''}`}>{value}</div>
      {cmp && <Delta now={cmp[0]} before={cmp[1] ?? null} goodWhenUp={cmp[2] !== false} format={cmp[3]} prevLabel="the compared period" />}
      {hint && <div className="text-[11px] text-gray-500">{hint}</div>}
    </div>
  )
}

function useTab(path, range, extra = '') {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const key = `${path}?${range.query}${extra}`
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
  const p = d.previous
  const c = (k, up = true, fmt) => (p ? [d[k], p[k], up, fmt] : null)
  if (!d.reachedShipping && !d.timedOrders && !d.adSpend) return <NoData />
  // the compared period: a thin bar next to each zone (the same zone, n/a when it had no finished orders then)
  const zones = d.zones.map((z) => ({ ...z, prev_failRate: p ? (p.zones.find((x) => x.zone === z.zone)?.failRate ?? null) : undefined }))
  return (
    <div className="space-y-4">
      <p className="text-sm"><Link to={`?tab=stock&${range.query}#pieces-by-variant`} className="font-semibold text-a-blue-strong underline" data-pieces-link>Pieces sold by variant →</Link> <span className="text-xs text-gray-500">(Stock and batches tab, same dates)</span></p>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat hero label="Delivery success rate" cmp={c('successRate', true, (v) => `${v} pts`)} value={pc(d.successRate)} hint={`${d.delivered} delivered / ${d.delivered + d.failed} finished (orders that reached shipping)`} />
        <Stat label="Average delivery time" cmp={c('avgHours', false, (v) => `${Math.round(v * 10) / 10} h`)} value={hours(d.avgHours)} hint={`Confirmed → delivered · median ${hours(d.medianHours)} · ${d.timedOrders} orders with times`} />
        <Stat label="Delivered within the promise" cmp={c('withinPromise', true, (v) => `${v} pts`)} value={pc(d.withinPromise)} hint="Within 48 h of the order (the delivery-sheet rule; no working-day calendar exists)" />
        <Stat label="Cash to collect" value={money(d.cashToCollect.value)} hint={`${d.cashToCollect.orders} order(s) on the way, not delivered yet`} />
        <Stat label="Cost per delivered order" cmp={c('costPerDelivered', false, money)} value={d.costPerDelivered === null ? NED : money(d.costPerDelivered)} hint={`Ad spend ${money(d.adSpend)} ÷ delivered orders`} />
        <Stat label="ROAS (delivered revenue)" cmp={c('roas', true, (v) => `${v}×`)} value={d.roas === null ? NED : `${d.roas}×`} hint={`Delivered revenue ${money(d.revenue)} ÷ ad spend`} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard title="Failure rate by delivery zone" hint={`Failed ÷ (delivered + failed) of the orders placed in the range.${p ? ' Thin bar: the compared period.' : ''}`} empty={d.zones.length ? null : NED}
          legend={p ? [['failRate', 'Failure rate', C.revenue], ['prev_failRate', 'Compared period (thin)', C.prevProfit]] : undefined}
          columns={[['zone', 'Zone'], ['delivered', 'Delivered'], ['failed', 'Failed'], ['failRate', 'Failure %', (v) => pc(v)], ...(p ? [['prev_failRate', 'Failure % (compared)', (v) => pc(v)]] : [])]} rows={zones}>
          {(hidden) => (<ResponsiveContainer width="100%" height="100%">
            <BarChart data={zones} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="zone" {...axisProps} interval={0} />
              <YAxis {...axisProps} axisLine={false} unit="%" width={40} tickCount={5} />
              <Tooltip content={<ChartTip format={(v) => `${v}%`} titleFormat={(t) => `Zone ${t}`} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
              <Bar dataKey="failRate" name="Failure rate" hide={hidden.has('failRate')} radius={[4, 4, 0, 0]} maxBarSize={22} {...draw}>
                {d.zones.map((z) => <Cell key={z.zone} fill={z.failRate > 20 ? C.loss : C.revenue} />)}
              </Bar>
              {p && <Bar dataKey="prev_failRate" name="Compared period" hide={hidden.has('prev_failRate')} fill={C.prevProfit} radius={[2, 2, 0, 0]} maxBarSize={4} {...draw} />}
            </BarChart>
          </ResponsiveContainer>)}
        </ChartCard>
        <section className="nx-card">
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
  if (!d.steps.some((x) => x.n) && !d.recovery?.recovered && !d.branch?.some((x) => x.n)) return <NoData />
  const prevOf = (step) => d.previous?.steps.find((x) => x.step === step)?.n
  const rc = d.recovery, rp = d.previous?.recovery
  const cv = d.conversion
  return (
    <div className="space-y-4">
      <ConversionCard r={range} />
      {rc && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3" data-recovery>
          <Stat label="Recovered orders" value={rc.recovered} cmp={rp ? [rc.recovered, rp.recovered, true, (v) => v] : null}
            hint={`Unfinished checkouts you converted to an order (${rc.delivered} delivered)`} />
          <Stat label="Recovery rate" value={pc(rc.rate)} cmp={rp && rc.rate !== null ? [rc.rate, rp.rate, true, (v) => `${v}%`] : null}
            hint={`${rc.recovered} converted ÷ ${rc.unfinished} unfinished checkouts`} />
          <Stat label="Recovered revenue (delivered)" value={money(rc.revenue)} cmp={rp ? [rc.revenue, rp.revenue, true, money] : null}
            hint="Recovered orders that were delivered" />
        </div>
      )}
      <section className="nx-card" data-funnel-steps>
        <h2 className="mb-3 font-semibold">From visit to delivery</h2>
        <ol className="space-y-2">
          {d.steps.map((s) => (
            <li key={s.step}>
              <div className="flex justify-between text-sm"><span className="font-medium">{s.step}</span><span>{s.n === null ? <span className="text-gray-400">not collected</span> : <b><CountUp value={s.n} /></b>}{s.drop !== null && <span className="ms-2 text-xs text-gray-500">{s.drop >= 0 ? `−${s.drop}%` : `+${Math.abs(s.drop)}%`}</span>}</span></div>
              {d.previous && s.n !== null && <Delta now={s.n} before={prevOf(s.step) ?? null} format={(v) => v} prevLabel="the compared period" />}
              <div className="mt-1 h-3 rounded-full bg-blue-50">{s.n !== null && <div className="h-3 rounded-full bg-accent" style={{ width: `${first ? Math.max(1, (s.n / first) * 100) : 0}%` }} />}</div>
            </li>
          ))}
        </ol>
        {/* orders that did not go through the website checkout: their own branch, so the website funnel stays honest */}
        {d.branch && (
          <div className="mt-4 border-t pt-3" data-funnel-branch>
            <h3 className="mb-2 text-sm font-semibold">Orders outside the website checkout</h3>
            <ol className="space-y-2">
              {d.branch.map((s) => (
                <li key={s.step}>
                  <div className="flex flex-wrap justify-between gap-x-2 text-sm">
                    <span className="font-medium">{s.step}</span>
                    <span><b><CountUp value={s.n} /></b><span className="ms-2 text-xs text-gray-500">{rateLabel(s.pct)} of visitors{s.placed !== undefined ? ` · ${s.placed} placed` : ''}</span></span>
                  </div>
                  {d.previous && <Delta now={s.n} before={d.previous.branch?.find((x) => x.step === s.step)?.n ?? null} format={(v) => v} prevLabel="the compared period" />}
                  <div className="mt-1 h-3 rounded-full bg-amber-50"><div className="h-3 rounded-full bg-amber-500" style={{ width: `${first ? Math.min(100, Math.max(s.n ? 1 : 0, (s.n / first) * 100)) : 0}%` }} /></div>
                </li>
              ))}
            </ol>
            {cv && (
              <p className="mt-2 text-xs text-gray-600" data-funnel-total>
                Delivered orders: website {cv.breakdown.website} + WhatsApp/manual {cv.breakdown.manual} + recovered {cv.breakdown.recovered} = {cv.all} ·
                conversion rate (delivered) {rateLabel(cv.rate)} (website only {rateLabel(cv.websiteRate)})
                {cv.notDelivered > 0 && <span className="text-gray-500"> · + {cv.notDelivered} not delivered yet (not counted)</span>}
              </p>
            )}
          </div>
        )}
        <ul className="mt-3 list-disc space-y-0.5 ps-5 text-xs text-gray-500">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      </section>
      {[['byDevice', 'By device', 'device'], ['byAngle', 'By ad angle', 'angle']].map(([k, title, key]) => (
        <section key={k} className="nx-card overflow-x-auto">
          <h2 className="mb-2 font-semibold">{title}</h2>
          <table className="w-full min-w-[32rem] text-sm">
            <thead><tr className="border-b text-xs text-gray-500"><th className="py-2 text-start">{key === 'device' ? 'Device' : 'Angle'}</th><th className="text-end">Visitors</th><th className="text-end">Product views</th><th className="text-end">Orders</th><th className="text-end">Delivered</th><th className="text-end" title="Delivered orders divided by visitors">Conversion (delivered)</th></tr></thead>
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
  const p = d.previous
  const c = (k, up = true, fmt = (v) => v) => (p ? [d[k], p[k], up, fmt] : null)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Stat label="Repeat customer rate (all time)" value={pc(d.repeatRate)} hint={`${d.repeatCustomers} of ${d.customers} customers with a delivered order came back`} />
        <Stat label="Average order value" cmp={c('aov', true, money)} value={d.aov === null ? NED : money(d.aov)} hint="Delivered orders of the range" />
        <Stat label="Orders per customer" cmp={c('ordersPerCustomer')} value={d.ordersPerCustomer ?? NED} hint="Delivered orders of the range ÷ customers" />
        <Stat label="New customers" cmp={c('newCustomers')} value={d.newCustomers} hint="First delivered order in the range" />
        <Stat label="Returning customers" cmp={c('returningCustomers')} value={d.returningCustomers} hint="Delivered before the range too" />
        <Stat label="Repeat refusers" value={d.repeatRefusers} hint="Phones with 2 or more failed deliveries" bad={d.repeatRefusers > 0} />
      </div>
      <section className="nx-card overflow-x-auto">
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

function Stock({ range }) {
  const trackers = useBatchTrackers() // Round 16: Recovered % and Profit per piece purchased (the batch tracker)
  const [sort, setSort] = useState(null)
  const { d, err } = useTab('stock', range, range.preset === 'restock' ? '&restock=product' : '')
  const cmp = !!range.prev
  if (err) return <p className="text-sm text-red-600">{err}</p>
  if (!d) return <Loading />
  return (
    <div className="space-y-4">
    <section className="nx-card overflow-x-auto">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Stock and batches</h2>
        <p className="text-xs text-gray-500">Low stock = fewer than {d.settings.lowStockDays} days left or fewer than {d.settings.lowStockUnits} units (<Link to="/admin/settings" className="underline">Settings</Link>). Days left = stock ÷ average daily units of the last 14 days (else 30 days).</p>
      </div>
      <table className="w-full min-w-[52rem] text-sm" data-stock-table>
        <thead><tr className="border-b text-xs text-gray-500"><th className="py-2 text-start">Product</th><th className="text-end">Stock</th><th className="text-end">Units / day</th><th className="text-end">Days left</th><th className="text-end">Sold in range</th>{cmp && <th className="text-end">vs compared</th>}<SortTh k="recovered" sort={sort} setSort={setSort} className="w-56 text-start ps-4" /><th className="text-end">Recovered by</th><SortTh k="perPiece" sort={sort} setSort={setSort} className="ps-3 text-end" /></tr></thead>
        <tbody className="nx-a-rows divide-y">
          {sortByTracker(d.rows, sort, trackers).map((r) => (
            <tr key={r.id} data-stock-row={r.id} className={r.low ? 'bg-red-50/40' : ''}>
              <td className="py-2"><span className="flex items-center gap-2">{r.image ? <img src={optimizeImg(r.image, 80)} alt="" width={32} height={32} className="h-8 w-8 rounded-lg object-cover" /> : <span className="h-8 w-8 rounded-lg bg-gray-100" />}<span className="min-w-0 font-medium">{r.name}</span>{r.low && <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">LOW</span>}</span></td>
              <td className="text-end">{r.stock}</td>
              <td className="text-end">{r.perDay || '–'}</td>
              <td className={`text-end ${r.low ? 'font-semibold text-red-700' : ''}`} data-days-left>{r.daysLeft === null ? <span className="text-gray-400">{r.stock <= 0 ? 'sold out' : NED}</span> : r.daysLeft}</td>
              <td className="whitespace-nowrap text-end" data-sold-range title={r.from && r.from !== range.from ? `From this product's batch date ${r.from}` : undefined}>{r.soldUnits ?? 0} <span className="text-xs text-gray-500">({money(r.soldRevenue || 0)})</span>{r.from && r.from !== range.from && <span className="block text-[10px] text-gray-500">since {dayLabel(r.from)}</span>}</td>
              {cmp && <td className="text-end text-xs">{r.prevUnits === null || r.prevUnits === undefined ? 'n/a' : <Delta now={r.soldUnits || 0} before={r.prevUnits} format={(v) => v} prevLabel="" />}</td>}
              <td className="ps-4">
                {r.recovery === null ? <span className="text-xs text-gray-400">no cost entered</span> : (
                  <div title={`${money(r.revenue)} of ${money(r.fullCost)}`}>
                    <div className="flex justify-between text-xs"><span>{r.recovery}%</span><span className="text-gray-500">{money(r.revenue)} / {money(r.fullCost)}</span></div>
                    <div className="mt-1 h-2 rounded-full bg-gray-100" role="progressbar" aria-valuenow={Math.min(100, r.recovery)} aria-valuemin={0} aria-valuemax={100}><div className={`h-2 rounded-full ${r.recovery >= 100 ? 'bg-green-700' : 'bg-accent'}`} style={{ width: `${Math.min(100, r.recovery)}%` }} /></div>
                  </div>
                )}
              </td>
              <td className="whitespace-nowrap ps-2 text-end text-xs">{r.recovery !== null && r.recovery >= 100 ? 'recovered' : r.recoveredBy ? dayLabel(r.recoveredBy) : <span className="text-gray-400">{NED}</span>}</td>
              <PerPieceCell tr={trackers ? trackers.get(r.id) || { status: 'no-purchase' } : null} className="ps-3 text-end" />
            </tr>
          ))}
        </tbody>
      </table>
    </section>
    {/* Part 2: pieces sold by variant, the same range (and compare) as the tab */}
    <div id="pieces-by-variant"><PiecesByVariant range={range} /></div>
    </div>
  )
}

function Loading() {
  return <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Loading">{[0, 1, 2, 3].map((i) => <div key={i} className="nx-a-skel h-24 rounded-2xl" />)}</div>
}

function NoData() {
  return <p className="nx-card p-6 text-center text-sm text-gray-500" data-no-data>No data for this period.</p>
}

export default function Insights() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'delivery'
  const range = useDateRange('insights', { defaultPreset: 'last30' })
  // switching tabs keeps the range in the URL (shared by the four tabs)
  const switchTab = (k) => setParams((p) => { const q = new URLSearchParams(p); if (k === 'delivery') q.delete('tab'); else q.set('tab', k); return q }, { replace: true })
  return (
    <div className="space-y-5">
      <RangeHeader title="Insights" subtitle="Simple numbers from your own data. Revenue = delivered orders only. Qatar time." r={range} basis={BASIS[tab]} note={NOTE[tab]} />
      <div role="tablist" aria-label="Insights" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => switchTab(k)}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? 'border-ink text-ink' : 'border-transparent text-gray-500 hover:text-ink'}`}>{l}</button>
        ))}
      </div>
      {/* tabs cross-fade */}
      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.press, ease: EASE }}>
          {tab === 'delivery' && <Delivery range={range} />}
          {tab === 'funnel' && <Funnel range={range} />}
          {tab === 'customers' && <Customers range={range} />}
          {tab === 'stock' && <Stock range={range} />}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
