import { useEffect, useMemo, useState } from 'react'
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { C, STATUS_COLORS, axisProps, activeDot, compact, lastDot } from '../chartStyle'
import { bucketize, STEP_LABEL } from '../dateRange'
import { ChartCard, ChartSkeleton, ChartTip, Sparkline } from './ChartKit'
import { useFirstDraw } from '../lib/motion'
import { useConvSources, rateLabel } from '../conversion'

// More charts for a date range (Task 5d). Same data and definitions as the tables and exports (server/src/modules/
// analytics/charts.js: delivered-only revenue, cash-view profit as in Reports), Qatar days.
const STATUS_LABEL = { new: 'New', on_hold: 'On hold', confirmed: 'Confirmed', processing: 'Processing', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Failed / returned' }
const WEEK = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'] // the store's week (Saturday first)
const MONGO_DAY = { Sat: 7, Sun: 1, Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6 }
const short = (s, n = 18) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s))

// range: the Dashboard's date range (Part 1, components/DateRange.jsx). The chart step follows the length of the range
// (up to 31 days daily, up to 180 weekly, longer monthly); with Compare on, the comparison period is drawn dashed.
export default function ChartsPanel({ range: r }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const ask = `/analytics/charts?${r.query}`
  useEffect(() => {
    let off = false
    api(ask).then((d) => { if (!off) { setData({ ...d, _ask: ask }); setErr('') } }).catch((e) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [ask])
  const ready = !!data
  const stale = ready && data._ask !== ask // the last charts stay, dimmed, until the new range arrives
  const draw = useFirstDraw(!!ready)
  const cmp = ready && !!data.previous
  const series = useMemo(() => (ready ? bucketize(data.daily, data.range.from, data.range.to, ['revenue', 'profit', 'orders', 'websiteOrders', 'visitors'], { prevRows: data.previous?.daily, prevFrom: data.previous?.range.from }) : []), [ready, data])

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
  // the "Include manual (WhatsApp) orders" switch (remembered, the same as the conversion card); the range rate comes
  // from the server's ONE definition (unique visitors over the range)
  const convSrc = useConvSources()
  const oKey = convSrc.manual ? 'orders' : 'websiteOrders'
  const conv = ready && data.conversion ? (convSrc.manual ? data.conversion.rate : data.conversion.websiteRate) : null
  const convRows = series.map((d) => ({ ...d, shownOrders: d[oKey] || 0, conversion: d.visitors ? Math.round(((d[oKey] || 0) / d.visitors) * 1000) / 10 : null }))

  return (
    <section className="space-y-4" data-charts-panel>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">More charts</h2>
          <p className="text-xs text-gray-500">{ready ? `${data.range.label} · ${STEP_LABEL[data.range.granularity]}` : 'Loading…'} · Qatar time · revenue = delivered orders only</p>
        </div>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {!ready && !err && <div className="grid gap-4 xl:grid-cols-2"><ChartSkeleton /><ChartSkeleton /></div>}
      {ready && (
        <div className={`grid gap-4 xl:grid-cols-2 transition-opacity duration-200 ease-out motion-reduce:transition-none ${stale ? 'opacity-50' : 'opacity-100'}`} aria-busy={stale}>
          <ChartCard title="Revenue (delivered) and profit" hint="Profit as in the Reports cash view (revenue − product cost − delivery costs − ads)."
            legend={[['revenue', 'Revenue', C.revenue, 'line'], ['profit', 'Profit (dashed)', C.profit, 'dashed'], ...(cmp ? [['prev_revenue', 'Revenue, compared period', C.prevRevenue, 'dashed'], ['prev_profit', 'Profit, compared period', C.prevProfit, 'dashed']] : [])]}
            columns={[['full', 'Date'], ['revenue', 'Revenue', money], ['profit', 'Profit', money], ...(cmp ? [['prev_revenue', 'Revenue (compared)', money], ['prev_profit', 'Profit (compared)', money]] : [])]} rows={series}>
            {(hidden) => (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={28} />
                  <YAxis {...axisProps} axisLine={false} tickFormatter={compact} width={44} tickCount={5} />
                  <Tooltip content={<ChartTip titleFormat={(t) => series.find((x) => x.name === t)?.full || t} />} cursor={{ stroke: 'var(--a-chart-prev)', strokeDasharray: '3 3' }} />
                  <Area type="monotone" dataKey="revenue" name="Revenue" hide={hidden.has('revenue')} stroke={C.revenue} strokeWidth={2.25} fill="rgba(37,99,235,0.10)" dot={lastDot(series.length, C.revenue)} activeDot={activeDot(C.revenue)} {...draw} />
                  <Line type="monotone" dataKey="profit" name="Profit" hide={hidden.has('profit')} stroke={C.profit} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={activeDot(C.profit)} {...draw} />
                  {cmp && <Line type="monotone" dataKey="prev_revenue" name="Revenue (compared period)" hide={hidden.has('prev_revenue')} stroke={C.prevRevenue} strokeWidth={1.75} strokeDasharray="4 4" dot={false} activeDot={activeDot(C.prevRevenue)} {...draw} />}
                  {cmp && <Line type="monotone" dataKey="prev_profit" name="Profit (compared period)" hide={hidden.has('prev_profit')} stroke={C.prevProfit} strokeWidth={1.5} strokeDasharray="2 3" dot={false} activeDot={activeDot(C.prevProfit)} {...draw} />}
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard title="Orders by status" hint={`${totalOrders} orders placed in the range`} empty={totalOrders ? null : 'No orders in this range.'}
            columns={[['name', 'Status'], ['count', 'Orders'], ['value', 'Value', money]]} rows={statusRows}>
            <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={statusRows} dataKey="count" nameKey="name" innerRadius="55%" outerRadius="85%" paddingAngle={1} stroke="var(--a-card)" {...draw}>
                    {statusRows.map((s) => <Cell key={s.status} fill={STATUS_COLORS[s.status] || 'var(--a-line-strong)'} />)}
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
                    <div className="mt-1 h-3 overflow-hidden rounded-full bg-blue-50"><div className="h-3 rounded-full" style={{ width: `${pct}%`, background: ['var(--a-chart-pale)', 'var(--a-chart-prev)', 'var(--a-chart-mid)', 'var(--a-chart-navy)'][i] }} /></div>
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
                      style={{ background: n ? `rgba(37,99,235,${0.12 + 0.88 * (n / heatMax)})` : 'var(--a-chip)' }} />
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

          <ChartCard title="Visitors vs delivered orders" hint={`Unique visitors per day and DELIVERED orders (${convSrc.manual ? 'website + WhatsApp / manual + recovered' : 'website only'}, by order date). Conversion rate (delivered) over the range (unique visitors over the range): ${rateLabel(conv)}.${data?.conversion?.notDelivered ? ` + ${data.conversion.notDelivered} not delivered yet (not counted).` : ''}`}
            legend={[['visitors', 'Visitors', C.visitors], ['shownOrders', convSrc.manual ? 'Delivered orders (all)' : 'Delivered website orders', C.revenue]]}
            columns={[['full', 'Date'], ['visitors', 'Visitors'], ['shownOrders', 'Delivered orders'], ['conversion', 'Conversion (delivered) %', (v) => (v === null ? '–' : `${v}%`)]]}
            rows={convRows}>
            {(hidden) => (
              <div className="flex h-full flex-col">
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={convRows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={C.grid} vertical={false} />
                      <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={28} />
                      <YAxis {...axisProps} axisLine={false} allowDecimals={false} width={36} tickCount={5} />
                      <Tooltip content={<ChartTip format={(v) => v} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
                      <Bar dataKey="visitors" name="Visitors" hide={hidden.has('visitors')} fill={C.visitors} maxBarSize={14} {...draw} />
                      <Bar dataKey="shownOrders" name="Delivered orders" hide={hidden.has('shownOrders')} fill={C.revenue} maxBarSize={14} {...draw} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {/* conversion % on its own small line (one axis per chart) */}
                <div className="flex items-center gap-2 text-xs text-gray-600"><span className="shrink-0">Conversion (delivered) %</span><Sparkline values={convRows.map((d) => d.conversion || 0)} color={C.profit} label="Conversion (delivered) % per day" /></div>
              </div>
            )}
          </ChartCard>
        </div>
      )}
    </section>
  )
}
