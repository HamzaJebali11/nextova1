import { useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { Delta } from '../components/ChartKit'
import { RangeHeader } from '../components/DateRange'
import { useDateRange } from '../useDateRange'
import { bucketize, qToday } from '../dateRange'
import { LiveNowCard } from '../components/LiveNow'
import ConversionCard from '../components/ConversionCard'
import { useFirstDraw } from '../lib/motion'

// Part 1: the shared date range (visits by visit day, orders by order date); the old 7 / 30 / 90 days are presets
const BASIS = 'visits by visit day, orders by order date'
const NOTE = 'A visitor counts on the day of the visit (one visitor a day). Website orders count on the day they were PLACED; their revenue = the ones delivered.'
const C = { visitors: 'var(--a-ink)', orders: 'var(--a-text-2b)', grid: 'var(--a-grid-warm)', axis: 'var(--a-axis)' }
const axisProps = { tick: { fontSize: 11, fill: C.axis }, tickLine: false, axisLine: { stroke: C.grid } }

const rate = (v) => (v === null || v === undefined ? '–' : `${v}%`)

function Tip({ active, payload, label: title }) {
  if (!active || !payload?.length) return null
  return (
    <div className="nx-pop px-3 py-2 text-xs">
      <div className="font-semibold">{title}</div>
      {payload.map((p) => <div key={p.dataKey}>{p.name}: <b>{p.value}</b></div>)}
    </div>
  )
}

function DayChart({ title, rows, dataKey, name, color, cmp }) {
  const draw = useFirstDraw(rows?.length > 0)
  return (
    <section className="nx-card">
      <h2 className="font-semibold">{title}</h2>
      {cmp && <p className="text-xs text-gray-500"><span aria-hidden="true" className="me-1 inline-block h-2.5 w-1 rounded-sm bg-a-prev align-middle" />thin bar = the compared period, same day number</p>}
      <div className="mt-2 h-52">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="name" {...axisProps} interval="preserveStartEnd" minTickGap={24} />
            <YAxis {...axisProps} axisLine={false} allowDecimals={false} width={32} />
            <Tooltip content={<Tip />} cursor={{ fill: 'rgba(0,0,0,0.05)' }} />
            <Bar dataKey={dataKey} name={name} fill={color} radius={[4, 4, 0, 0]} maxBarSize={18} {...draw} />
            {cmp && <Bar dataKey={`prev_${dataKey}`} name={`${name} (compared period)`} fill="var(--a-prev)" radius={[2, 2, 0, 0]} maxBarSize={4} {...draw} />}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}

export default function Visitors() {
  const r = useDateRange('visitors', { defaultPreset: 'last30', since: ['visits'] })
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api(`/stats/visitors?${r.query}`)
      .then((d) => { if (!cancelled) { setData({ ...d, forQuery: r.query }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [r.query])

  const ready = data && data.forQuery === r.query
  const t = ready ? data.totals : null
  const pt = ready && data.previous ? data.previous.totals : null
  const cmp = !!pt
  const rows = ready ? bucketize(data.series, data.range.from, data.range.to, ['visitors', 'pageViews', 'orders'], { prevRows: data.previous?.series, prevFrom: data.range.prev?.from }) : []
  const empty = ready && !t.range && !t.orders
  const endIsToday = ready && data.range.to === qToday()
  const maxSource = ready ? Math.max(1, ...data.sources.map((s) => s.visitors)) : 1
  const maxProduct = ready ? Math.max(1, ...data.products.map((p) => p.visitors)) : 1
  const deviceTotal = ready ? data.devices.reduce((s, d) => s + d.visitors, 0) : 0

  return (
    <div className="space-y-6">
      <RangeHeader title="Visitors" subtitle="Who visits, where they come from, and how many order." r={r} basis={BASIS} note={NOTE} quick={['last7', 'last30', 'month']} />

      <LiveNowCard />

      {error && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</div>}
      {!ready && !error && (
        <div className="animate-pulse space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-2xl bg-gray-200" />)}</div>
          <div className="h-64 rounded-2xl bg-gray-200" />
        </div>
      )}

      {empty && <p className="nx-card p-6 text-center text-sm text-gray-500" data-no-data>No data for this period: no visits and no website orders in these dates.</p>}
      {ready && !empty && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {[
              ['Visitors', t.range, endIsToday ? `today ${t.today} · yesterday ${t.yesterday} · 7 days ${t.last7}` : `last day of the range ${t.today} · the day before ${t.yesterday} · its last 7 days ${t.last7}`, 'range'],
              ['Page views', t.pageViews, t.range ? `${Math.round((t.pageViews / t.range) * 10) / 10} per visitor` : '', 'pageViews'],
              ['Website orders', t.orders, 'placed in the range', 'orders'],
            ].map(([name, value, hint, k]) => (
              <div key={name} className="nx-card">
                <div className="text-xs font-medium text-gray-500">{name}</div>
                <div className="mt-1 text-2xl font-extrabold">{value}</div>
                {cmp && <Delta now={t[k]} before={pt[k] ?? null} format={k === 'conversion' ? (v) => `${v} pts` : (v) => v} prevLabel="the compared period" />}
                <div className="text-[11px] text-gray-500">{hint}</div>
              </div>
            ))}
          </div>

          {/* the conversion rate (delivered): the same number and switch as every screen (delivered orders ÷ unique visitors) */}
          <ConversionCard r={r} />

          <div className="grid gap-4 lg:grid-cols-2">
            <DayChart title={`Visitors per ${r.granularity === 'day' ? 'day' : r.granularity === 'week' ? 'week' : 'month'}`} rows={rows} dataKey="visitors" name="Visitors" color={C.visitors} cmp={cmp} />
            <DayChart title={`Website orders per ${r.granularity === 'day' ? 'day' : r.granularity === 'week' ? 'week' : 'month'}`} rows={rows} dataKey="orders" name="Orders" color={C.orders} cmp={cmp} />
          </div>

          <section className="nx-card">
            <h2 className="mb-1 font-semibold">Sources and conversion</h2>
            <p className="mb-3 text-xs text-gray-500">Visitors per source, the website orders that came from it, and its conversion rate (delivered) = delivered website orders ÷ visitors (WhatsApp / manual orders have no visit source, see the conversion rate above).</p>
            {data.sources.length === 0 && <p className="text-sm text-gray-500">No data yet.</p>}
            {data.sources.length > 0 && (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[36rem] text-sm">
                  <thead>
                    <tr className="border-b text-xs text-gray-500">
                      <th className="py-2 text-start">Source</th>
                      <th className="text-start">Visitors</th>
                      <th className="text-end">Orders</th>
                      <th className="text-end">Delivered</th>
                      <th className="text-end">Revenue (delivered)</th>
                      <th className="text-end" title="Delivered orders divided by visitors">Conversion (delivered)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.map((s) => (
                      <tr key={s.name} className="border-b last:border-0">
                        <td className="max-w-[14rem] truncate py-2 font-medium" title={s.name}>{s.name}</td>
                        <td className="w-1/3 py-2 pe-4">
                          <div className="flex items-center gap-2">
                            <div className="h-2 flex-1 rounded-full bg-gray-100">
                              <div className="h-2 rounded-full" style={{ width: `${(s.visitors / maxSource) * 100}%`, background: C.visitors }} />
                            </div>
                            <span className="w-10 text-end">{s.visitors}</span>
                          </div>
                        </td>
                        <td className="text-end">{s.orders}</td>
                        <td className="text-end">{s.delivered ?? '–'}</td>
                        <td className="text-end">{money(s.revenue)}</td>
                        <td className="text-end font-semibold">{rate(s.conversion)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="nx-card">
              <h2 className="mb-3 font-semibold">Phone or computer</h2>
              {deviceTotal === 0 && <p className="text-sm text-gray-500">No data yet.</p>}
              <ul className="space-y-3 text-sm">
                {data.devices.map((d) => {
                  const share = deviceTotal ? Math.round((d.visitors / deviceTotal) * 100) : 0
                  return (
                    <li key={d.name}>
                      <div className="mb-1 flex justify-between"><span className="capitalize">{d.name}</span><b>{share}% · {d.visitors}</b></div>
                      <div className="h-2 rounded-full bg-gray-100"><div className="h-2 rounded-full" style={{ width: `${share}%`, background: C.visitors }} /></div>
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="nx-card">
              <h2 className="mb-3 font-semibold">Most viewed products</h2>
              {data.products.length === 0 && <p className="text-sm text-gray-500">No data yet.</p>}
              <ul className="space-y-3 text-sm">
                {data.products.map((p) => (
                  <li key={p.slug}>
                    <div className="mb-1 flex justify-between gap-3"><span className="truncate">{p.name}</span><b>{p.visitors}</b></div>
                    <div className="h-2 rounded-full bg-gray-100"><div className="h-2 rounded-full" style={{ width: `${(p.visitors / maxProduct) * 100}%`, background: C.visitors }} /></div>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <p className="text-xs text-gray-500">
            Counts unique browsers per day, so one person on two phones counts twice. Your own visits while logged in and known bots
            are left out, and ad blockers can hide a few visits. Orders placed before ad tracking was added show as “unknown”.
          </p>
        </>
      )}
    </div>
  )
}
