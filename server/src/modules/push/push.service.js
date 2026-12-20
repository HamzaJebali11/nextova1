// ADMIN WEB PUSH: "New order NX-1234, QAR 189, Doha" on your phone, and the red number on the Home Screen icon.
// - Configured by VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...). Missing or wrong = the feature hides
//   itself (routes answer configured: false) and nothing else changes.
// - OFF switches: PUSH_ENABLED=0 in the environment, or Settings › Notifications › "Push notifications for the store".
// - PUSH_DRY_RUN=1: everything is prepared (encrypted, signed) but nothing is sent (local tests).
// - Never delays or breaks an order: notifyNewOrder() returns at once; errors are caught and logged without endpoint,
//   keys, phone or address; every request gives up after 8 seconds.
// - iPhone: every push shows a notification (no silent pushes; the service worker always shows one).
import PushSubscription from './push.model.js'
import Settings from '../settings/settings.model.js'
import { pendingOrdersCount } from '../counts/pending.js'
import { vapidKey, vapidAuthorization, encryptPayload, validEndpoint } from './push.crypto.js'

const SEND_TIMEOUT_MS = 8000
const TTL_SECONDS = 24 * 3600

let cached = { raw: null, key: null }
// the VAPID configuration, or null when it is missing / invalid (checked once per value)
export function vapidConfig() {
  const pub = process.env.VAPID_PUBLIC_KEY || ''
  const priv = process.env.VAPID_PRIVATE_KEY || ''
  const subject = process.env.VAPID_SUBJECT || ''
  const raw = `${pub}|${priv}|${subject}`
  if (cached.raw !== raw) cached = { raw, key: pub && priv && /^mailto:[^\s@]+@[^\s@]+$|^https:\/\//.test(subject) ? vapidKey(pub, priv) : null }
  return cached.key ? { publicKey: pub, subject, key: cached.key } : null
}
export const pushEnvOn = () => process.env.PUSH_ENABLED !== '0' && process.env.PUSH_ENABLED !== 'false'
export const dryRun = () => process.env.PUSH_DRY_RUN === '1'

// on = configured + switched on in the environment + not switched off in Settings
export async function pushState() {
  const configured = !!vapidConfig()
  let storeOff = false
  try { storeOff = !!(await Settings.findOne({ key: 'main' }).select('pushOff').lean())?.pushOff } catch { /* default on */ }
  return { configured, envOn: pushEnvOn(), storeOn: !storeOff, on: configured && pushEnvOn() && !storeOff, dryRun: dryRun() }
}

const safeLog = (msg) => console.warn(`[push] ${msg}`) // never an endpoint, key, phone or address

// sends one message to one subscription. Returns the HTTP status (0 = network error / timeout / dry run).
// fetchImpl is injectable for the tests.
export async function sendOne(sub, message, { fetchImpl = fetch, cfg = vapidConfig() } = {}) {
  if (!cfg || !validEndpoint(sub.endpoint)) return 0
  const body = encryptPayload(JSON.stringify(message), sub.keys)
  const headers = {
    TTL: String(TTL_SECONDS),
    Urgency: 'high',
    'Content-Type': 'application/octet-stream',
    'Content-Encoding': 'aes128gcm',
    Authorization: vapidAuthorization({ endpoint: sub.endpoint, subject: cfg.subject, publicKey: cfg.publicKey, key: cfg.key }),
  }
  if (dryRun()) {
    safeLog(`dry run: a ${body.length}-byte message prepared for ${new URL(sub.endpoint).hostname}, not sent`)
    return 0
  }
  try {
    const res = await fetchImpl(sub.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(SEND_TIMEOUT_MS), redirect: 'error' })
    return res.status
  } catch (e) {
    safeLog(`send failed (${e?.name === 'TimeoutError' ? 'timeout' : 'network error'}) to ${new URL(sub.endpoint).hostname}`)
    return 0
  }
}

// sends to many subscriptions; a subscription the push service says is gone (404 / 410) is removed
export async function deliver(subs, message, { fetchImpl, remove = (id) => PushSubscription.deleteOne({ _id: id }), mark = markResult } = {}) {
  const out = { sent: 0, removed: 0, failed: 0 }
  await Promise.all(subs.map(async (sub) => {
    const status = await sendOne(sub, message, fetchImpl ? { fetchImpl } : undefined)
    if (status === 404 || status === 410) {
      await Promise.resolve(remove(sub._id)).catch(() => {})
      out.removed++
    } else if (status >= 200 && status < 300) {
      out.sent++
    } else {
      out.failed++
      if (status) safeLog(`push service answered ${status} (${new URL(sub.endpoint).hostname})`)
    }
    if (status) await Promise.resolve(mark(sub._id, status)).catch(() => {})
  }))
  return out
}
const markResult = (id, status) => PushSubscription.updateOne({ _id: id }, { $set: { lastStatus: status, ...(status >= 200 && status < 300 ? { lastSuccess: new Date() } : {}) } })

// what the lock screen shows: order number, total and city only (no name, phone or address)
export function orderMessage(order, count) {
  const city = String(order.customer?.area || '').slice(0, 40)
  const total = Math.round((Number(order.total) || 0) * 100) / 100
  return {
    title: `New order ${order.orderNumber}`,
    body: `QAR ${total}${city ? `, ${city}` : ''}`,
    url: `/admin/orders?open=${order._id}`,
    tag: `order-${order.orderNumber}`,
    count,
  }
}

// FIRE AND FORGET after an order is saved (website order, or an unfinished checkout converted by an admin).
// Returns nothing to wait for; never throws.
export function notifyNewOrder(order) {
  if (!order?._id) return
  setImmediate(() => {
    (async () => {
      const state = await pushState()
      if (!state.on) return
      const subs = await PushSubscription.find({}).select('+keys.p256dh +keys.auth endpoint').limit(50).lean()
      if (!subs.length) return
      const count = await pendingOrdersCount() // computed now, on the server (= the red circle on Orders)
      await deliver(subs, orderMessage(order, count))
    })().catch((e) => safeLog(`notify error: ${String(e?.message || e).slice(0, 120)}`))
  })
}
