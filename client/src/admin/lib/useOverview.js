import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { useFirstDraw } from './motion'
import { bucketize, rangeText } from '../dateRange'

// the /analytics answer shared by the Overview widgets (components/OverviewWidgets.jsx). enabled = false: nothing is
// loaded (a Dashboard where all of these widgets are switched off makes no request).
const KEYS = ['placed', 'delivered', 'revenue', 'cogs', 'adCost', 'shipping', 'ads', 'profit']

export function useOverview(r, enabled = true) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    api(`/analytics?${r.query}`)
      .then((d) => { if (!cancelled) { setData({ ...d, forQuery: r.query }); setError('') } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [r.query, enabled])
  const ready = !!data
  const stale = ready && data.forQuery !== r.query
  const cmp = ready && !!data.previous
  const prevLabel = cmp ? rangeText(data.range.prev.from, data.range.prev.to, false) : ''
  const draw = useFirstDraw(!!ready)
  // chart buckets: the server's step (day / week / month); the compared period lines up by bucket
  const rows = useMemo(() => (ready ? bucketize(data.daily, data.range.from, data.range.to, KEYS, { prevRows: data.prevDaily, prevFrom: data.range.prev?.from }) : []), [ready, data])
  const cur = ready ? data.current : null
  const prev = cmp ? data.previous : {} // compare off: no "before" value, no arrow
  const empty = ready && !cur.placed && !cur.delivered && !cur.revenue && !cur.ads && !cur.cogs && !cur.shipping // a purchase alone is a real cost: shown
  const products = useMemo(() => (ready
    ? [...data.products].sort((a, b) => b.profit - a.profit).map((p) => ({ ...p, short: p.name?.length > 22 ? `${p.name.slice(0, 21)}…` : p.name }))
    : []), [ready, data])
  return { data, error, ready, stale, cmp, prevLabel, draw, rows, cur, prev, empty, products, spark: (k) => rows.map((b) => b[k]) }
}

