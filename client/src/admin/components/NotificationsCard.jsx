import { useCallback, useEffect, useState } from 'react'
import { BellRing, Smartphone } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../useAuth'
import { deviceState, disablePush, enablePush, testPush } from '../lib/push'

// Settings › "Notifications on this phone" (Part 4): web push for new orders + the red number on the Home Screen icon.
// The permission is asked only when you tap "Enable notifications" (iPhone rule). Hidden parts when the server has
// no keys: the card then says so and nothing else changes.
export default function NotificationsCard() {
  const { admin } = useAuth()
  const [cfg, setCfg] = useState(null)
  const [dev, setDev] = useState(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    let off = false
    Promise.all([api('/push/config').catch(() => null), deviceState()]).then(([c, d]) => {
      if (off) return
      setCfg(c)
      setDev(d)
    })
    return () => { off = true }
  }, [tick])

  async function run(fn) {
    if (busy) return
    setBusy(true)
    setMsg('')
    try {
      const r = await fn()
      if (r?.message) setMsg(r.message)
    } catch (e) {
      setMsg(e.message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  const enable = () => run(() => enablePush(cfg?.publicKey))
  const disable = () => run(disablePush)
  const test = () => run(async () => {
    const r = await testPush()
    return { message: r.dryRun ? 'Test prepared (dry run on the server: nothing was sent).' : r.sent ? 'Test sent: it should appear in a few seconds.' : r.removed ? 'This device’s subscription had expired: enable notifications again.' : 'The push service did not accept the test. Try again later.' }
  })
  const setStore = (enabled) => run(async () => {
    await api('/push/global', { method: 'PUT', body: { enabled } })
    return { message: enabled ? 'Push notifications are on for the store.' : 'Push notifications are off for the store.' }
  })

  const owner = admin?.role === 'owner'
  const state = dev?.state
  const label = { enabled: 'Enabled', ready: 'Off on this device', blocked: 'Blocked', 'not-installed': 'Not installed as an app', 'old-ios': 'iOS too old', unsupported: 'Not supported here' }[state] || 'Checking…'
  const tone = state === 'enabled' ? 'bg-emerald-50 text-emerald-900 ring-emerald-300' : state === 'ready' ? 'bg-gray-100 text-ink ring-gray-300' : 'bg-amber-50 text-amber-900 ring-amber-300'

  return (
    <section id="notifications" className="space-y-4 rounded-2xl border bg-white p-5 shadow-sm" aria-labelledby="nx-push-title" data-push-card>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gray-100" aria-hidden="true"><Smartphone size={18} /></span>
        <div>
          <h2 id="nx-push-title" className="font-semibold">Notifications on this phone</h2>
          <p className="text-xs text-gray-500">“New order NX-1234, QAR 189, Doha” on your lock screen (no name, phone or address), and a red number on the Nextova Admin icon = the red circle on Orders.</p>
        </div>
      </div>

      {cfg && !cfg.configured ? (
        <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700" data-push-unconfigured>Not set up on the server yet (VAPID keys missing). See DEPLOY_NOTES.md. Everything else works as before.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${tone}`} data-push-state={state || 'checking'}>{label}</span>
            {dev?.message && <span className="text-gray-600">{dev.message}</span>}
          </div>
          {cfg && !cfg.on && cfg.configured && <p className="text-xs font-medium text-amber-800">Push is switched off {cfg.envOn ? 'for the store (below)' : 'on the server (PUSH_ENABLED=0)'}: nothing is sent.</p>}
          {cfg?.dryRun && <p className="text-xs text-gray-500">Server in dry-run mode: messages are prepared but never sent.</p>}
          <div className="flex flex-wrap gap-2">
            {state !== 'enabled' && (
              <button type="button" onClick={enable} disabled={busy || !cfg?.publicKey || ['unsupported', 'old-ios', 'not-installed', 'blocked'].includes(state)} data-push-enable
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-ink px-4 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-50">
                <BellRing size={15} aria-hidden="true" /> Enable notifications
              </button>
            )}
            {state === 'enabled' && (
              <>
                <button type="button" onClick={test} disabled={busy || !cfg?.on} data-push-test className="inline-flex h-10 items-center rounded-lg border bg-white px-4 text-sm font-semibold hover:bg-gray-100 disabled:opacity-50">Send test notification</button>
                <button type="button" onClick={disable} disabled={busy} data-push-disable className="inline-flex h-10 items-center rounded-lg border bg-white px-4 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">Disable</button>
              </>
            )}
          </div>
          {state === 'not-installed' && (
            <ol className="list-decimal space-y-0.5 ps-5 text-xs text-gray-600" data-push-howto>
              <li>Open the admin in Safari on your iPhone.</li>
              <li>Tap Share, then “Add to Home Screen”, then Add.</li>
              <li>Open <b>Nextova Admin</b> from the new icon, come back here and tap “Enable notifications”.</li>
            </ol>
          )}
          {msg && <p className="text-sm text-gray-700" role="status" data-push-msg>{msg}</p>}
          {owner && cfg?.configured && (
            <label className="flex items-center gap-2 border-t pt-3 text-sm">
              <input type="checkbox" checked={!!cfg.storeOn} disabled={busy} onChange={(e) => setStore(e.target.checked)} data-push-store />
              Push notifications for the store (all admins, all devices)
            </label>
          )}
        </>
      )}
    </section>
  )
}
