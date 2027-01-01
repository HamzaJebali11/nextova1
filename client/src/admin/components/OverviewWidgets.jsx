import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertTriangle } from 'lucide-react'
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api } from '../../lib/api'
import { money, fmtDate } from '../../lib/constants'
import StatusBadge from './StatusBadge'
import { C, axisProps, activeDot, compact, lastDot } from '../chartStyle'
import { ChartCard, ChartTip, Kpi } from './ChartKit'
import ProfitDetails, { ProfitZeroNote } from './ProfitDetails'
import { PROFIT_TIP } from '../lib/profitText'
import { useAdminLang } from '../lib/adminLang'

// THE DASHBOARD / ANALYTICS WIDGETS that share the /analytics answer (Round 16: moved out of pages/Dashboard.jsx,
// unchanged numbers). o = useOverview(r, enabled) (lib/useOverview.js), loaded ONLY when one of these widgets is shown.
const margin = (k) => (k && k.revenue > 0 ? Math.round((k.profit / k.revenue) * 1000) / 10 : 0)

// the widget body while /analytics loads (same height as the real one: no jump)
function Loading({ h = 'h-72' }) {
  return <div className={`nx-card ${h}`} aria-label="Loading"><div className="nx-a-skel h-full rounded-xl" /></div>
}
const Dim = ({ o, children }) => (
  <div className={`transition-opacity duration-200 ease-out motion-reduce:transition-none ${o.stale ? 'opacity-50' : 'opacity-100'}`} aria-busy={o.stale} data-stale={o.stale || undefined}>{children}</div>
)
const Empty = () => <p className="nx-card p-6 text-center text-sm text-gray-500" data-no-data>No data for this period: no orders placed, delivered or ad spend in these dates.</p>

// note above the widgets when products have no base cost (the profit looks higher than it is)
export function MissingCost({ o }) {
  if (!(o.data?.missingCost > 0)) return null
  return (
    <div className="nx-card flex items-start gap-3 border-gray-300 text-sm text-ink">
      <AlertTriangle size={18} className="mt-0.5 shrink-0" />
      <div>
        {o.data.missingCost} active product(s) have no base cost, so profit looks higher than it really is.{' '}
        <Link to="/admin/products" className="font-semibold underline">Add costs in Products</Link>.
      </div>
    </div>
  )
}

export function KpiRow({ o, query = '' }) {
  const lang = useAdminLang()
  if (o.error) return <div className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{o.error}</div>
  if (!o.ready) return <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="nx-card h-24"><div className="nx-a-skel h-full rounded-lg" /></div>)}</div>
  if (o.empty) return <Empty />
  const { cur, prev, prevLabel, cmp, spark } = o
  return (
    <Dim o={o}>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-kpis>
        <Kpi hero title="Revenue (delivered)" value={cur.revenue} now={cur.revenue} before={prev.revenue} prevLabel={prevLabel} spark={spark('revenue')} sparkColor={C.revenue} />
        <Kpi title="Profit" value={cur.profit} now={cur.profit} before={prev.profit} prevLabel={prevLabel} negative={cur.profit < 0} spark={spark('profit')} sparkColor={C.profit}
          note={cur.purchases > 0 ? 'Includes the full cost of stock bought in this period' : ''} tip={PROFIT_TIP[lang]}
          extra={<><ProfitZeroNote revenue={cur.revenue} costs={cur.cogs + cur.shipping + cur.ads} /><ProfitDetails query={query} /></>} />
        <Kpi title="Orders placed" value={cur.placed} format={(v) => Math.round(v).toLocaleString('en-US')} now={cur.placed} before={prev.placed} prevLabel={prevLabel} spark={spark('placed')} sparkColor={C.orders} />
        <Kpi title="Margin" value={margin(cur)} format={(v) => `${Math.round(v * 10) / 10}%`} now={margin(cur)} before={cmp ? margin(prev) : undefined} prevLabel={prevLabel} />
      </div>
    </Dim>
  )
}

