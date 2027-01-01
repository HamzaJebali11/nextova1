import { Link } from 'react-router-dom'
import { useLive } from '../useLive'
import { optimizeImg } from '../../lib/image'
import CountUp from './CountUp'

// Live visitors (Step 42): the sidebar dot + number, the dashboard chip and the Visitors page card.
// "Live" = anonymous visitors whose heartbeat arrived in the last 5 minutes. No personal data.

// mint dot with a soft ping (the only endless admin animation; paused while the tab is hidden) when someone is on
// the site, grey when nobody is
export function LiveDot({ className = '' }) {
  const live = useLive()
  const n = live?.total || 0
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`} title={`${n} live now`} aria-label={`${n} visitors live now`}>
      <span className="relative flex h-2.5 w-2.5">
        {n > 0 && <span className="nx-ping" aria-hidden="true" data-live-ping />}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${n > 0 ? 'bg-a-mint' : 'bg-gray-300'}`} />
      </span>
      {n > 0 && <CountUp value={n} className="text-xs font-semibold tabular-nums" />}
    </span>
  )
}

// small chip for the dashboard header
export function LiveChip() {
  const live = useLive()
  return (
    <Link to="/admin/visitors" className="inline-flex items-center gap-2 rounded-full border bg-a-card px-3 py-1.5 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50">
      <LiveDot /> Live: {live ? <CountUp value={live.total} className="font-bold tabular-nums" /> : <span className="font-bold">–</span>}
    </Link>
  )
}

const BLUE = 'var(--a-chart-blue)' // the admin chart colour
const PAGES = [
  ['Browsing', (p) => p.home + p.shop + p.category + p.other],
  ['On product pages', (p) => p.product],
  ['In cart', (p) => p.cart],
  ['At checkout', (p) => p.checkout + p.confirmation],
]

function Bars({ rows, total }) {
  return (
    <ul className="space-y-2">
      {rows.map(([label, n]) => (
        <li key={label} className="text-sm">
          <div className="flex justify-between"><span className="text-gray-600">{label}</span><span className="font-semibold tabular-nums">{n}</span></div>
          <div className="mt-1 h-2 rounded-full bg-gray-100">
            <div className="h-2 rounded-full" style={{ width: `${total ? (n / total) * 100 : 0}%`, background: BLUE }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

// "Live now" card at the top of the Visitors page
export function LiveNowCard() {
  const live = useLive()
  const total = live?.total || 0
  // "Now viewing" comes from the same answer as "By page" (one query on the server): its counts add up to
  // "On product pages". Older server answers only had "top".
  const viewing = live?.viewing || (live?.top || []).map((t) => ({ ...t, key: t.id, name: t.name?.en }))
  const onProducts = live?.byPage?.product || 0
  return (
    <section className="nx-card" aria-label="Live now">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[12rem_1fr_1fr_1.4fr]">
        <div className="nx-card-hero rounded-2xl p-4" data-hero>
          <div className="flex items-center gap-2 text-sm font-semibold text-gray-600"><LiveDot /> Live now</div>
          <div className="mt-2 text-5xl font-extrabold tabular-nums">{live ? total : '–'}</div>
          <div className="mt-1 text-xs text-gray-500">visitors in the last {Math.round((live?.windowSeconds || 300) / 60) || 1} min · updates every 15 s</div>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">By page</h3>
          <Bars total={total} rows={PAGES.map(([label, f]) => [label, live ? f(live.byPage) : 0])} />
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">By device</h3>
          <Bars total={total} rows={[['Phone', live?.byDevice.phone || 0], ['Tablet', live?.byDevice.tablet || 0], ['Desktop', live?.byDevice.desktop || 0]]} />
        </div>
        <div className="min-w-0">
          <h3 className="mb-2 flex items-center justify-between text-sm font-semibold">
            Now viewing <span className="text-xs font-normal text-gray-500">{live ? `${onProducts} on product pages` : ''}</span>
          </h3>
          {viewing.length ? (
            <ol className="max-h-72 space-y-1.5 overflow-y-auto pe-1 text-sm" data-now-viewing>
              {viewing.map((p) => (
                <li key={p.key || p.id} className="flex items-center gap-2.5">
                  {p.image
                    ? <img src={optimizeImg(p.image, 80)} alt="" width="32" height="32" loading="lazy" className="h-8 w-8 shrink-0 rounded-md bg-gray-100 object-cover" />
                    : <span className="h-8 w-8 shrink-0 rounded-md bg-gray-100" aria-hidden="true" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {p.slug ? <a href={`/product/${encodeURIComponent(p.slug)}`} target="_blank" rel="noreferrer" className="hover:underline">{p.name}</a> : p.name}
                    </span>
                    {p.unknown && <span className="block truncate font-mono text-[11px] text-gray-500" dir="ltr">{p.path}</span>}
                    {p.active === false && <span className="text-[11px] font-semibold text-amber-700">switched off</span>}
                  </span>
                  <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold text-white tabular-nums" style={{ background: BLUE }} aria-label={`${p.count} viewing`}>{p.count}</span>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-gray-500">No product page open right now.</p>}
        </div>
      </div>
    </section>
  )
}
