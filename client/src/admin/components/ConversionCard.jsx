import { useEffect, useState } from 'react'
import { Info } from 'lucide-react'
import { api } from '../../lib/api'
import { Delta } from './ChartKit'
import { MANUAL, RATE_INFO, RATE_INFO_AR, RATE_NAME, notDeliveredText, notDeliveredTextAr, rateLabel, rateTip, useConvSources } from '../conversion'
import { rangeText } from '../dateRange'

// CONVERSION RATE card (Dashboard, Insights, Visitors, Reports, Business health): the server's ONE definition
// (/insights/conversion): DELIVERED orders (every source by default) ÷ unique visitors, orders by order date.
// Under the rate: "+ N orders not delivered yet (not counted)" (open orders of the same days, same sources).
// Shows the breakdown (website / WhatsApp-manual / recovered), the website-only rate, and the remembered switch
// "Include manual (WhatsApp) orders". Fetches again at once after a new order (nx:new-order) or any order change you
// make (nx:numbers-changed), so a manual order you register counts immediately.
export default function ConversionCard({ r, className = '' }) {
  const conv = useConvSources()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const q = `${r.query ? `${r.query}&` : ''}sources=${encodeURIComponent(conv.query)}`
  const prevLabel = r.prev ? rangeText(r.prev.from, r.prev.to, false) : ''

  useEffect(() => {
    const again = () => setTick((n) => n + 1)
    window.addEventListener('nx:new-order', again)
    window.addEventListener('nx:numbers-changed', again)
    return () => {
      window.removeEventListener('nx:new-order', again)
      window.removeEventListener('nx:numbers-changed', again)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api(`/insights/conversion?${q}`)
      .then((d) => { if (!cancelled) { setData({ ...d, forQuery: q }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [q, tick])

  const ready = data && data.forQuery === q
  const p = ready ? data.previous : null
  const b = ready ? data.breakdown : null
  // the manual orders counted with the chosen sources, and their labels ("WhatsApp 4, Phone 1")
  const manualIn = ready ? MANUAL.filter(([k]) => data.sources.includes(k)) : []
  const manualN = ready ? manualIn.reduce((a, [k]) => a + data.bySource[k], 0) : 0
  const manualText = ready ? manualIn.filter(([k]) => data.bySource[k] > 0).map(([k, name]) => `${name} ${data.bySource[k]}`).join(', ') : ''

  return (
    <section className={`nx-card ${className}`} data-conversion-card aria-busy={!ready}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
            {RATE_NAME}
            <span title={`${RATE_INFO}\n${RATE_INFO_AR}${ready ? `\n\n${data.label}` : ''}`} className="inline-flex min-h-6 min-w-6 cursor-help items-center justify-center" tabIndex={0} data-conv-info>
              <Info size={13} aria-hidden="true" /><span className="sr-only">{RATE_INFO} <span lang="ar" dir="rtl">{RATE_INFO_AR}</span></span>
            </span>
          </h2>
          {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
          {!ready && !error && <div className="mt-2 h-8 w-28 animate-pulse rounded bg-gray-200" />}
          {ready && (
            <>
              <div className="mt-1 text-2xl font-extrabold" title={rateTip(data.rate, data.orders, data.visitors)} data-conversion-rate={data.rate ?? 'na'}>
                {rateLabel(data.rate)}
              </div>
              {data.notDelivered > 0 && (
                <p className="mt-0.5 text-xs text-gray-500" title={notDeliveredTextAr(data.notDelivered)} data-not-delivered={data.notDelivered}>{notDeliveredText(data.notDelivered)}</p>
              )}
              {p && <Delta now={data.rate ?? 0} before={p.rate ?? null} format={(v) => `${Math.round(v * 10) / 10} pts`} prevLabel={prevLabel} />}
              <p className="mt-1 text-xs text-gray-600" data-conversion-breakdown>
                {data.orders} delivered orders ÷ {data.visitors} unique visitors · website {b.website}
                {conv.manual && <>, WhatsApp/manual {manualN}{manualText ? ` (${manualText})` : ''}</>}
                {conv.manual && data.sources.includes('recovered') && <>, recovered {b.recovered}</>}
              </p>
              {!r.from && <p className="mt-0.5 text-xs text-gray-500">{data.range.label} (all time is too long for visitors: the last 30 days)</p>}
              <p className="mt-0.5 text-xs text-gray-500" title={data.websiteLabel} data-website-rate={data.websiteRate ?? 'na'}>
                Website-only conversion (delivered): <b>{rateLabel(data.websiteRate)}</b>{p ? ` (before: ${rateLabel(p.websiteRate)})` : ''}
              </p>
            </>
          )}
        </div>
        <div className="flex flex-col items-start gap-1.5 text-xs">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-gray-700">
            <input type="checkbox" className="h-4 w-4" checked={conv.manual} onChange={(e) => conv.setManual(e.target.checked)} data-conv-switch />
            Include manual (WhatsApp) orders
          </label>
          {conv.manual && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sources included">
              {[...MANUAL, ['recovered', 'Recovered']].map(([k, name]) => {
                const on = !conv.off.includes(k)
                return (
                  <button key={k} type="button" aria-pressed={on} onClick={() => conv.toggle(k)}
                    className={`min-h-8 rounded-full border px-2.5 py-1 ${on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-gray-600'}`}>
                    {name}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
