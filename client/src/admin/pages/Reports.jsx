import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Download, Info, Mail } from 'lucide-react'
import { api } from '../../lib/api'
import { downloadFile } from '../../lib/download'
import PiecesByVariant from '../components/PiecesByVariant'
import ConversionCard from '../components/ConversionCard'
import { money, reasonLabel } from '../../lib/constants'
import { Toolbar } from '../components/ListKit'
import { RangeHeader } from '../components/DateRange'
import { useDateRange, rangeLabelText } from '../useDateRange'
import { bucketize, daysIn, rangeText } from '../dateRange'
import BatchSection from '../components/BatchSection'
import AreaReport from '../components/AreaReport'
import { btn } from '../components/listStyles'
import { useBatchTrackers, sortByTracker } from '../lib/useBatch'
import { PerPieceCell, RecoveredCell, SortTh } from '../components/BatchCells'
import ProfitDetails, { ProfitZeroNote } from '../components/ProfitDetails'
import { PROFIT_TIP } from '../lib/profitText'
import { useAdminLang } from '../lib/adminLang'

// Qatar calendar helpers
const qToday = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)
const addDays = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const fmtK = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const pctOf = (a, b) => (b ? Math.round(((a - b) / Math.abs(b)) * 1000) / 10 : null)
const pctTxt = (v) => (v === null || v === undefined ? 'n/a' : `${v > 0 ? '+' : ''}${v}%`)

// change versus the compared period: blue = better, red = worse, grey = equal (costs and failures: lower is better).
// v = % (null = n/a: the compared value was 0), prev = the compared value (already formatted). Compare off: nothing.
function Change({ v, goodWhenUp = true, prev, on }) {
  if (!on) return null
  const good = v === null || v === undefined || v === 0 ? null : (v > 0) === goodWhenUp
  const arrow = v > 0 ? '↑' : v < 0 ? '↓' : v === 0 ? '=' : ''
  return <span className={`text-xs font-semibold ${good === null ? 'text-gray-500' : good ? 'text-a-mint-text' : 'text-red-700'}`} data-delta={good === null ? 'no change' : good ? 'better' : 'worse'}>{arrow} {pctTxt(v)} <span className="font-normal text-gray-500">vs {prev}</span></span>
}

function Kpi({ label, value, change, goodWhenUp, strong, prev, on, note = '', tip = '', extra = null }) {
  return (
    <div className={`nx-card ${strong ? 'nx-card-hero' : ''}`} data-hero={strong || undefined}>
      <div className="text-xs text-gray-500" title={tip || note || undefined} data-kpi-title>{label}</div>
      {note && <div className="text-[11px] leading-snug opacity-80" data-kpi-note>{note}</div>}
      <div className={`mt-0.5 text-xl font-extrabold ${strong && typeof value === 'string' && value.includes('-') ? 'text-red-700' : ''}`}>{value}</div>
      <Change v={change} goodWhenUp={goodWhenUp} prev={prev} on={on} />
      {extra}
    </div>
  )
}