export function RevenueChart({ o }) {
  if (!o.ready) return o.error ? null : <Loading />
  if (o.empty) return null
  const { rows, cmp, prevLabel, draw } = o
  return (
    <Dim o={o}>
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
                <stop offset="0%" stopColor="var(--a-chart-blue)" stopOpacity={0.18} />
                <stop offset="100%" stopColor="var(--a-chart-blue)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} strokeDasharray="0" vertical={false} />
            <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={24} />
            <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} />
            <Tooltip content={<ChartTip titleFormat={(t) => rows.find((x) => x.name === t)?.full || t} />} cursor={{ stroke: 'var(--a-chart-prev)', strokeDasharray: '3 3' }} />
            <Area type="monotone" dataKey="revenue" name="Revenue" hide={hidden.has('revenue')} stroke={C.revenue} strokeWidth={2.25} fill="url(#nxRevenueFill)" dot={lastDot(rows.length, C.revenue)} activeDot={activeDot(C.revenue)} {...draw} />
            <Line type="monotone" dataKey="profit" name="Profit" hide={hidden.has('profit')} stroke={C.profit} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={activeDot(C.profit)} {...draw} />
            {cmp && <Line type="monotone" dataKey="prev_revenue" name="Revenue (compared)" hide={hidden.has('prev_revenue')} stroke={C.prevRevenue} strokeWidth={1.75} strokeDasharray="4 4" dot={false} activeDot={activeDot(C.prevRevenue)} {...draw} data-prev-series />}
            {cmp && <Line type="monotone" dataKey="prev_profit" name="Profit (compared)" hide={hidden.has('prev_profit')} stroke={C.prevProfit} strokeWidth={1.5} strokeDasharray="2 3" dot={false} activeDot={activeDot(C.prevProfit)} {...draw} />}
          </ComposedChart>
        </ResponsiveContainer>)}
      </ChartCard>
    </Dim>
  )
}

export function OrdersChart({ o }) {
  if (!o.ready) return o.error ? null : <Loading />
  if (o.empty) return null
  const { rows, cmp, draw } = o
  return (
    <Dim o={o}>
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
    </Dim>
  )
}

export function ProductProfit({ o }) {
  if (!o.ready) return o.error ? null : <Loading />
  if (o.empty) return null
  const { products, draw } = o
  return (
    <Dim o={o}>
      <ChartCard
        title="Profit per product"
        hint="Delivered revenue in the range − base cost of stock bought in the range (the whole batch) − ad spend in the range. The same as Reports."
        columns={[['name', 'Product'], ['units', 'Units'], ['revenue', 'Revenue', money], ['cogs', 'Base cost (stock bought)', money], ['adCost', 'Ad spend', money], ['profit', 'Profit', money]]}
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
    </Dim>
  )
}

export function RevenueSplit({ o }) {
  if (!o.ready) return o.error ? null : <Loading />
  if (o.empty) return null
  const { rows, draw } = o
  return (
    <Dim o={o}>
      <ChartCard
        title="Where your revenue goes"
        hint="Base cost of stock bought + shipping + ad spend + profit = revenue."
        legend={[['cogs', 'Base cost (stock bought)', C.cogs], ['shipping', 'Shipping', C.shipping], ['ads', 'Ad spend', C.ads], ['profit', 'Profit (white, blue outline)', C.revenue, 'outline']]}
        columns={[['full', 'Date'], ['cogs', 'Base cost (stock bought)', money], ['shipping', 'Shipping', money], ['ads', 'Ad spend', money], ['profit', 'Profit', money]]}
        rows={rows}
      >
        {(hidden) => (<ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={24} />
            <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} />
            <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
            {[['cogs', 'Base cost (stock bought)'], ['shipping', 'Shipping'], ['ads', 'Ad spend'], ['profit', 'Profit']].map(([key, name], i, all) => (
              <Bar key={key} dataKey={key} name={name} stackId="a" hide={hidden.has(key)} fill={key === 'profit' ? 'var(--a-card)' : C[key]} stroke={key === 'profit' ? C.revenue : 'var(--a-card)'} strokeWidth={1}
                radius={i === all.length - 1 ? [4, 4, 0, 0] : 0} maxBarSize={28} {...draw} />
            ))}
          </BarChart>
        </ResponsiveContainer>)}
      </ChartCard>
    </Dim>
  )
}

