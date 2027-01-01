import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api } from '../../lib/api'
import { fmtDate } from '../../lib/constants'
import { ListTable, PageHeader, Tag, Th } from '../components/ListKit'
import { btn } from '../components/listStyles'
import { BUILD_ID } from '../../lib/appVersion'

const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
const ago = (d) => {
  if (!d) return 'never'
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000)
  if (m < 60) return `${m} min ago`
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`
  return `${Math.round(m / 1440)} days ago`
}

export default function SystemStatus() {
  const [s, setS] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  // Round 22 (B7): one line per kind of error; "Real errors only" hides the after-a-deploy ones and the resolved ones
  const [realOnly, setRealOnly] = useState(true)
  const [busyFp, setBusyFp] = useState('')
  const load = useCallback(() => {
    api('/system/status').then((x) => { setS(x); setError('') }).catch((e) => setError(e.message))
  }, [])
  useEffect(() => { load() }, [load])

  async function clearAll() {
    if (!confirm('Delete every saved error?')) return
    await api('/system/errors', { method: 'DELETE' }).catch((e) => alert(e.message))
    load()
  }

  async function resolve(g, on) {
    setBusyFp(g.fingerprint)
    await api(`/system/errors/${g.fingerprint}/resolve`, { method: 'POST', body: { resolved: on } }).catch((e) => alert(e.message))
    setBusyFp('')
    load()
  }

  const all = s?.groups || []
  const errors = all.filter((e) => (!filter || e.source === filter) && (!realOnly || (e.tag !== 'deploy' && !e.resolved)))
  const hidden = all.filter((e) => !filter || e.source === filter).length - errors.length
  return (
    <div>
      <PageHeader title="System status" subtitle="Database, last order and the errors of the last 30 days (no customer data is stored)."
        actions={<button onClick={load} className={btn.ghost}><RefreshCw size={15} /> Refresh</button>} />
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {s && (
        <div className="mb-5 grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="nx-card">
            <div className="text-xs text-gray-500">Database</div>
            <div className="text-xl font-extrabold">{s.db.ok ? 'Up' : 'DOWN'}</div>
            <div className="text-xs text-gray-500">{s.db.ms} ms</div>
          </div>
          <div className="nx-card">
            <div className="text-xs text-gray-500">Last order</div>
            <div className="text-xl font-extrabold">{s.lastOrder ? ago(s.lastOrder.at) : '–'}</div>
            <div className="text-xs text-gray-500">{s.lastOrder ? `${s.lastOrder.orderNumber} · ${s.lastOrder.source}` : 'none yet'}{s.lastWebsiteOrderAt ? ` · website: ${ago(s.lastWebsiteOrderAt)}` : ''}</div>
          </div>
          <div className={`nx-card ${s.errors24h.total > 0 ? 'ring-1 ring-red-300' : ''}`}>
            <div className="text-xs text-gray-500">Errors, last 24 hours</div>
            <div className="text-xl font-extrabold">{s.errors24h.total}</div>
            <div className="text-xs text-gray-500">server {s.errors24h.server} · browser {s.errors24h.client}</div>
          </div>
          <div className="nx-card">
            <div className="text-xs text-gray-500">Server</div>
            <div className="text-xl font-extrabold">{Math.round(s.server.uptimeSec / 3600)} h up</div>
            <div className="text-xs text-gray-500">Node {s.server.node}</div>
          </div>
        </div>
      )}
      <section className="nx-card mb-5 text-sm">
        <b>Uptime check address</b> (for UptimeRobot or similar): <code className="break-all rounded bg-a-card px-1.5 py-0.5" dir="ltr">{API ? `${API}/health` : '/health on your API'}</code>
        <span className="text-gray-600"> · answers 200 when everything works, 503 when the database is down.</span>
      </section>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {[['', 'All'], ['server', 'Server'], ['client', 'Browser']].map(([v, l]) => (
          <button key={v || 'all'} onClick={() => setFilter(v)} className={`rounded-full px-3.5 py-1.5 text-sm ${filter === v ? 'bg-ink text-white' : 'border bg-a-card hover:bg-gray-100'}`}>{l}</button>
        ))}
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border bg-a-card px-3.5 text-sm">
          <input type="checkbox" checked={realOnly} onChange={(e) => setRealOnly(e.target.checked)} className="h-4 w-4 accent-a-blue" data-real-only />
          Real errors only
        </label>
        {(s?.errors || []).length > 0 && <button onClick={clearAll} className="ms-auto text-sm underline">Clear the list</button>}
      </div>
      {s?.noise && (
        <p className="mb-3 text-xs text-gray-500" data-noise-line>
          Ignored WebView noise (Android in-app browsers, not our code): {s.noise.today} today
          {s.noise.days.length > 1 ? ` · ${s.noise.days.slice(0, 7).reduce((n, d) => n + d.n, 0)} in the last 7 days` : ''}. Counted only, never stored.
        </p>
      )}
      {realOnly && hidden > 0 && <p className="mb-3 text-xs text-gray-500" data-hidden-line>{hidden} hidden (after a deploy or resolved). Untick "Real errors only" to see them.</p>}
      <ListTable loading={!s && !error} empty={s && errors.length === 0 ? 'No errors. 🎉' : null} colSpan={6} minWidth="56rem"
        head={<><Th>Last seen</Th><Th>Where</Th><Th>Message</Th><Th end>Times</Th><Th>Source</Th><Th end>Status</Th></>}>
        {errors.map((e) => {
          const old = e.source === 'client' && e.build && BUILD_ID !== 'dev' && e.build !== BUILD_ID
          return (
            <tr key={e.fingerprint} className={`align-top ${e.resolved ? 'opacity-60' : ''}`} data-error-group={e.fingerprint}>
              <td className="whitespace-nowrap p-3 text-xs text-gray-600">{fmtDate(e.lastAt)}<div className="text-gray-500">first {fmtDate(e.firstAt)}</div></td>
              <td className="max-w-[14rem] break-all p-3 font-mono text-xs">{e.route || '–'}</td>
              <td className="p-3">
                {e.message}
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {e.tag === 'deploy' && <span data-tag-deploy><Tag tone="soft">after a deploy</Tag></span>}
                  {e.build && <span className={`rounded-full px-2 py-0.5 font-mono text-[11px] ${old ? 'bg-amber-50 text-amber-800' : 'bg-gray-100 text-gray-600'}`} title="Site build that reported it" data-build>{old ? 'old build ' : 'build '}{e.build}</span>}
                </div>
              </td>
              <td className="p-3 text-end tabular-nums">{e.count}</td>
              <td className="p-3"><Tag tone={e.source === 'server' ? 'ink' : 'soft'}>{e.source === 'server' ? 'Server' : 'Browser'}</Tag></td>
              <td className="p-3 text-end">
                <button type="button" disabled={busyFp === e.fingerprint} onClick={() => resolve(e, !e.resolved)} data-resolve={e.fingerprint}
                  className="inline-flex min-h-11 items-center rounded-full border bg-a-card px-3 text-xs font-semibold hover:bg-gray-100 disabled:opacity-50">
                  {e.resolved ? 'Resolved · reopen' : 'Mark resolved'}
                </button>
              </td>
            </tr>
          )
        })}
      </ListTable>
    </div>
  )
}