// profit per day: one series, bars from a zero line (negative days go below it); hover shows the numbers
function ProfitChart({ days, cmp }) {
  const [hover, setHover] = useState(null)
  const W = 640
  const H = 180
  const pad = { t: 10, b: 22, l: 8, r: 8 }
  const all = days.flatMap((d) => (cmp ? [d.profit, d.prev_profit] : [d.profit]))
  const max = Math.max(1, ...all)
  const min = Math.min(0, ...all)
  const span = max - min || 1
  const y = (v) => pad.t + ((max - v) / span) * (H - pad.t - pad.b)
  const slot = (W - pad.l - pad.r) / days.length
  const bw = Math.max(2, Math.min(28, slot - (cmp ? 7 : 2)))
  const zero = y(0)
  const h = hover !== null ? days[hover] : null
  return (
    <div className="relative">
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-48 w-full min-w-[30rem]" role="img" aria-label="Profit per step of the range">
          {[max, max / 2].filter((v) => v > 0).map((v) => <line key={v} x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--a-line-soft)" strokeWidth="1" />)}
          <line x1={pad.l} x2={W - pad.r} y1={zero} y2={zero} stroke="var(--a-line-strong)" strokeWidth="1" />
          {days.map((d, i) => {
            const x = pad.l + i * slot + (slot - bw) / 2
            const top = Math.min(y(d.profit), zero)
            const hh = Math.max(1, Math.abs(y(d.profit) - zero))
            return (
              <g key={d.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={pad.l + i * slot} y={pad.t} width={slot} height={H - pad.t - pad.b} fill="transparent" />
                <rect x={x} y={top} width={bw} height={hh} rx={Math.min(4, bw / 2)}
                  fill={d.profit < 0 ? 'var(--a-chart-red)' : hover === i ? 'var(--a-chart-navy)' : 'var(--a-chart-blue)'} opacity={hover === null || hover === i ? 1 : 0.55} />
                {cmp && (
                  <rect x={x + bw + 1} y={Math.min(y(d.prev_profit), zero)} width={Math.max(2, Math.min(4, bw / 4))} height={Math.max(1, Math.abs(y(d.prev_profit) - zero))}
                    rx={1} fill="var(--a-prev)" data-prev-bar />
                )}
                {(days.length <= 10 || i % Math.ceil(days.length / 8) === 0) && (
                  <text x={pad.l + i * slot + slot / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--a-axis)">{d.name}</text>
                )}
              </g>
            )
          })}
        </svg>
      </div>
      {h && (
        <div className="pointer-events-none absolute end-2 top-2 nx-pop p-2.5 text-xs">
          <b>{h.full}</b>
          <div>Profit: <b>{money(h.profit)}</b>{cmp && <span className="text-gray-600"> · compared: {money(h.prev_profit)}</span>}</div>
          <div className="text-gray-600">Revenue {money(h.revenue)} · cost {money(h.baseCost)} · delivery {money(h.delivery)} · ads {money(h.adSpend)}</div>
          <div className="text-gray-600">{h.delivered} delivered · {h.failed} failed</div>
        </div>
      )}
      <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-gray-600">
        <span className="flex items-center gap-1"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-a-action" /> Profit</span>
        <span className="flex items-center gap-1"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-a-danger" /> Loss (below the line)</span>
        {cmp && <span className="flex items-center gap-1"><span aria-hidden="true" className="h-2.5 w-1 rounded-sm bg-a-prev" /> Compared period (thin bar)</span>}
      </p>
    </div>
  )
}

const PROFIT_BASIS = 'by delivery date'
function ProfitTab({ r }) {
  const [data, setData] = useState(null)
  const lang = useAdminLang()
  const trackers = useBatchTrackers() // Round 16: the batch tracker columns (all time, not money of this period)
  const [sort, setSort] = useState(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    api(`/reports/profit?${r.query}`)
      .then((x) => { if (!cancelled) { setData({ ...x, _q: r.query }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [r.query])

  const loading = !data
  const stale = !!data && data._q !== r.query // the last report stays, dimmed, until the new range arrives
  const rep = data
  // the arrows move the whole range by its own length (a week stays a week); never past today
  const move = (dir) => {
    const n = daysIn(r.from, r.to)
    const to = addDays(r.to, dir * n)
    r.set({ preset: 'custom', from: addDays(r.from, dir * n), to: to > qToday() ? qToday() : to })
  }
  const isCurrent = r.to >= qToday()
  const T = rep?.totals
  const C = rep?.change || {}
  const on = !!rep?.previous
  const P = rep?.previous?.totals || {}
  const pv = (k, fmt = (v) => v) => (on ? fmt(P[k]) : '')
  // a period with only a purchase (a real cost, no order) is not empty: its loss is shown; so is one with only test entries (profit 0 + Details)
  const empty = T && !T.placed && !T.delivered && !T.failed && !T.adSpend && !T.baseCost && !T.excluded
  const days = rep ? bucketize(rep.days, rep.period.from, rep.period.to, ['revenue', 'baseCost', 'delivery', 'adSpend', 'profit', 'delivered', 'failed'], { prevRows: rep.previous?.days, prevFrom: rep.previous?.period.from }) : []
  const prevProduct = new Map((rep?.previous?.products || []).map((p) => [p.id, p]))
  const label = rangeLabelText(r, PROFIT_BASIS)
  const file = `profit-${r.from}_to_${r.to}${r.prev ? `-vs-${r.prev.from}_to_${r.prev.to}` : ''}.xlsx`

  async function send() {
    setBusy(true)
    setMsg('')
    try {
      const x = await api('/reports/profit/send', { method: 'POST', body: { from: r.from, to: r.to, ...(r.compare !== 'none' ? { compare: r.compare } : {}) } })
      setMsg(x.sent ? 'Report sent ✓' : `Not sent: ${x.reason}`)
    } catch (e) {
      setMsg(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <Toolbar>
        <div className="flex items-center gap-1">
          <button onClick={() => move(-1)} aria-label="Previous range of the same length" className="grid h-10 w-10 place-items-center rounded-lg border bg-a-card hover:bg-gray-100"><ChevronLeft size={18} /></button>
          <span className="min-w-[13rem] text-center text-sm font-semibold">{rangeText(r.from, r.to)}</span>
          <button onClick={() => move(1)} aria-label="Next range of the same length" disabled={isCurrent} className="grid h-10 w-10 place-items-center rounded-lg border bg-a-card hover:bg-gray-100 disabled:opacity-40"><ChevronRight size={18} /></button>
        </div>
        <div className="flex flex-wrap gap-2 md:ms-auto">
          <button onClick={() => downloadFile(`/reports/profit.xlsx?${r.query}`, file).catch((e) => setMsg(e.message))} className={btn.dark} title={`File: ${file}. First row: ${label}`}><Download size={15} /> Export to Excel</button>
          <button onClick={send} disabled={busy} className={btn.ghost}><Mail size={15} /> {busy ? 'Sending…' : 'Send me this report now'}</button>
        </div>
      </Toolbar>
      {msg && <p className="mb-3 text-sm text-gray-600" role="status">{msg}</p>}
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading && !error && <div className="grid animate-pulse grid-cols-2 gap-4 md:grid-cols-4">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <div key={i} className="h-24 rounded-2xl bg-gray-200" />)}</div>}
      {!loading && empty && <p className="nx-card p-6 text-center text-sm text-gray-500" data-no-data>No data for this period: no orders placed, delivered or failed and no ad spend in these dates.</p>}
      {!loading && T && !empty && (
        <div className={`transition-opacity duration-200 ease-out motion-reduce:transition-none ${stale ? 'opacity-50' : 'opacity-100'}`} aria-busy={stale}>
          <h2 className="mb-2 font-semibold">Cash view: money of this period <span className="text-xs font-normal text-gray-500">(orders delivered in the period, costs and ad spend of the period)</span></h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Kpi label="Orders placed" value={T.placed} change={C.placed} on={on} prev={pv('placed')} />
            <Kpi label="Delivered" value={T.delivered} change={C.delivered} on={on} prev={pv('delivered')} />
            <Kpi label="Failed" value={T.failed} change={C.failed} on={on} prev={pv('failed')} goodWhenUp={false} />
            <Kpi label="Delivery rate" value={T.deliveryRate === null ? '–' : `${T.deliveryRate}%`} change={C.deliveryRate} on={on} prev={on ? (P.deliveryRate === null ? '–' : `${P.deliveryRate}%`) : ''} />
            <Kpi label="Revenue (delivered orders only)" value={money(T.revenue)} change={C.revenue} on={on} prev={pv('revenue', money)} />
            <Kpi label="Base cost of stock bought" value={money(T.baseCost)} change={C.baseCost} on={on} prev={pv('baseCost', money)} goodWhenUp={false} />
            <Kpi label="Delivery costs" value={money(T.deliveryCost)} change={C.deliveryCost} on={on} prev={pv('deliveryCost', money)} goodWhenUp={false} />
            <Kpi label="Ad spend" value={money(T.adSpend)} change={C.adSpend} on={on} prev={pv('adSpend', money)} goodWhenUp={false} />
          </div>
          <div className="mt-3 grid gap-4 md:grid-cols-[1fr_2fr]">
            <Kpi label="Net profit" value={money(T.net)} change={C.net} on={on} prev={pv('net', money)} strong
              note={T.purchases > 0 ? 'Includes the full cost of stock bought in this period' : ''} tip={PROFIT_TIP[lang]}
              extra={<><ProfitZeroNote revenue={T.revenue} costs={T.baseCost + T.deliveryCost + T.adSpend} /><ProfitDetails query={rep._q} light /></>} />
            <div className="flex gap-2 rounded-2xl border bg-gray-50 p-4 text-xs text-gray-600">
              <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p>
                <b>Net profit = revenue of delivered orders − base cost of the stock bought in the period − delivery costs − ad spend.</b>{' '}
                Revenue is the order total (delivery fee charged to the customer included). Base cost = unit cost × units PURCHASED of each batch bought in these days (on its purchase date; not filled in: the day the product was added), the whole batch: a piece still in stock was already paid for. A period without a purchase has no base cost. Paid add-ons: their cost saved on the order.
                Delivery costs = {money(rep.settings.deliveryCostPerOrder)} per delivered order + {money(rep.settings.failedDeliveryCost)} per failed delivery (Settings › Reports). Ad spend = Ads &amp; costs entries for these days (an entry covering several days is spread by day).
                This cash view differs from the product "real cost" (which spreads ads over all units): ads are counted once here, never twice.
              </p>
            </div>
          </div>

          <section className="nx-card mt-6">
            <h2 className="mb-2 font-semibold">Profit per {r.granularity === 'day' ? 'day' : r.granularity === 'week' ? 'week (7-day blocks)' : 'month'}</h2>
            <ProfitChart days={days} cmp={on} />
          </section>

          {(rep.best || rep.worst) && (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {rep.best && <div className="nx-card"><div className="text-xs text-gray-500">Best product of the period</div><div className="font-bold">{rep.best.name}</div><div className="text-sm">{money(rep.best.profit)} profit · {rep.best.units} units</div></div>}
              {rep.worst && <div className="nx-card"><div className="text-xs text-gray-500">Weakest product of the period</div><div className="font-bold">{rep.worst.name}</div><div className="text-sm">{money(rep.worst.profit)} profit · {rep.worst.units} units</div></div>}
            </div>
          )}

          <section className="nx-card p-0 mt-4 overflow-x-auto">
            <table className="w-full min-w-[60rem] text-sm">
              <thead><tr className="border-b text-xs text-gray-500">
                <th className="p-3 text-start">Product</th><th className="p-3 text-end">Units delivered</th><th className="p-3 text-end">Revenue</th>
                <th className="p-3 text-end" title="The whole batch (unit cost × units purchased) when it was bought in these days, else 0">Base cost</th><th className="p-3 text-end">Ad spend</th><th className="p-3 text-end">Profit</th>{on && <th className="p-3 text-end">vs previous</th>}<th className="p-3 text-end">Failed rate</th>
                <SortTh k="recovered" sort={sort} setSort={setSort} className="p-3 text-end" /><SortTh k="perPiece" sort={sort} setSort={setSort} className="p-3 text-end" />
              </tr></thead>
              <tbody className="divide-y">
                {sortByTracker(rep.products, sort, trackers).map((p) => (
                  <tr key={p.id}>
                    <td className="p-3">{p.name}</td><td className="p-3 text-end">{p.units}</td><td className="p-3 text-end">{money(p.revenue)}</td>
                    <td className="p-3 text-end">{money(p.baseCost)}{p.hasPurchase && <div className="text-[11px] text-gray-500" title="Includes the full cost of stock bought in this period" data-bought-on>{p.batch.units} bought {p.batch.purchasedOn}</div>}</td><td className="p-3 text-end">{money(p.adSpend)}</td>
                    <td className={`p-3 text-end font-semibold ${p.profit < 0 ? 'text-red-700' : ''}`}>{money(p.profit)}</td>
                    {on && <td className="p-3 text-end text-xs text-gray-600">{prevProduct.has(p.id) ? `${money(prevProduct.get(p.id).profit)} (${pctTxt(pctOf(p.profit, prevProduct.get(p.id).profit))})` : 'n/a'}</td>}
                    <td className="p-3 text-end">{p.deliveredOrders + p.failedOrders ? `${p.failedRate}%` : '–'}</td>
                    <RecoveredCell tr={trackers ? trackers.get(p.id) || { status: 'no-purchase' } : null} className="p-3 text-end" />
                    <PerPieceCell tr={trackers ? trackers.get(p.id) || { status: 'no-purchase' } : null} className="p-3 text-end" />
                  </tr>
                ))}
                {T.adUnassigned > 0 && (
                  <tr className="text-gray-600"><td className="p-3">Ad spend not assigned to a product</td><td /><td /><td /><td className="p-3 text-end">{money(T.adUnassigned)}</td><td className="p-3 text-end">{money(-T.adUnassigned)}</td>{on && <td />}<td /><td /><td /></tr>
                )}
                {rep.products.length === 0 && <tr><td colSpan={on ? 10 : 9} className="p-6 text-center text-gray-500">No delivered or failed orders in this period.</td></tr>}
              </tbody>
            </table>
            <p className="p-3 text-[11px] text-gray-500">Product profit = revenue − base cost − ad spend for that product (delivery costs are counted only in the total above). Failed rate = failed / (delivered + failed) orders with this product, by the day they were delivered or failed.</p>
          </section>

          {/* conversion rate of the same dates (by ORDER date; also on the Summary sheet of "Export to Excel") */}
          <div className="mt-4"><ConversionCard r={r} /></div>

          {/* Part 2: pieces sold by variant, the same dates (also a sheet of "Export to Excel") */}
          <div className="mt-4"><PiecesByVariant range={r} /></div>

          {/* a separate view: the whole batch of each product, all time (not money of this period) */}
          {rep.batch && <div className="mt-8"><BatchSection data={rep.batch} /></div>}
        </div>
      )}
    </div>
  )
}

function BreakdownTable({ title, rows, empty = 'No data' }) {
  const list = rows.filter((r) => r.failed > 0 || r.delivered > 0).slice(0, 12)
  return (
    <section className="nx-card">
      <h3 className="mb-2 font-semibold">{title}</h3>
      {list.length === 0 ? <p className="text-sm text-gray-500">{empty}</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-gray-500"><th className="py-1 text-start">Name</th><th className="py-1 text-end">Delivered</th><th className="py-1 text-end">Failed</th><th className="py-1 text-end">Rate</th></tr></thead>
          <tbody className="divide-y">
            {list.map((r) => (
              <tr key={r.key || r.label}>
                <td className="max-w-[14rem] truncate py-1.5" title={r.label}>{r.label}</td>
                <td className="py-1.5 text-end">{r.delivered}</td>
                <td className={`py-1.5 text-end ${r.failed ? 'font-semibold' : ''}`}>{r.failed}</td>
                <td className={`py-1.5 text-end ${r.rate !== null && r.rate < 80 ? 'text-red-700' : ''}`}>{r.rate === null ? '–' : `${r.rate}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function DeliveryTab({ r }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    api(`/reports/delivery?${r.query}`)
      .then((x) => { if (!cancelled) { setD({ ...x, _q: r.query }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [r.query])
  const loading = !d || d._q !== r.query
  const T = d?.totals
  const PT = d?.previous?.totals
  const maxReason = Math.max(1, ...(d?.byReason || []).map((x) => x.failed))
  const delta = (k, goodWhenUp = true) => PT && <Change on v={pctOf(T[k], PT[k])} goodWhenUp={goodWhenUp} prev={PT[k] ?? '–'} />
  return (
    <div>
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading && !error && <div className="h-40 animate-pulse rounded-2xl bg-gray-200" />}
      {!loading && T && !T.placed && <p className="nx-card p-6 text-center text-sm text-gray-500" data-no-data>No data for this period: no orders were placed in these dates.</p>}
      {!loading && T && T.placed > 0 && (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
            {[['Orders placed', T.placed, 'placed'], ['Delivered', T.delivered, 'delivered'], ['Failed', T.failed, 'failed', false], ['Still open / cancelled', `${T.open} / ${T.cancelled}`]].map(([l, v, k, up]) => (
              <div key={l} className="nx-card"><div className="text-xs text-gray-500">{l}</div><div className="text-xl font-extrabold">{v}</div>{k && delta(k, up !== false)}</div>
            ))}
            <div className="nx-card col-span-2 md:col-span-1">
              <div className="text-xs text-gray-500">Delivery rate</div>
              <div className={`text-xl font-extrabold ${T.deliveryRate !== null && T.deliveryRate < 80 ? 'text-red-700' : ''}`}>{T.deliveryRate === null ? '–' : `${T.deliveryRate}%`}</div>
              {delta('deliveryRate')}
              <div className="text-xs text-gray-500">Planner default: 80%{T.deliveryRate !== null ? ` (${T.deliveryRate >= 80 ? '+' : ''}${Math.round((T.deliveryRate - 80) * 10) / 10} pts)` : ''}</div>
            </div>
          </div>
          <p className="mt-2 text-xs text-gray-500">Orders placed between these dates. Delivery rate = delivered / (delivered + failed); open and cancelled orders are not counted.</p>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="nx-card">
              <h3 className="mb-2 font-semibold">Failed orders by reason</h3>
              {T.failed === 0 ? <p className="text-sm text-gray-500">No failed orders in this period.</p> : (
                <ul className="space-y-2 text-sm">
                  {d.byReason.filter((r) => r.failed > 0).map((r) => (
                    <li key={r.key}>
                      <div className="flex justify-between"><span>{r.key === 'none' ? 'No reason saved (older orders)' : reasonLabel(r.key)}</span><b>{r.failed}</b></div>
                      <div className="mt-1 h-2 rounded-full bg-a-line-soft"><div className="h-2 rounded-full bg-a-action" style={{ width: `${(r.failed / maxReason) * 100}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="nx-card">
              <h3 className="mb-2 font-semibold">By day (orders placed)</h3>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-a-card"><tr className="text-xs text-gray-500"><th className="py-1 text-start">Day</th><th className="py-1 text-end">Placed</th><th className="py-1 text-end">Delivered</th><th className="py-1 text-end">Failed</th></tr></thead>
                  <tbody className="divide-y">
                    {[...d.byDay].reverse().filter((x) => x.placed).map((x) => (
                      <tr key={x.day}><td className="py-1">{fmtK(x.day)}</td><td className="py-1 text-end">{x.placed}</td><td className="py-1 text-end">{x.delivered}</td><td className={`py-1 text-end ${x.failed ? 'font-semibold' : ''}`}>{x.failed}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <BreakdownTable title="By zone" rows={d.byZone} />
            <BreakdownTable title="By product" rows={d.byProduct} />
            <BreakdownTable title="By campaign" rows={d.byCampaign} />
            <BreakdownTable title="By ad" rows={d.byAd} />
            <BreakdownTable title="By ad angle" rows={d.byAngle} />
          </div>
        </>
      )}
    </div>
  )
}

const NOTE_PROFIT = 'Profit tab: revenue, costs and profit count an order on the day it was DELIVERED (a failed one on the day it failed); "Orders placed" counts it on the day it was PLACED; ad spend by the days of each entry.'
const NOTE_DELIVERY = 'Delivery tab: orders PLACED in the range (by order date), and what happened to them.'

export default function Reports() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'delivery' ? 'delivery' : 'profit'
  // one range for both tabs (kept in the URL when you switch tabs); default = this week, as the old Week button
  const r = useDateRange('reports', { defaultPreset: 'week' })
  const switchTab = (k) => setParams((p) => { const q = new URLSearchParams(p); if (k === 'profit') q.delete('tab'); else q.set('tab', k); return q }, { replace: true })
  return (
    <div className="space-y-4">
      <RangeHeader title="Reports" subtitle="Qatar time. Weeks run Saturday to Friday." r={r}
        basis={tab === 'profit' ? PROFIT_BASIS : 'by order date'} note={tab === 'profit' ? NOTE_PROFIT : NOTE_DELIVERY} />
      <div className="flex gap-1 border-b" role="tablist">
        {[['profit', 'Profit'], ['delivery', 'Delivery performance']].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => switchTab(k)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? 'border-ink text-ink' : 'border-transparent text-gray-500 hover:text-ink'}`}>{l}</button>
        ))}
      </div>
      {tab === 'profit' ? <ProfitTab r={r} /> : <><DeliveryTab r={r} /><AreaReport r={r} /></>}
    </div>
  )
}
