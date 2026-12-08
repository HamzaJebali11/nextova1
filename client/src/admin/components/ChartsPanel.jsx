import { useEffect, useMemo, useState } from 'react'
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { C, STATUS_COLORS, axisProps, activeDot, compact, dayLabel } from '../chartStyle'
import { ChartCard, ChartSkeleton, ChartTip, Sparkline } from './ChartKit'
import { useFirstDraw } from '../motion'

// More charts for a date range (Task 5d). Same data and definitions as the tables and exports (server/src/modules/
// analytics/charts.js: delivered-only revenue, cash-view profit as in Reports), Qatar days.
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
const STATUS_LABEL = { new: 'New', on_hold: 'On hold', confirmed: 'Confirmed', processing: 'Processing', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Failed / returned' }
const WEEK = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'] // the store's week (Saturday first)
const MONGO_DAY = { Sat: 7, Sun: 1, Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6 }
const short = (s, n = 18) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s))

// group the daily rows by week (Saturday) or month for the revenue / profit chart
function group(daily, by) {
  if (by === 'day') return daily.map((d) => ({ ...d, name: dayLabel(d.day, { day: 'numeric', month: 'short' }), full: dayLabel(d.day) }))
  const map = new Map()
  for (const d of daily) {
    const dow = new Date(`${d.day}T00:00:00Z`).getUTCDay()
    const key = by === 'week' ? addDays(d.day, -((dow + 1) % 7)) : `${d.day.slice(0, 7)}-01`
    const t = map.get(key) || { day: key, revenue: 0, profit: 0 }
    t.revenue += d.revenue; t.profit += d.profit
    map.set(key, t)
  }
  return [...map.values()].map((t) => ({ ...t, revenue: Math.round(t.revenue * 100) / 100, profit: Math.round(t.profit * 100) / 100,
    name: by === 'week' ? `wk ${dayLabel(t.day, { day: 'numeric', month: 'short' })}` : dayLabel(t.day, { month: 'short', year: '2-digit' }),
    full: by === 'week' ? `Week from ${dayLabel(t.day)}` : dayLabel(t.day, { month: 'long', year: 'numeric' }) }))
}

