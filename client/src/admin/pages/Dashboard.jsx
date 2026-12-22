import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle } from 'lucide-react'
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api } from '../../lib/api'
import { money, fmtDate } from '../../lib/constants'
import StatusBadge from '../components/StatusBadge'
import BatchSection from '../components/BatchSection'
import { LiveChip } from '../components/LiveNow'
import { C, axisProps, activeDot, compact } from '../chartStyle'
import { ChartCard, ChartTip, Kpi } from '../components/ChartKit'
import BestSellerCard from '../components/BestSellerCard'
import ChartsPanel from '../components/ChartsPanel'
import ConversionCard from '../components/ConversionCard'
import TodayPanel from '../components/TodayPanel'
import { useFirstDraw } from '../motion'
import { RangeHeader } from '../components/DateRange'
import { useDateRange } from '../useDateRange'
import { bucketize, rangeText } from '../dateRange'
import Greeting from '../components/Greeting'
import WeeklyTestsCard from '../components/WeeklyTestsCard'
import ProductForm from '../components/ProductForm'
import { testsChanged } from '../lib/testWeek'

// one chart style for the admin: chartStyle.js + components/ChartKit.jsx
// Part 1: ONE date range for the whole page (components/DateRange.jsx): KPI cards, charts, best seller and More charts.
// The old Day / Week / Month buttons are the quick presets Today / This week / This month (Day = the default, as before).
// Revenue and profit by DELIVERY date, orders placed by ORDER date. The Today panel always shows today.
const BASIS = 'revenue and profit by delivery date, orders by order date'
const NOTE = 'Revenue, profit, delivered and the best seller count an order on the day it was DELIVERED. "Orders placed" counts it on the day it was PLACED. General ad spend is spread over the days of its entry.'
const KEYS = ['placed', 'delivered', 'revenue', 'cogs', 'adCost', 'shipping', 'ads', 'profit']

function Snapshot({ title, k }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border bg-white p-4 shadow-sm">
      <div className="text-xs font-medium text-gray-500">{title}</div>
      <div className={`mt-1 text-xl font-extrabold ${k.profit < 0 ? 'text-red-700' : ''}`}>{money(k.profit)}</div>
      <div className="text-[11px] text-gray-500">profit</div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
        <div><div className="font-semibold">{money(k.revenue)}</div><div className="text-gray-500">Revenue</div></div>
        <div><div className="font-semibold">{k.delivered}</div><div className="text-gray-500">Delivered</div></div>
        <div><div className="font-semibold">{k.placed}</div><div className="text-gray-500">Orders</div></div>
      </div>
    </motion.div>
  )
}

function Skeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-label="Loading charts">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-2xl bg-gray-200" />)}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-2xl border bg-white p-5">
            <div className="mb-4 h-4 w-40 rounded bg-gray-200" />
            <div className="flex h-56 items-end gap-2">
              {[40, 65, 50, 80, 60, 90, 70, 55, 85, 75].map((h, j) => (
                <div key={j} className="flex-1 rounded-t bg-gray-100" style={{ height: `${h}%` }} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}


// ---------------- page ----------------

export default function Dashboard() {
  const r = useDateRange('dashboard', { defaultPreset: 'today' })
  const [data, setData] = useState(null)
  const [low, setLow] = useState([])
  const [recent, setRecent] = useState([])
  const [error, setError] = useState('')
  // "Add new product" (weekly card, or ?newTest=1 from the "Tests" pill): the product form opens here with
  // "New test product" ON and "Hidden (ads only)"; after saving you are back on the Dashboard with the slot filled
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const [cats, setCats] = useState(null)
  // ?edit=<id>&focus=visibility (a draft row's "Set visibility"): the same form, for that product, on the Visibility box
  const editId = /^[a-f0-9]{24}$/i.test(params.get('edit') || '') ? params.get('edit') : ''
  const [editing, setEditing] = useState(null) // { id, product } once loaded
  const [editError, setEditError] = useState(null) // { id, message }
  const formOpen = adding || params.get('newTest') === '1' || !!editId
  const closeForm = () => {
    setAdding(false)
    setEditing(null)
    if (params.has('newTest') || params.has('edit') || params.has('focus')) {
      const next = new URLSearchParams(params)
      next.delete('newTest')
      next.delete('edit')
      next.delete('focus')
      setParams(next, { replace: true })
    }
  }
  useEffect(() => {
    if (!editId) return undefined
    let off = false
    api(`/products/admin/${editId}`)
      .then((p) => { if (!off) setEditing({ id: editId, product: p }) })
      .catch((e) => { if (!off) setEditError({ id: editId, message: e.message || 'Could not open the product' }) })
    return () => { off = true }
  }, [editId])
  const editReady = !!editId && editing?.id === editId
  useEffect(() => {
    if (!formOpen || cats) return
    api('/categories/admin/all').then(setCats).catch(() => setCats([]))
  }, [formOpen, cats])

  useEffect(() => {
    let cancelled = false
    api(`/analytics?${r.query}`)
      .then((d) => { if (!cancelled) { setData({ ...d, forQuery: r.query }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [r.query])

  useEffect(() => {
    api('/products/admin/all?lowStock=true&limit=8').then((d) => setLow(d.items)).catch(() => {})
    api('/orders?limit=5').then((d) => setRecent(d.items)).catch(() => {})
  }, [])

  // a new range keeps the last numbers on screen, dimmed, until the new ones arrive (cross-fade, no flash);
  // the skeleton is only for the very first load
  const ready = !!data
  const stale = ready && data.forQuery !== r.query
  const cmp = ready && !!data.previous
  const prevLabel = cmp ? rangeText(data.range.prev.from, data.range.prev.to, false) : ''
  const draw = useFirstDraw(!!ready)
  // chart buckets: daily up to 31 days, weekly up to 180, monthly after; the compared period lines up by day number
  const rows = useMemo(() => (ready ? bucketize(data.daily, data.range.from, data.range.to, KEYS, { prevRows: data.prevDaily, prevFrom: data.range.prev?.from }) : []), [ready, data])
  const spark = (k) => rows.map((b) => b[k])
  const cur = ready ? data.current : null
  const prev = cmp ? data.previous : {} // compare off: no "before" value, no arrow
  const empty = ready && !cur.placed && !cur.delivered && !cur.revenue && !cur.ads
  const margin = (k) => (k && k.revenue > 0 ? Math.round((k.profit / k.revenue) * 1000) / 10 : 0)
  const products = ready
    ? [...data.products].sort((a, b) => b.profit - a.profit).map((p) => ({ ...p, short: p.name?.length > 22 ? `${p.name.slice(0, 21)}…` : p.name }))
    : []

  return (
    <div className="space-y-6">
      <RangeHeader title={<>Dashboard <LiveChip /></>} subtitle="Revenue, profit and orders." r={r} basis={BASIS} note={NOTE} />

      {/* G1: the greeting, then W1: the weekly test card (always open), above everything else */}
      <Greeting />
      <WeeklyTestsCard onAddNew={() => setAdding(true)} />
      {editId && editError?.id === editId && <p className="rounded-xl border border-[#E7E5E4] bg-white px-4 py-3 text-sm text-[#57534E]" role="status">{editError.message}</p>}
      {/* drawn in document.body: inside this page's space-y list the full-screen backdrop got a 24px bottom margin */}
      {createPortal(<AnimatePresence>
        {formOpen && cats && !editId && (
          <ProductForm key="new-test" product={null} categories={cats}
            onClose={closeForm}
            onSaved={() => { closeForm(); testsChanged() }} />
        )}
        {cats && editReady && (
          <ProductForm key={`edit-${editId}`} product={editing.product} categories={cats} focus={params.get('focus') === 'visibility' ? 'visibility' : ''}
            onClose={closeForm}
            onSaved={() => { closeForm(); testsChanged() }} />
        )}
      </AnimatePresence>, document.body)}

      {data?.missingCost > 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-gray-300 bg-white p-4 text-sm text-ink">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            {data.missingCost} active product(s) have no base cost, so profit looks higher than it really is.{' '}
            <Link to="/admin/products" className="font-semibold underline">Add costs in Products</Link>.
          </div>
        </div>
      )}
      {error && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</div>}

      {/* what needs you today (Task 6a) */}
      <TodayPanel />

      {/* best seller of the range (Task 5c, Part 1) */}
      <BestSellerCard range={r} />

      {/* conversion rate: all orders (WhatsApp / manual included, switchable) ÷ unique visitors, by order date */}
      <ConversionCard r={r} />

      {!ready && !error && <Skeleton />}

      {empty && <p className="rounded-2xl border bg-white p-6 text-center text-sm text-gray-500" data-no-data>No data for this period: no orders placed, delivered or ad spend in these dates.</p>}

      {ready && !empty && (
        <div className={`space-y-6 transition-opacity duration-200 ease-out motion-reduce:transition-none ${stale ? 'opacity-50' : 'opacity-100'}`} aria-busy={stale} data-stale={stale || undefined}>
          {/* Period totals with comparison */}
          <div className="nx-a-stagger grid grid-cols-2 gap-3 lg:grid-cols-4" data-kpis>
            <Kpi title="Revenue (delivered)" value={cur.revenue} now={cur.revenue} before={prev.revenue} prevLabel={prevLabel} spark={spark('revenue')} sparkColor={C.revenue} />
            <Kpi title="Profit" value={cur.profit} now={cur.profit} before={prev.profit} prevLabel={prevLabel} negative={cur.profit < 0} spark={spark('profit')} sparkColor={C.profit} />
            <Kpi title="Orders placed" value={cur.placed} format={(v) => Math.round(v).toLocaleString('en-US')} now={cur.placed} before={prev.placed} prevLabel={prevLabel} spark={spark('placed')} sparkColor={C.orders} />
            <Kpi title="Margin" value={margin(cur)} format={(v) => `${Math.round(v * 10) / 10}%`} now={margin(cur)} before={cmp ? margin(prev) : undefined} prevLabel={prevLabel} />
          </div>

          <div className="nx-a-stagger grid gap-4 xl:grid-cols-2">
            <ChartCard
              title="Revenue and profit"
              hint="Cash collected on delivered orders, and what is left after costs."
              legend={[['revenue', 'Revenue', C.revenue, 'line'], ['profit', 'Profit (dashed)', C.profit, 'dashed'], ...(cmp ? [['prev_revenue', `Revenue, ${prevLabel}`, C.prevRevenue, 'dashed'], ['prev_profit', `Profit, ${prevLabel}`, C.prevProfit, 'dashed']] : [])]}
              columns={[['full', 'Date'], ['revenue', 'Revenue', money], ['profit', 'Profit', money], ...(cmp ? [['prev_revenue', 'Revenue (compared)', money], ['prev_profit', 'Profit (compared)', money]] : [])]}
              rows={rows}
            >
              {(hidden) => (<ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="nxRevenueFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#2563EB" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="#2563EB" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={C.grid} strokeDasharray="0" vertical={false} />
                  <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} />
                  <Tooltip content={<ChartTip titleFormat={(t) => rows.find((x) => x.name === t)?.full || t} />} cursor={{ stroke: '#93C5FD', strokeDasharray: '3 3' }} />
                  <Area type="monotone" dataKey="revenue" name="Revenue" hide={hidden.has('revenue')} stroke={C.revenue} strokeWidth={2.25} fill="url(#nxRevenueFill)" dot={false} activeDot={activeDot(C.revenue)} {...draw} />
                  <Line type="monotone" dataKey="profit" name="Profit" hide={hidden.has('profit')} stroke={C.profit} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={activeDot(C.profit)} {...draw} />
                  {cmp && <Line type="monotone" dataKey="prev_revenue" name="Revenue (compared)" hide={hidden.has('prev_revenue')} stroke={C.prevRevenue} strokeWidth={1.75} strokeDasharray="4 4" dot={false} activeDot={activeDot(C.prevRevenue)} {...draw} data-prev-series />}
                  {cmp && <Line type="monotone" dataKey="prev_profit" name="Profit (compared)" hide={hidden.has('prev_profit')} stroke={C.prevProfit} strokeWidth={1.5} strokeDasharray="2 3" dot={false} activeDot={activeDot(C.prevProfit)} {...draw} />}
                </ComposedChart>
              </ResponsiveContainer>)}
            </ChartCard>

            <ChartCard
              title="Orders"
              hint="Placed by order date, delivered by delivery date."
              legend={[['placed', 'Placed (light blue)', C.placed], ['delivered', 'Delivered (blue)', C.delivered], ...(cmp ? [['prev_placed', 'Placed, compared (thin)', C.prevBar], ['prev_delivered', 'Delivered, compared (thin)', C.prevProfit]] : [])]}
              columns={[['full', 'Date'], ['placed', 'Placed'], ['delivered', 'Delivered'], ...(cmp ? [['prev_placed', 'Placed (compared)'], ['prev_delivered', 'Delivered (compared)']] : [])]}
              rows={rows}
            >
              {(hidden) => (<ResponsiveContainer width="100%" height="100%">
                <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis {...axisProps} axisLine={false} allowDecimals={false} width={32} />
                  <Tooltip content={<ChartTip format={(v) => v} titleFormat={(t) => rows.find((x) => x.name === t)?.full || t} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                  <Bar dataKey="placed" name="Placed" hide={hidden.has('placed')} fill={C.placed} radius={[4, 4, 0, 0]} maxBarSize={18} {...draw} />
                  <Bar dataKey="delivered" name="Delivered" hide={hidden.has('delivered')} fill={C.delivered} radius={[4, 4, 0, 0]} maxBarSize={18} {...draw} />
                  {cmp && <Bar dataKey="prev_placed" name="Placed (compared)" hide={hidden.has('prev_placed')} fill={C.prevBar} radius={[2, 2, 0, 0]} maxBarSize={4} {...draw} />}
                  {cmp && <Bar dataKey="prev_delivered" name="Delivered (compared)" hide={hidden.has('prev_delivered')} fill={C.prevProfit} radius={[2, 2, 0, 0]} maxBarSize={4} {...draw} />}
                </BarChart>
              </ResponsiveContainer>)}
            </ChartCard>
          </div>

          <div className="nx-a-stagger grid gap-4 xl:grid-cols-2">
            <ChartCard
              title="Profit per product"
              hint="Delivered in the range: revenue − units × real cost per unit (base cost + product ads)."
              columns={[['name', 'Product'], ['units', 'Units'], ['revenue', 'Revenue', money], ['cogs', 'Base cost', money], ['adCost', 'Ads in cost', money], ['profit', 'Profit', money]]}
              rows={products}
              height={products.length ? 'h-64 md:h-72' : 'h-24'}
            >
              {products.length === 0 ? (
                <p className="pt-6 text-center text-sm text-gray-500">No delivered orders in this period yet.</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={products} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={C.grid} horizontal={false} />
                    <XAxis type="number" {...axisProps} tickFormatter={compact} />
                    <YAxis type="category" dataKey="short" {...axisProps} width={120} />
                    <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                    <Bar dataKey="profit" name="Profit" radius={[0, 4, 4, 0]} maxBarSize={20} {...draw}>
                      {products.map((p) => <Cell key={p.id || p.name} fill={p.profit < 0 ? C.loss : C.profitBar} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard
              title="Where your revenue goes"
              hint="Base cost + product ads + shipping + general ads + profit = revenue."
              legend={[['cogs', 'Base cost', C.cogs], ['adCost', 'Product ads', C.adCost], ['shipping', 'Shipping', C.shipping], ['ads', 'General ads', C.ads], ['profit', 'Profit (white, blue outline)', C.revenue, 'outline']]}
              columns={[['full', 'Date'], ['cogs', 'Base cost', money], ['adCost', 'Product ads', money], ['shipping', 'Shipping', money], ['ads', 'General ads', money], ['profit', 'Profit', money]]}
              rows={rows}
            >
              {(hidden) => (<ResponsiveContainer width="100%" height="100%">
                <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                  {[['cogs', 'Base cost'], ['adCost', 'Product ads'], ['shipping', 'Shipping'], ['ads', 'General ads'], ['profit', 'Profit']].map(([key, name], i, all) => (
                    <Bar key={key} dataKey={key} name={name} stackId="a" hide={hidden.has(key)} fill={key === 'profit' ? '#FFFFFF' : C[key]} stroke={key === 'profit' ? C.revenue : '#FFFFFF'} strokeWidth={1}
                      radius={i === all.length - 1 ? [4, 4, 0, 0] : 0} maxBarSize={28} {...draw} />
                  ))}
                </BarChart>
              </ResponsiveContainer>)}
            </ChartCard>
          </div>

          <h2 className="-mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Fixed periods (not the range above)</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-fixed-periods>
            <Snapshot title="Today" k={data.kpis.today} />
            <Snapshot title="This week" k={data.kpis.week} />
            <Snapshot title="This month" k={data.kpis.month} />
            <div className="rounded-2xl border bg-white p-4 shadow-sm">
              <div className="text-xs font-medium text-gray-500">In progress</div>
              <div className="mt-1 text-xl font-extrabold">{money(data.inProgress.value)}</div>
              <div className="text-[11px] text-gray-500">{data.inProgress.count} order(s) not delivered yet</div>
            </div>
          </div>

          <details className="rounded-2xl border bg-white p-4 text-sm shadow-sm">
            <summary className="cursor-pointer font-semibold">How profit is calculated</summary>
            <ul className="mt-2 list-disc space-y-1 ps-5 text-gray-600">
              <li><b>Revenue</b> = total of DELIVERED orders only (including the delivery fee), on the day they were delivered. Orders not delivered yet are never revenue.</li>
              <li><b>Real cost per unit</b> = base cost + (all ad spend linked to the product ÷ units purchased).</li>
              <li><b>Profit</b> = revenue − units delivered × real cost per unit − shipping cost − general ads (ads not linked to a product, spread over their days).</li>
              <li>Costs use <b>today&apos;s</b> values for every order, old ones too. Orders are never rewritten; a deleted product uses the cost saved on its orders.</li>
            </ul>
          </details>
        </div>
      )}

      {/* more charts for a date range (Task 5d) */}
      <ChartsPanel range={r} />

      {/* batch profit (all time) per product: the Task 2 definitions */}
      <BatchSection />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border bg-white p-5 shadow-sm">
          <h2 className="mb-4 font-semibold">Recent orders</h2>
          {recent.length === 0 && <p className="text-sm text-gray-500">No orders yet.</p>}
          <ul className="divide-y">
            {recent.map((o) => (
              <li key={o._id} className="flex items-center justify-between py-3">
                <div>
                  <div className="font-medium">{o.orderNumber} · {o.customer.name}</div>
                  <div className="text-xs text-gray-500">{fmtDate(o.createdAt)}</div>
                </div>
                <div className="text-end">
                  <div className="text-sm font-semibold">{money(o.total)}</div>
                  <StatusBadge status={o.status} />
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border bg-white p-5 shadow-sm">
          <h2 className="mb-4 flex items-center gap-2 font-semibold">
            <AlertTriangle size={18} className="text-ink" /> Low stock
          </h2>
          {low.length === 0 && <p className="text-sm text-gray-500">All products are well stocked.</p>}
          <ul className="divide-y">
            {low.map((p) => (
              <li key={p._id} className="flex items-center justify-between py-3">
                <span className="font-medium">{p.name.en}</span>
                <span className={`text-sm font-semibold ${p.stock === 0 ? 'text-red-600' : 'text-ink'}`}>{p.stock} left</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
