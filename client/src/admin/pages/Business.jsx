import { useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { Delta } from '../components/ChartKit'
import { RangeHeader } from '../components/DateRange'
import { useDateRange } from '../useDateRange'
import ConversionCard from '../components/ConversionCard'
import { rateLabel } from '../conversion'
import { useFirstDraw } from '../lib/motion'
import ProfitDetails, { ProfitZeroNote } from '../components/ProfitDetails'
import { PROFIT_TIP } from '../lib/profitText'
import { useAdminLang } from '../lib/adminLang'

// Part 1: the shared date range. Everything on this page is by ORDER date (orders placed in the range and what happened
// to them, a cohort view); visitors by visit day. "Running out soon" is always right now.
const BASIS = 'by order date (orders placed in the range)'
const NOTE = 'Every number here follows the orders PLACED in the range and what happened to them later (delivered, returned...), so a delivery after the range still counts for its order. Visitors count by the day of the visit. "Running out soon" is always right now.'
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const rate = (v) => (v === null || v === undefined ? '–' : `${v}%`)

// cmp (Compare on): [now, before, goodWhenUp = true, format]
function Card({ title, value, hint, cmp, tip = '', extra = null }) {
  return (
    <div className="nx-card">
      <div className="text-2xl font-extrabold">{value}</div>
      <div className="text-sm font-medium" title={tip || undefined} data-kpi-title>{title}</div>
      {cmp && <Delta now={cmp[0]} before={cmp[1] ?? null} goodWhenUp={cmp[2] !== false} format={cmp[3] || ((v) => v)} prevLabel="the compared period" />}
      {hint && <div className="mt-1 text-xs text-gray-500">{hint}</div>}
      {extra}
    </div>
  )
}

function Chart({ title, data }) {
  const draw = useFirstDraw(data?.length > 0)
  return (
    <section className="nx-card">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip />
            <Bar dataKey="orders" name="Orders" fill="var(--a-chart-blue)" radius={[4, 4, 0, 0]} {...draw} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}

function Table({ title, rows, overall }) {
  return (
    <section className="nx-card">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {rows.length === 0 && <p className="text-sm text-gray-500">No orders in this period.</p>}
      {rows.length > 0 && (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b text-xs text-gray-500">
                <th className="py-2 text-start">Name</th>
                <th className="text-end">Orders</th>
                <th className="text-end">Delivered</th>
                <th className="text-end">Returned / cancelled</th>
                <th className="text-end">Open</th>
                <th className="text-end">Delivery rate</th>
                <th className="text-end">Revenue (delivered)</th>
                <th className="text-end" title="Delivered orders: total − pieces × real cost per unit − shipping. A margin per order, not the profit (the profit counts the whole stock when it is bought: see the card above and Reports).">Margin</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const low = r.deliveryRate !== null && overall !== null && r.deliveryRate < overall - 15
                return (
                  <tr key={r.name} className="border-b last:border-0">
                    <td className="max-w-[16rem] truncate py-2 font-medium" title={r.name}>{r.name}</td>
                    <td className="text-end">{r.placed}</td>
                    <td className="text-end">{r.delivered}</td>
                    <td className="text-end">{r.returned + r.cancelled}</td>
                    <td className="text-end">{r.open}</td>
                    <td className={`text-end font-semibold ${low ? 'text-red-600' : ''}`}>{rate(r.deliveryRate)}</td>
                    <td className="text-end">{money(r.revenue)}</td>
                    <td className={`text-end font-semibold ${r.profit < 0 ? 'text-red-700' : ''}`}>{money(r.profit)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export default function Business() {
  const r = useDateRange('business', { defaultPreset: 'last30' })
  const lang = useAdminLang()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api(`/business-health?${r.query}`)
      .then((d) => { if (!cancelled) { setData({ ...d, forQuery: r.query }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [r.query])

  const ready = data && data.forQuery === r.query
  const P = ready && data.previous ? data.previous.pipeline : null
  const c = (now, k, up = true, fmt) => (P ? [now, P[k], up, fmt] : null)
  const empty = ready && !data.pipeline.placed && !data.funnel.visitors && !data.pipeline.profitCosts // a cost alone is shown
  const f = ready ? data.funnel : null
  const p = ready ? data.pipeline : null
  const pctOf = (n) => (f && f.visitors ? Math.round((n / f.visitors) * 1000) / 10 : null)

  return (
    <div className="space-y-4">
      <RangeHeader title="Business health" subtitle="What really happens to your orders, and where you lose customers." r={r} basis={BASIS} note={NOTE} quick={['week', 'month', 'last30']} />

      {error && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</div>}
      {!ready && !error && <div className="space-y-4" aria-busy="true" aria-label="Loading"><div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="nx-a-skel h-24 rounded-2xl" />)}</div><div className="nx-a-skel h-64 rounded-2xl" /></div>}

      {empty && <p className="nx-card p-6 text-center text-sm text-gray-500" data-no-data>No data for this period: no orders placed and no visitors in these dates.</p>}
      {ready && !empty && (
        <>
          <ConversionCard r={r} />

          <section className="nx-card">
            <h2 className="mb-4 font-semibold">From visit to order (website)</h2>
            <div className="space-y-4">
              {[
                ['Visitors', f.visitors],
                ['Looked at a product', f.viewers],
                ['Placed an order', f.websiteOrders],
                ...(f.websiteDelivered !== undefined ? [['Delivered (counted in the conversion rate)', f.websiteDelivered]] : []),
              ].map(([label, n], i) => (
                <div key={label}>
                  <div className="mb-1 flex justify-between text-sm">
                    <span>{label}</span>
                    <b>{n}{i > 0 && <span className="ms-2 font-normal text-gray-500">{rate(pctOf(n))} of visitors</span>}</b>
                  </div>
                  <div className="h-3 rounded-full bg-gray-100">
                    <div className="h-3 rounded-full bg-ink" style={{ width: `${Math.min(100, (n / Math.max(1, f.visitors)) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
            {/* delivered orders that did not use the website checkout (counted in the conversion rate, not in this website funnel) */}
            {(f.manualOrders > 0 || f.recoveredOrders > 0) && (
              <p className="mt-3 text-sm" data-business-manual>
                + {f.manualOrders} delivered WhatsApp / manual orders and {f.recoveredOrders} delivered recovered checkouts ({rateLabel(pctOf(f.manualOrders + f.recoveredOrders))} of visitors).
              </p>
            )}
            <p className="mt-3 text-xs text-gray-500">
              {f.unfinished} people left their number without ordering (see Unfinished orders).
              If many visitors look at a product but few order, work on the product page. If few look at a product, work on the ad.
            </p>
          </section>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card title="Orders placed" value={p.placed} hint="All sources" cmp={c(p.placed, 'placed')} />
            <Card title="Delivered" value={p.delivered} hint={money(p.revenue)} cmp={c(p.delivered, 'delivered')} />
            <Card title="Profit" value={money(p.profit)} cmp={c(p.profit, 'profit', true, money)}
              hint="As Reports, same days: delivered revenue − base cost of stock bought in the period (whole batch) − delivery costs − ad spend." tip={PROFIT_TIP[lang]}
              extra={<><ProfitZeroNote revenue={p.profitRevenue} costs={p.profitCosts} /><ProfitDetails query={data.forQuery} /></>} />
            <Card title="Returned or cancelled" value={p.returned + p.cancelled} hint={`${rate(p.failRate)} of finished orders`} cmp={P ? [p.returned + p.cancelled, P.returned + P.cancelled, false] : null} />
            <Card title="Still open" value={p.open} hint="New, confirmed, on the way" />
            <Card title="Delivery rate" value={rate(p.deliveryRate)} hint="Delivered out of all finished orders" cmp={c(p.deliveryRate, 'deliveryRate', true, (v) => `${v} pts`)} />
            <Card title="Average order value" value={money(data.aov)} hint="Without cancelled or returned" cmp={P ? [data.aov, data.previous.aov, true, money] : null} />
            <Card title="Average time to deliver" value={data.avgDeliveryHours === null ? '–' : `${data.avgDeliveryHours} h`} hint="From order to delivery" cmp={P ? [data.avgDeliveryHours, data.previous.avgDeliveryHours, false, (v) => `${Math.round(v * 10) / 10} h`] : null} />
            <Card title="Returning customers" value={rate(data.returning.rate)} hint={`${data.returning.returning} of ${data.returning.customers} had ordered before`} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Chart title="Orders by hour of the day" data={data.byHour.map((n, h) => ({ name: `${h}h`, orders: n }))} />
            <Chart title="Orders by day of the week" data={data.byWeekday.map((n, d) => ({ name: WEEKDAYS[d], orders: n }))} />
          </div>

          <Table title="By ad campaign" rows={data.byCampaign} overall={p.deliveryRate} />
          <Table title="By area" rows={data.byArea} overall={p.deliveryRate} />

          <section className="nx-card">
            <h2 className="mb-3 font-semibold">Running out soon</h2>
            {data.stockRisk.length === 0 && <p className="text-sm text-gray-500">Nothing will run out in the next 10 days at the current speed.</p>}
            <ul className="divide-y text-sm">
              {data.stockRisk.map((s) => (
                <li key={s.name} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-medium">{s.name}</span>
                  <span className={s.stock <= 0 ? 'font-semibold text-red-600' : 'text-gray-600'}>
                    {s.stock <= 0 ? 'Sold out' : `${s.stock} left · sells about ${s.perDay} a day · about ${s.daysLeft} days left`}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <details className="nx-card text-sm">
            <summary className="cursor-pointer font-semibold">How to read this page</summary>
            <ul className="mt-3 list-disc space-y-1 ps-5 text-gray-600">
              <li>A campaign or area shown in <b className="text-red-600">red</b> delivers far less than your average: its orders cost more than they look.</li>
              <li>Turn on Compare (next to the date range) before you decide anything.</li>
              <li>Orders by hour: have your confirmation calls ready for the busiest hours, and test your ads at those hours.</li>
              <li>Change one thing at a time, then watch this page for a week.</li>
            </ul>
          </details>
        </>
      )}
    </div>
  )
}