import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Info, Trophy } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { optimizeImg } from '../../lib/image'
import { Delta } from './ChartKit'
import CountUp from './CountUp'
import { Signed } from './BatchInfo'

const PERIODS = [['month', 'This month'], ['last', 'Last month'], ['30d', 'Last 30 days']]

// BEST SELLER (Task 5c): most DELIVERED pieces in the period (Qatar time), tie broken by delivered revenue.
// Profit = the Reports profit of the product in the period (whole batch when bought in the period, Round 17).
// range (Part 1, optional): the page's date range (useDateRange); the card then follows it and hides its own buttons
export default function BestSellerCard({ range = null }) {
  const [period, setPeriod] = useState('month')
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const ask = range ? `/analytics/best-seller?${range.query}` : `/analytics/best-seller?period=${period}`
  useEffect(() => {
    let off = false
    api(ask).then((d) => { if (!off) { setData({ ...d, _ask: ask }); setErr('') } }).catch((e) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [ask])
  const ready = !!data
  const stale = ready && data._ask !== ask
  const top = ready ? data.rows[0] : null
  return (
    <section className={`nx-card transition-opacity duration-200 ease-out motion-reduce:transition-none ${stale ? 'opacity-60' : 'opacity-100'}`} data-best-seller aria-busy={!ready || stale}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <Trophy size={18} className="text-accent" aria-hidden="true" /> Best seller
          <span className="group relative">
            <button type="button" className="grid h-7 w-7 place-items-center rounded-full text-gray-500 hover:bg-gray-100" aria-label="How this is calculated"
              aria-describedby="nx-best-help"><Info size={15} /></button>
            <span id="nx-best-help" role="tooltip"
              className="pointer-events-none absolute start-0 top-full z-10 mt-1 hidden w-[min(18rem,calc(100vw-4rem))] nx-pop p-3 text-xs font-normal text-gray-700 shadow-lg group-focus-within:block group-hover:block">
              Pieces = units of DELIVERED orders in the period (a 2-pack counts 2). Ties: higher delivered revenue.
              Profit = the product's profit in the period, as Reports: delivered revenue − base cost of stock bought in
              the period (the whole batch, unit cost × units purchased) − its ad spend in the period. Add-ons are shown
              apart, not counted as pieces. The all-time batch profit is on the product pages and in Products.
            </span>
          </span>
        </h2>
        {!range && <div className="flex rounded-full border p-0.5 text-xs" role="group" aria-label="Period">
          {PERIODS.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={period === k} onClick={() => setPeriod(k)}
              className={`min-h-8 rounded-full px-3 ${period === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>
          ))}
        </div>}
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {!ready && !err && <div className="grid gap-3 md:grid-cols-[1fr_18rem]"><div className="nx-a-skel h-36 rounded-xl" /><div className="nx-a-skel h-36 rounded-xl" /></div>}
      {ready && !top && <p className="py-6 text-center text-sm text-gray-500">{range ? 'No data for this period: nothing was delivered in these dates.' : `Nothing was delivered in ${data.range.label} yet.`}</p>}
      {ready && top && (
        <div className="grid gap-4 md:grid-cols-[1fr_18rem]">
          <div className="flex min-w-0 gap-4" data-best-top>
            <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-xl bg-gray-100">
              {top.image && <img src={optimizeImg(top.image, 240)} alt="" width={112} height={112} className="h-full w-full object-cover" />}
              <span className="absolute start-1.5 top-1.5 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-white">#1</span>
            </div>
            <div className="min-w-0 flex-1">
              <Link to={`/admin/products?q=${encodeURIComponent(top.name?.en || '')}`} className="line-clamp-2 font-bold hover:underline">{top.name?.en}</Link>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-3 [&_b]:whitespace-nowrap">
                <div><div className="text-xs text-gray-500">Pieces sold</div><b className="text-lg"><CountUp value={top.units} /></b></div>
                <div><div className="text-xs text-gray-500">Revenue (delivered)</div><b><CountUp value={top.revenue} format={money} /></b></div>
                <div><div className="text-xs text-gray-500" title={top.boughtInPeriod ? 'Includes the full cost of stock bought in this period' : undefined}>Profit in the period</div><b><Signed value={top.profit} /></b></div>
              </div>
              {/* Part 2: the pieces split by the option saved on the orders ("Red 12, Blue 8") */}
              {top.variants?.length > 1 && <div className="mt-1 text-xs text-gray-600 [overflow-wrap:anywhere]" data-best-variants>{top.variants.map((v) => `${v.name} ${v.units}`).join(', ')}</div>}
              {top.addonRevenue > 0 && <div className="mt-1 text-xs text-gray-500">+ {money(top.addonRevenue)} add-ons (not counted as pieces)</div>}
              <div className="mt-2">
                <div className="flex justify-between text-xs text-gray-500"><span>Share of the delivered revenue of {data.range.label}</span><b className="text-ink">{top.share}%</b></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-blue-50" role="img" aria-label={`${top.share}% of the delivered revenue`}>
                  <div className="h-2 origin-left rounded-full bg-accent" style={{ width: `${Math.min(100, top.share)}%` }} />
                </div>
              </div>
              <Delta now={top.revenue} before={range && !range.prev ? undefined : top.prevRevenue} prevLabel={data.range.prevLabel} format={money} />
            </div>
          </div>
          <ol className="divide-y rounded-xl border text-sm" aria-label="Top 3">
            {data.rows.map((r) => (
              <li key={r.id} className="flex items-center gap-2 px-3 py-2">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-gray-100 text-xs font-bold">{r.rank}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{r.name?.en}</span>
                <span className="text-end text-xs leading-tight"><b>{r.units}</b> pcs<br />{money(r.revenue)}</span>
                <span className="w-20 text-end text-xs font-semibold"><Signed value={r.profit} /></span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  )
}