function Snapshot({ title, k }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="nx-card">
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

// fixed periods (not the range): today, this week, this month, and the orders not delivered yet
export function FixedPeriods({ o }) {
  if (!o.ready) return o.error ? null : <Loading h="h-32" />
  const { data } = o
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Fixed periods (not the range above)</h3>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-fixed-periods>
        <Snapshot title="Today" k={data.kpis.today} />
        <Snapshot title="This week" k={data.kpis.week} />
        <Snapshot title="This month" k={data.kpis.month} />
        <div className="nx-card">
          <div className="text-xs font-medium text-gray-500">In progress</div>
          <div className="mt-1 text-xl font-extrabold">{money(data.inProgress.value)}</div>
          <div className="text-[11px] text-gray-500">{data.inProgress.count} order(s) not delivered yet</div>
        </div>
      </div>
    </div>
  )
}

export function HowProfit() {
  return (
    <details className="nx-card text-sm">
      <summary className="cursor-pointer font-semibold">How profit is calculated</summary>
      <ul className="mt-2 list-disc space-y-1 ps-5 text-gray-600">
        <li><b>Revenue</b> = total of DELIVERED orders only (including the delivery fee), on the day they were delivered. Orders not delivered yet are never revenue.</li>
        <li><b>Base cost</b> = unit cost × <b>units purchased</b> (the whole batch: a piece still in stock was already paid for), counted on the day the batch was bought. A period without a purchase has no base cost.</li>
        <li><b>Profit</b> = revenue − base cost of stock bought in the period − delivery costs − all ad spend dated in the period. The same as Reports, Best periods and the Goal card.</li>
        <li>Paid add-ons: their cost saved on the order, on the delivery day. Orders are never rewritten.</li>
      </ul>
    </details>
  )
}

// the last 5 orders (loads only when shown)
export function RecentOrders() {
  const [recent, setRecent] = useState(null)
  useEffect(() => { api('/orders?limit=5').then((d) => setRecent(d.items)).catch(() => setRecent([])) }, [])
  return (
    <section className="nx-card h-full">
      <h2 className="mb-4 font-semibold">Recent orders</h2>
      {recent === null && <div className="nx-a-skel h-40 rounded-xl" aria-label="Loading" />}
      {recent?.length === 0 && <p className="text-sm text-gray-500">No orders yet.</p>}
      <ul className="divide-y">
        {(recent || []).map((o) => (
          <li key={o._id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="truncate font-medium">{o.orderNumber} · {o.customer.name}</div>
              <div className="text-xs text-gray-500">{fmtDate(o.createdAt)}</div>
            </div>
            <div className="shrink-0 text-end">
              <div className="text-sm font-semibold">{money(o.total)}</div>
              <StatusBadge status={o.status} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

// products running out (loads only when shown)
export function LowStock() {
  const [low, setLow] = useState(null)
  useEffect(() => { api('/products/admin/all?lowStock=true&limit=8').then((d) => setLow(d.items)).catch(() => setLow([])) }, [])
  return (
    <section className="nx-card h-full">
      <h2 className="mb-4 flex items-center gap-2 font-semibold">
        <AlertTriangle size={18} className="text-ink" /> Low stock
      </h2>
      {low === null && <div className="nx-a-skel h-40 rounded-xl" aria-label="Loading" />}
      {low?.length === 0 && <p className="text-sm text-gray-500">All products are well stocked.</p>}
      <ul className="divide-y">
        {(low || []).map((p) => (
          <li key={p._id} className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0 truncate font-medium">{p.name.en}</span>
            <span className={`shrink-0 text-sm font-semibold ${p.stock === 0 ? 'text-red-600' : 'text-ink'}`}>{p.stock} left</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