export default function ChartsPanel() {
  const [range, setRange] = useState('30')
  const [custom, setCustom] = useState(() => ({ from: addDays(qToday(), -29), to: qToday() }))
  const [by, setBy] = useState('day')
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const r = rangeOf(range, custom)
  useEffect(() => {
    let off = false
    api(`/analytics/charts?from=${r.from}&to=${r.to}`).then((d) => { if (!off) { setData(d); setErr('') } }).catch((e) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [r.from, r.to])
  const ready = data && data.range.from === r.from && data.range.to === r.to
  const draw = useFirstDraw(!!ready)
  const series = useMemo(() => (ready ? group(data.daily, by) : []), [ready, data, by])

  const statusRows = ready ? data.byStatus.filter((s) => s.count > 0).map((s) => ({ ...s, name: STATUS_LABEL[s.status] || s.status })) : []
  const totalOrders = statusRows.reduce((s, x) => s + x.count, 0)
  const W = ready ? data.waterfall : null
  const waterfall = W ? [
    { name: 'Revenue', base: 0, value: W.revenue, color: C.revenue },
    { name: 'Product cost', base: W.revenue - W.productCost, value: W.productCost, color: C.cogs },
    { name: 'Delivery costs', base: W.revenue - W.productCost - W.deliveryCost, value: W.deliveryCost, color: C.shipping },
    { name: 'Ads', base: W.revenue - W.productCost - W.deliveryCost - W.ads, value: W.ads, color: C.ads },
    { name: 'Profit', base: Math.min(0, W.profit), value: Math.abs(W.profit), color: W.profit < 0 ? C.loss : C.profit, real: W.profit },
  ].map((x) => ({ ...x, base: Math.max(0, x.base) })) : []
  const heat = ready ? WEEK.map((w) => ({ w, hours: Array.from({ length: 24 }, (_, h) => data.heatmap.find((x) => x.weekday === MONGO_DAY[w] && x.hour === h)?.n || 0) })) : []
  const heatMax = Math.max(1, ...heat.flatMap((x) => x.hours))
  const visitorsSum = ready ? data.daily.reduce((s2, d) => s2 + d.visitors, 0) : 0
  const conv = visitorsSum ? Math.round((data.daily.reduce((s2, d) => s2 + d.orders, 0) / visitorsSum) * 1000) / 10 : null

  return (
    <section className="space-y-4" data-charts-panel>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">More charts</h2>
          <p className="text-xs text-gray-500">{ready ? `${dayLabel(data.range.from)} – ${dayLabel(data.range.to)}` : 'Loading…'} · Qatar time · revenue = delivered orders only</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-full border bg-white p-0.5 text-xs" role="group" aria-label="Date range">
            {RANGES.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)}
                className={`min-h-8 rounded-full px-3 ${range === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>
            ))}
          </div>
          {range === 'custom' && (
            <span className="flex items-center gap-1 text-xs">
              <input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} className="rounded-lg border px-2 py-1" />
              <span>–</span>
              <input type="date" aria-label="To" value={custom.to} min={custom.from} max={qToday()} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} className="rounded-lg border px-2 py-1" />
            </span>
          )}
        </div>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {!ready && !err && <div className="grid gap-4 xl:grid-cols-2"><ChartSkeleton /><ChartSkeleton /></div>}
      {ready && (
        <div className="nx-a-stagger grid gap-4 xl:grid-cols-2">
          <ChartCard title="Revenue (delivered) and profit" hint="Profit as in the Reports cash view (revenue − product cost − delivery costs − ads)."
            legend={[['revenue', 'Revenue', C.revenue, 'line'], ['profit', 'Profit (dashed)', C.profit, 'dashed']]}
            columns={[['full', 'Date'], ['revenue', 'Revenue', money], ['profit', 'Profit', money]]} rows={series}
            action={<div className="flex rounded-full border p-0.5 text-xs" role="group" aria-label="Group by">{[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) => <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)} className={`rounded-full px-2.5 py-1 ${by === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>)}</div>}>
            {(hidden) => (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={28} />
                  <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} tickCount={5} />
                  <Tooltip content={<ChartTip titleFormat={(t) => series.find((x) => x.name === t)?.full || t} />} cursor={{ stroke: '#93C5FD', strokeDasharray: '3 3' }} />
                  <Area type="monotone" dataKey="revenue" name="Revenue" hide={hidden.has('revenue')} stroke={C.revenue} strokeWidth={2.25} fill="rgba(37,99,235,0.10)" dot={false} activeDot={activeDot(C.revenue)} {...draw} />
                  <Line type="monotone" dataKey="profit" name="Profit" hide={hidden.has('profit')} stroke={C.profit} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={activeDot(C.profit)} {...draw} />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard title="Orders by status" hint={`${totalOrders} orders placed in the range`} empty={totalOrders ? null : 'No orders in this range.'}
            columns={[['name', 'Status'], ['count', 'Orders'], ['value', 'Value', money]]} rows={statusRows}>
            <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={statusRows} dataKey="count" nameKey="name" innerRadius="55%" outerRadius="85%" paddingAngle={1} stroke="#FFFFFF" {...draw}>
                    {statusRows.map((s) => <Cell key={s.status} fill={STATUS_COLORS[s.status] || '#D6D3D1'} />)}
                  </Pie>
                  <Tooltip content={<ChartTip format={(v) => `${v} orders`} />} />
                </PieChart>
              </ResponsiveContainer>
              <ul className="space-y-1 text-xs">
                {statusRows.map((s) => (
                  <li key={s.status} className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: STATUS_COLORS[s.status] }} aria-hidden="true" /><span className="flex-1 truncate">{s.name}</span><b>{s.count}</b></li>
                ))}
              </ul>
            </div>
          </ChartCard>

          <ChartCard title="Delivery funnel" hint="Orders placed in the range: how far they went (from the status history), with the drop between steps."
            columns={[['step', 'Step'], ['n', 'Orders'], ['drop', 'Drop %', (v) => (v === null ? '–' : `${v}%`)]]} rows={data.funnel} height="h-auto">
            <div className="space-y-2" data-funnel>
              {data.funnel.map((f, i) => {
                const pct = data.funnel[0].n ? (f.n / data.funnel[0].n) * 100 : 0
                return (
                  <div key={f.step}>
                    <div className="flex justify-between text-xs"><span className="font-medium">{f.step}</span><span><b>{f.n}</b>{i > 0 && f.drop !== null && <span className="ms-2 text-gray-500">−{f.drop}%</span>}</span></div>
                    <div className="mt-1 h-3 overflow-hidden rounded-full bg-blue-50"><div className="h-3 rounded-full" style={{ width: `${pct}%`, background: ['#BFDBFE', '#93C5FD', '#3B82F6', '#1E3A8A'][i] }} /></div>
                  </div>
                )
              })}
              <p className="pt-1 text-xs text-gray-600">Stopped: <b className="text-red-700">{data.lost.failed}</b> failed / returned, <b>{data.lost.cancelled}</b> cancelled.</p>
            </div>
          </ChartCard>

          <ChartCard title="Profit waterfall" hint="Delivered revenue, then what it paid for (cash view of the range, as in Reports)."
            columns={[['name', 'Step'], ['value', 'QAR', money]]} rows={waterfall.map((w) => ({ name: w.name, value: w.real ?? w.value }))}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={waterfall} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="name" {...axisProps} interval={0} tick={{ fontSize: 10, fill: C.axis }} />
                <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} tickCount={5} />
                <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                <Bar dataKey="base" stackId="w" fill="transparent" name="" {...draw} />
                <Bar dataKey="value" stackId="w" name="Amount" radius={[4, 4, 0, 0]} {...draw}>
                  {waterfall.map((w) => <Cell key={w.name} fill={w.color} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {[['topRevenue', 'Top products by delivered revenue', C.revenue], ['topProfit', 'Top products by profit', C.profitBar]].map(([key, title, color]) => (
            <ChartCard key={key} title={title} hint="Delivered in the range (losses in red)." empty={data[key].length ? null : 'Nothing delivered in this range.'}
              columns={[['name', 'Product'], ['value', 'QAR', money]]} rows={data[key]}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data[key].map((x) => ({ ...x, short: short(x.name) }))} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} horizontal={false} />
                  <XAxis type="number" {...axisProps} tickFormatter={compact} tickCount={4} />
                  <YAxis type="category" dataKey="short" {...axisProps} width={120} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                  <Bar dataKey="value" name={key === 'topProfit' ? 'Profit' : 'Revenue'} radius={[0, 4, 4, 0]} maxBarSize={18} {...draw}>
                    {data[key].map((x) => <Cell key={x.name} fill={x.value < 0 ? C.loss : color} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          ))}

          <ChartCard title="Revenue per campaign and per ad angle" hint="Delivered revenue of website orders. Ad spend is recorded per product, not per campaign or angle, so ROAS is shown per product below."
            columns={[['name', 'Campaign / angle'], ['orders', 'Orders'], ['revenue', 'Delivered revenue', money]]}
            rows={[...data.campaigns.map((c) => ({ ...c, name: `Campaign: ${c.name}` })), ...data.angles.map((a) => ({ ...a, name: `Angle: ${a.name}` }))]}
            empty={data.campaigns.length + data.angles.length ? null : 'No website orders in this range.'}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={[...data.campaigns.map((c) => ({ ...c, short: short(`C: ${c.name}`) })), ...data.angles.map((a) => ({ ...a, short: short(`A: ${a.name}`) }))]} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={C.grid} horizontal={false} />
                <XAxis type="number" {...axisProps} tickFormatter={compact} tickCount={4} />
                <YAxis type="category" dataKey="short" {...axisProps} width={130} />
                <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                <Bar dataKey="revenue" name="Delivered revenue" fill={C.revenue} radius={[0, 4, 4, 0]} maxBarSize={16} {...draw} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="Ad spend vs revenue (ROAS) per product" hint="Ad spend linked to the product in the range, and its delivered revenue. ROAS = revenue ÷ spend."
            columns={[['name', 'Product'], ['spend', 'Ad spend', money], ['revenue', 'Revenue', money], ['roas', 'ROAS', (v) => (v === null ? '–' : `${v}×`)]]} rows={data.roasProducts}
            legend={[['spend', 'Ad spend', C.ads], ['revenue', 'Revenue (delivered)', C.revenue]]} empty={data.roasProducts.length ? null : 'No ad spend linked to a product in this range.'}>
            {(hidden) => (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.roasProducts.map((x) => ({ ...x, short: short(x.name, 14) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="short" {...axisProps} interval={0} tick={{ fontSize: 10, fill: C.axis }} />
                  <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} tickCount={5} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                  <Bar dataKey="spend" name="Ad spend" hide={hidden.has('spend')} fill={C.ads} radius={[4, 4, 0, 0]} maxBarSize={18} {...draw} />
                  <Bar dataKey="revenue" name="Revenue" hide={hidden.has('revenue')} fill={C.revenue} radius={[4, 4, 0, 0]} maxBarSize={18} {...draw} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard title="Orders by hour and weekday" hint="Orders placed, Qatar time. Darker = more orders." height="h-auto"
            columns={[['w', 'Day'], ...Array.from({ length: 24 }, (_, h) => [`h${h}`, `${h}h`])]} rows={heat.map((x) => ({ w: x.w, ...Object.fromEntries(x.hours.map((n, h) => [`h${h}`, n])) }))}>
            <div className="overflow-x-auto" data-heatmap>
              <div className="grid min-w-[34rem] grid-cols-[2.5rem_repeat(24,minmax(0,1fr))] gap-0.5 text-[10px]">
                <span />
                {Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center text-gray-500">{h % 3 === 0 ? h : ''}</span>)}
                {heat.map((row) => [
                  <span key={row.w} className="pe-1 text-end font-medium text-gray-600">{row.w}</span>,
                  ...row.hours.map((n, h) => (
                    <span key={`${row.w}${h}`} title={`${row.w} ${h}:00 – ${n} order(s)`} className="aspect-square rounded-sm"
                      style={{ background: n ? `rgba(37,99,235,${0.12 + 0.88 * (n / heatMax)})` : '#F5F5F4' }} />
                  )),
                ])}
              </div>
            </div>
          </ChartCard>

          <ChartCard title="Orders by delivery zone" hint="Top 15 zones of the orders placed in the range."
            legend={[['delivered', 'Delivered', C.delivered], ['other', 'Not delivered (yet)', C.orders], ['failed', 'Failed', C.loss]]}
            columns={[['zone', 'Zone'], ['orders', 'Orders'], ['delivered', 'Delivered'], ['failed', 'Failed']]} rows={data.zones}
            empty={data.zones.length ? null : 'No orders in this range.'}>
            {(hidden) => (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.zones.map((z) => ({ ...z, other: z.orders - z.delivered - z.failed, name: `Zone ${z.zone}` }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="zone" {...axisProps} interval={0} />
                  <YAxis {...axisProps} axisLine={false} allowDecimals={false} width={32} />
                  <Tooltip content={<ChartTip format={(v) => v} titleFormat={(t) => `Zone ${t}`} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                  <Bar dataKey="delivered" name="Delivered" stackId="z" hide={hidden.has('delivered')} fill={C.delivered} maxBarSize={22} {...draw} />
                  <Bar dataKey="other" name="Not delivered (yet)" stackId="z" hide={hidden.has('other')} fill={C.orders} maxBarSize={22} {...draw} />
                  <Bar dataKey="failed" name="Failed" stackId="z" hide={hidden.has('failed')} fill={C.loss} radius={[4, 4, 0, 0]} maxBarSize={22} {...draw} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard title="Visitors vs orders" hint={`Unique visitors a day and website orders placed. Conversion (orders ÷ visitors) over the range: ${conv === null ? '–' : `${conv}%`}.`}
            legend={[['visitors', 'Visitors', C.visitors], ['orders', 'Orders', C.revenue]]}
            columns={[['full', 'Date'], ['visitors', 'Visitors'], ['orders', 'Orders'], ['conversion', 'Conversion %', (v) => (v === null ? '–' : `${v}%`)]]}
            rows={data.daily.map((d) => ({ ...d, full: dayLabel(d.day) }))}>
            {(hidden) => (
              <div className="flex h-full flex-col">
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.daily.map((d) => ({ ...d, name: dayLabel(d.day, { day: 'numeric', month: 'short' }) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={C.grid} vertical={false} />
                      <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={28} />
                      <YAxis {...axisProps} axisLine={false} allowDecimals={false} width={36} tickCount={5} />
                      <Tooltip content={<ChartTip format={(v) => v} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                      <Bar dataKey="visitors" name="Visitors" hide={hidden.has('visitors')} fill={C.visitors} maxBarSize={14} {...draw} />
                      <Bar dataKey="orders" name="Orders" hide={hidden.has('orders')} fill={C.revenue} maxBarSize={14} {...draw} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {/* conversion % on its own small line (one axis per chart) */}
                <div className="flex items-center gap-2 text-xs text-gray-600"><span className="shrink-0">Conversion %</span><Sparkline values={data.daily.map((d) => d.conversion || 0)} color={C.profit} label="Conversion % per day" /></div>
              </div>
            )}
          </ChartCard>
        </div>
      )}
    </section>
  )
}
