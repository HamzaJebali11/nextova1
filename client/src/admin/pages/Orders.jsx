import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Ban, Copy, Download, MapPin, Pencil, Phone, Printer, Search, SlidersHorizontal, Truck, X } from 'lucide-react'
import { api } from '../../lib/api'
import { downloadFile } from '../../lib/download'
import { addressParts } from '../../lib/address'
import { STATUSES, FAIL_REASONS, money, fmtDate, fmtDay, reasonLabel, statusInfo, lineName } from '../../lib/constants'
import StatusBadge from '../components/StatusBadge'
import ReceiptPanel from '../components/ReceiptPanel'
import CostsPanel from '../components/CostsPanel'
import { WhatsAppState, LocationState } from '../components/OrderBadges'
import { WhatsAppIcon } from '../../store/components/icons'
import { FilterMenu, MenuOption, ActiveChip } from '../components/FilterMenu'
import MultiSelect, { MultiSelectList } from '../components/MultiSelect'
import AreaFilter from '../components/AreaFilter'
import { areaFilterLabel, loadAdminAreas, adminAreasNow } from '../../lib/areas'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { FlagChips, FailureChip, FailedDialog, ManualPriceChip, EditedChip, RecoveredChip } from '../components/OrderFlags'

import { bundleText, choiceLines } from '../../lib/addonChoice'
import { waLink as baseWaLink } from '../whatsapp'
import { openPrint } from '../../lib/print'
import { claimNew, reduced } from '../lib/motion'
import { session } from '../../lib/safeStorage.js'

// a delivered order may pass a Dashboard goal (50 / 80 / 100 %): the server checks about 1.5 s later, then the bell
// looks again (and plays the goal sound once)
const goalAlertsSoon = () => setTimeout(() => { try { window.dispatchEvent(new Event('nx:alerts-refresh')) } catch { /* old browser */ } }, 2500)

// Edit order (Part 2): every status before "Delivered"; delivered, cancelled and failed / returned are locked
const EDITABLE = ['new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery']
const canEdit = (o) => EDITABLE.includes(o?.status)

// the edit log of an order: who, when, the reason, and before -> after of every changed field and line
function EditLog({ order }) {
  const log = order.editLog || []
  if (!log.length) return null
  return (
    <section className="mb-5" data-edit-log>
      <h3 className="mb-2 font-semibold">Edits</h3>
      <ol className="relative space-y-3 border-s ps-4 text-xs">
        {[...log].reverse().map((e, i) => (
          <li key={i} className="relative">
            <span className="absolute -start-[1.32rem] top-1 h-2.5 w-2.5 rounded-full bg-sky-500 ring-2 ring-a-card" aria-hidden="true" />
            <div className="text-gray-600">{fmtDate(e.at)}{e.by ? ` · ${e.by}` : ''}</div>
            {e.reason && <div className="mt-0.5 italic text-gray-700">“{e.reason}”</div>}
            <ul className="mt-1 space-y-1">
              {(e.changes || []).map((c, j) => (
                <li key={j} className="rounded-lg bg-gray-50 p-2">
                  <div className="font-semibold text-ink">{c.field}</div>
                  {c.before && <div className="text-gray-500 line-through decoration-gray-400">{c.before}</div>}
                  {c.after && <div className="text-ink">{c.after}</div>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  )
}

const itemsSummary = (o) =>
  o.items
    .filter((i) => i.price > 0)
    .flatMap((i) => [`${i.qty} × ${lineName(i)}${i.variantName ? ` (${i.variantName})` : ''}`, ...choiceLines(i)])
    .join('  ·  ')

// WhatsApp link with the message template of Settings (admin/whatsapp.js); the settings are loaded once
let waSettings = {}
api('/settings/admin').then((x) => { waSettings = { whatsappTemplate: x.whatsappTemplate, storeName: x.storeName } }).catch(() => {})
const waLink = (o) => baseWaLink(o, waSettings)

// ad attribution: names come from the ad URL parameters (campaign = utm_campaign, ad set = utm_term, ad = utm_content)
const adOf = (o) => {
  const a = o.attribution || {}
  return {
    source: [a.source || o.utm?.source, a.medium || o.utm?.medium].filter(Boolean).join(' / '),
    campaign: a.campaign || o.utm?.campaign, campaignId: a.campaignId,
    adset: a.term, adsetId: a.adsetId,
    ad: a.content, adId: a.adId,
  }
}

function AdCell({ order }) {
  const a = adOf(order)
  const angle = order.angle?.slug && (
    <span className="mt-1 inline-block rounded-full bg-gray-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">angle: {order.angle.slug}</span>
  )
  if (!a.campaign && !a.campaignId && !a.ad && !a.adId) {
    return <div className="text-xs text-gray-500">{a.source || (order.source === 'website' ? 'No ad' : '–')}{angle && <div>{angle}</div>}</div>
  }
  return (
    <div className="text-xs">
      <div className="font-medium text-gray-800">{a.ad || (a.adId ? `Ad ${a.adId}` : 'Ad: –')}</div>
      <div className="text-gray-500">{a.campaign || a.campaignId}</div>
      {angle && <div>{angle}</div>}
    </div>
  )
}

function Attribution({ order }) {
  const a = adOf(order)
  const raw = order.attribution || {}
  const row = (label, name, id) => (name || id) && (
    <div className="flex justify-between gap-3 py-1">
      <dt className="text-gray-500">{label}</dt>
      <dd className="text-end font-medium">
        {name || '–'}
        {id && <span className="ms-1 font-mono text-xs text-gray-500">#{id}</span>}
      </dd>
    </div>
  )
  const has = a.source || a.campaign || a.campaignId || a.ad || a.adId || order.angle?.slug || order.event?.name
  return (
    <section className="mb-5 rounded-xl border p-4 text-sm">
      <h3 className="mb-1 font-semibold">Where this order came from</h3>
      {!has && (
        <p className="text-gray-500">
          {order.source === 'website' ? 'No ad data (direct visit, or an order placed before ad tracking).' : `Registered by hand (${order.source}).`}
        </p>
      )}
      {has && (
        <dl className="divide-y">
          {row('Source', a.source)}
          {row('Campaign', a.campaign, a.campaignId)}
          {row('Ad set', a.adset, a.adsetId)}
          {row('Ad', a.ad, a.adId)}
          {row('Ad angle page', order.angle?.slug)}
          {row('Sales event', order.event?.name)}
          {row('Landing page', raw.landing)}
          {row('Came from site', raw.referrer)}
          {raw.firstSeenAt && row('First visit', fmtDate(raw.firstSeenAt))}
        </dl>
      )}
      {(raw.fbclid || raw.fbp || raw.fbc || raw.ttclid) && (
        <details className="mt-2 text-xs text-gray-600">
          <summary className="cursor-pointer">Click IDs and cookies</summary>
          <div className="mt-1 space-y-1 break-all font-mono">
            {raw.fbclid && <div>fbclid (a click id, not an ad id): {raw.fbclid}</div>}
            {raw.fbc && <div>_fbc: {raw.fbc}</div>}
            {raw.fbp && <div>_fbp: {raw.fbp}</div>}
            {raw.ttclid && <div>ttclid: {raw.ttclid}</div>}
          </div>
        </details>
      )}
    </section>
  )
}

// Qatar (UTC+3) calendar helpers
const qToday = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)
const qWeekStart = () => {
  const d = new Date(`${qToday()}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) // Monday
  return d.toISOString().slice(0, 10)
}

// ---------------- side panel with the full order ----------------

// the other orders of this phone number, with block / unblock
function PhoneHistory({ order }) {
  const key = String(order.customer?.phone || '').replace(/\D/g, '').slice(-8)
  const [data, setData] = useState(null)
  const [blockNote, setBlockNote] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (key.length !== 8) return
    let cancelled = false
    api(`/customers/${key}`).then((d) => { if (!cancelled) setData(d) }).catch(() => {})
    return () => { cancelled = true }
  }, [key])
  if (key.length !== 8) return null

  async function setBlocked(blocked) {
    setBusy(true)
    try {
      const meta = await api(`/customers/${key}`, { method: 'PATCH', body: { blocked, blockNote: blocked ? blockNote.trim() : '' } })
      setData((d) => ({ ...d, meta }))
      setBlockNote('')
    } catch (e) {
      alert(e.message)
    } finally {
      setBusy(false)
    }
  }

  const others = (data?.orders || []).filter((o) => o._id !== order._id)
  const s = data?.summary
  return (
    <section className="mb-5 rounded-xl border p-4 text-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-semibold">This phone number</h3>
        <Link to={`/admin/customers?open=${key}`} className="text-xs underline">Open customer</Link>
      </div>
      {!data && <p className="text-gray-500">Loading…</p>}
      {s && (
        <p className="mb-2 text-gray-600">
          {s.orders} order{s.orders === 1 ? '' : 's'} · {s.delivered} delivered · <span className={s.failed ? 'font-semibold text-red-700' : ''}>{s.failed} failed</span> · {s.cancelled} cancelled · spent {money(s.spent)}
        </p>
      )}
      {others.length > 0 && (
        <ul className="mb-3 divide-y rounded-lg border">
          {others.slice(0, 8).map((o) => (
            <li key={o._id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
              <span className="font-medium">{o.orderNumber}</span>
              <span className="text-xs text-gray-500">{fmtDay(o.createdAt)}</span>
              <StatusBadge status={o.status} />
              {o.failure?.reason && <span className="text-xs text-gray-600">{reasonLabel(o.failure.reason)}</span>}
              <span className="ms-auto text-xs">{money(o.total)}</span>
            </li>
          ))}
        </ul>
      )}
      {data && others.length === 0 && <p className="mb-3 text-gray-500">No other order from this number.</p>}
      {data?.meta?.blocked ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 p-2">
          <Ban size={15} className="text-red-700" aria-hidden="true" />
          <span className="text-red-800">Blocked{data.meta.blockNote ? `: ${data.meta.blockNote}` : ''}</span>
          <button disabled={busy} onClick={() => setBlocked(false)} className="ms-auto rounded-lg border bg-a-card px-3 py-1 text-xs hover:bg-gray-100">Unblock</button>
        </div>
      ) : data && (
        <div className="flex gap-2">
          <input value={blockNote} onChange={(e) => setBlockNote(e.target.value)} maxLength={300} placeholder="Note (why block?)"
            aria-label="Block note" className="min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-gray-900" />
          <button disabled={busy} onClick={() => setBlocked(true)} className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"><Ban size={13} /> Block this phone</button>
        </div>
      )}
    </section>
  )
}

// the area of an order: from the list (its saved name), "Other" (typed by the customer: confirm the delivery), or
// "Not set" (older orders: their text below it)
function AreaCell({ c }) {
  if (c.areaKey === 'other') return <div><span className="font-medium">{c.areaOther || c.area}</span> <span className="rounded bg-a-blue/10 px-1 text-[10px] font-semibold text-a-blue" data-area-other-badge>Not in list</span></div>
  if (c.areaKey) return <div className="font-medium" data-area-cell>{c.areaNameEn || c.area}</div>
  return <div className="text-gray-500" data-area-cell="none">Not set{c.area ? <span className="block text-xs">{c.area}</span> : null}</div>
}
function AreaDetails({ c }) {
  return (
    <div className="mt-2" data-area-details>
      {c.areaKey === 'other' ? (
        <>
          <div className="font-medium text-gray-800">{c.areaOther || c.area}</div>
          <div className="mt-1 rounded-lg border border-a-blue bg-a-blue/5 px-2.5 py-1.5 text-xs font-semibold text-a-ink" role="note" data-area-confirm>
            Area not in list - confirm delivery
          </div>
        </>
      ) : c.areaKey ? (
        <div className="font-medium text-gray-800">{c.areaNameEn || c.area}{c.areaNameAr ? <span className="ms-1.5 text-gray-500" dir="rtl" lang="ar">{c.areaNameAr}</span> : null}
          {c.municipalityKey && <span className="block text-xs font-normal text-gray-500">Municipality: {municipalityLabel(c.municipalityKey)}</span>}
        </div>
      ) : (
        <div className="text-gray-600">Area: Not set{c.area ? ` (${c.area})` : ''}</div>
      )}
    </div>
  )
}
// the municipality's name from the server list (loaded once by the Orders page), else its key
const municipalityLabel = (k) => adminAreasNow()?.municipalities?.find((m) => m.key === k)?.nameEn || k

function Drawer({ order, onClose, onChanged }) {
  const [note, setNote] = useState(order.adminNotes || '')
  const [busy, setBusy] = useState(false)
  const [failOpen, setFailOpen] = useState(false)
  const c = order.customer
  const parts = addressParts(c)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const [done, setDone] = useState(0)
  async function changeStatus(status) {
    if (status === 'returned') return setFailOpen(true) // a failed delivery needs a reason
    setBusy(true)
    try {
      onChanged(await api(`/orders/${order._id}/status`, { method: 'PATCH', body: { status } }))
      if (status === 'delivered') goalAlertsSoon()
      setDone((d) => d + 1) // a short check mark (a new key each time)
    } catch (e) {
      alert(e.message)
    } finally {
      setBusy(false)
    }
  }
  async function markFailed(body) {
    onChanged(await api(`/orders/${order._id}/status`, { method: 'PATCH', body: { status: 'returned', ...body } }))
    setFailOpen(false)
  }

  async function saveNote() {
    try {
      onChanged(await api(`/orders/${order._id}/notes`, { method: 'PATCH', body: { adminNotes: note } }))
    } catch (e) {
      alert(e.message)
    }
  }

  return (
    <motion.div className="fixed inset-0 z-50 flex justify-end bg-black/40"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.aside onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Order ${order.orderNumber}`}
        className="h-full w-full max-w-lg overflow-y-auto bg-a-card p-6 shadow-[var(--a-modal-shadow)]"
        initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
        transition={{ type: 'tween', duration: 0.25 }}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">{order.orderNumber}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-2 hover:bg-gray-100"><X size={18} /></button>
        </div>

        <div className="mb-2 flex flex-wrap items-center gap-2">
          <StatusBadge status={order.status} />
          <FailureChip failure={order.failure} />
          <FlagChips flags={order.flags} held={order.flags?.held && order.status === 'on_hold'} />
          <ManualPriceChip order={order} />
          <EditedChip order={order} />
          <RecoveredChip order={order} />
          <WhatsAppState order={order} />
          <LocationState order={order} />
        </div>
        <div className="mb-3 text-xs text-gray-500">{fmtDate(order.createdAt)} · {order.source === 'recovered' ? 'recovered from an unfinished checkout' : order.source}</div>
        {order.manualPrice?.on && (
          <div className="mb-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900" data-manual-price-note>
            <b>Manual price</b>: {order.manualPrice.reason} · charged {money(order.total)}, automatic {money(order.manualPrice.autoTotal)}
            {order.manualPrice.totalOverride !== undefined && ' (total changed by hand)'}
          </div>
        )}
        {order.failure?.reason && (
          <div className="mb-3 rounded-xl bg-gray-50 p-3 text-sm">
            <b>Failed delivery: {reasonLabel(order.failure.reason)}</b>
            {order.failure.note && <div className="text-gray-700">{order.failure.note}</div>}
            <div className="text-xs text-gray-500">{order.failure.at && fmtDate(order.failure.at)}{order.failure.by ? ` · by ${order.failure.by}` : ''} · {order.failure.restocked ? 'units returned to stock' : 'units NOT returned to stock'}</div>
          </div>
        )}
        <div className="mb-5 flex flex-wrap gap-2">
          {canEdit(order) ? (
            <Link to={`/admin/orders/${order._id}/edit`} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold nx-btn-primary" data-edit-order>
              <Pencil size={15} aria-hidden="true" /> Edit order
            </Link>
          ) : (
            <Link to={`/admin/new-order?from=${order._id}`} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold hover:bg-gray-100" data-duplicate-order
              title={`${statusInfo(order.status).label} orders are locked: their money and stock are final`}>
              <Copy size={15} aria-hidden="true" /> Duplicate as new order
            </Link>
          )}
          <button onClick={() => openPrint([order._id], 'slips')} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-gray-100"><Printer size={15} /> Packing slip</button>
          <button onClick={() => openPrint([order._id], 'labels')} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-gray-100"><Printer size={15} /> Label</button>
        </div>
        {!canEdit(order) && (
          <p className="-mt-3 mb-5 text-xs text-gray-500" data-edit-locked>{statusInfo(order.status).label} orders cannot be edited (their money and stock are final). Use “Duplicate as new order” instead.</p>
        )}

        <section className="mb-5 rounded-xl bg-gray-50 p-4 text-sm">
          <div className="font-semibold">{c.name}</div>
          <div className="text-gray-600">{c.phone}</div>
          <AreaDetails c={c} />
          {parts.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-2">
              {parts.map((p) => (
                <span key={p} className="rounded-full bg-a-card px-3 py-1 text-xs font-semibold text-gray-700 ring-1 ring-gray-200">{p}</span>
              ))}
            </div>
          )}
          {c.address && <div className="mt-2 text-gray-600">{c.address}</div>}
          {c.notes && <div className="mt-2 italic text-gray-500">"{c.notes}"</div>}
          {order.location?.name && <div className="mt-2 text-gray-600">📍 {order.location.name}</div>}
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={waLink(order)} target="_blank" rel="noreferrer"
              className="flex items-center gap-2 rounded-lg bg-[#25D366] px-3 py-2 font-semibold text-white hover:brightness-110">
              <WhatsAppIcon size={16} /> WhatsApp customer
            </a>
            <a href={`tel:${c.phone}`} className="flex items-center gap-2 rounded-lg border px-3 py-2 hover:bg-gray-100">
              <Phone size={16} /> Call
            </a>
            {order.location?.url && (
              <a href={order.location.url} target="_blank" rel="noreferrer"
                className="flex items-center gap-2 rounded-lg border px-3 py-2 hover:bg-gray-100">
                <MapPin size={16} /> Open location
              </a>
            )}
          </div>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 font-semibold">Items</h3>
          <ul className="divide-y text-sm">
            {order.items.map((it, i) => (
              <li key={i} className="flex flex-wrap items-center gap-3 py-2">
                {it.image && <img src={it.image} alt="" className="h-14 w-14 rounded-lg object-cover" />}
                <div className="flex-1">
                  <div className="font-medium">{lineName(it)}</div>
                  {it.variantName && (
                    <div className="mt-0.5 inline-block rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-bold text-ink">
                      {it.variantName}
                    </div>
                  )}
                  {/* bundle-only: the bundle saved with the order ("3 locks + 1 lock × 2 = 8 pieces") */}
                  {it.bundle && <div className="mt-0.5 text-xs font-semibold text-ink [overflow-wrap:anywhere]" data-line-bundle>{bundleText(it)}</div>}
                </div>
                <div className="text-right">
                  {it.bundle ? <>{it.bundle.count} × {money(it.bundle.price)}</> : <>{it.qty} × {it.price === 0 ? 'FREE' : money(it.price)}</>}
                  {/* the bundle used, as saved when the order was placed (newer orders) */}
                  {it.pack && <div className="text-[11px] text-gray-600" data-line-pack>{it.pack}</div>}
                  {it.priceOverride !== undefined && it.priceOverride !== null && (
                    <div className="text-[11px] font-semibold text-amber-800" data-line-overridden>line {money(it.priceOverride)} by hand · auto {money(it.autoPrice)}</div>
                  )}
                </div>
                {/* the add-on choice of this line: "With …" (price and cost saved on the order) / "Without …" */}
                {((it.addons || []).length > 0 || (it.declined || []).length > 0) && (
                  <ul className="basis-full space-y-0.5 ps-[4.25rem] text-sm" data-order-addons>
                    {(it.addons || []).map((a) => (
                      <li key={String(a.addon)} className="flex justify-between gap-3">
                        <span>With {a.name} <span className="rounded bg-gray-100 px-1.5 text-[11px] font-semibold text-gray-700">add-on</span></span>
                        <span>{a.qty} × {money(a.price)}</span>
                      </li>
                    ))}
                    {(it.declined || []).map((d) => (
                      <li key={`no-${d.addon}`} className="font-semibold">Without {d.name}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-1 border-t pt-3 text-sm">
            <div className="flex justify-between"><span>Subtotal</span><span>{money(order.subtotal)}</span></div>
            {order.addonsTotal > 0 && (
              <div className="flex justify-between"><span>Add-ons</span><span>{money(order.addonsTotal)}</span></div>
            )}
            {order.discount > 0 && (
              <div className="flex justify-between text-green-700"><span>Discount</span><span>− {money(order.discount)}</span></div>
            )}
            <div className="flex justify-between"><span>Delivery</span><span>{money(order.deliveryFee)}</span></div>
            <div className="flex justify-between text-base font-bold"><span>Total (cash on delivery)</span><span>{money(order.total)}</span></div>
          </div>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 font-semibold">Change status
            {done > 0 && <span key={done} className="nx-a-check h-5 w-5 place-items-center rounded-full bg-green-600 text-xs text-white" aria-label="Status saved">✓</span>}
          </h3>
          <div className="flex flex-wrap gap-2">
            {STATUSES.map((s) => (
              <button key={s.value} disabled={busy || s.value === order.status}
                onClick={() => changeStatus(s.value)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  s.value === order.status ? `${s.color} ring-2 ring-current` : 'border hover:bg-gray-100'
                } disabled:opacity-60`}>
                {s.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-gray-500">Cancelling an order puts its items back in stock. "Failed / returned" asks for the reason and whether to return the units.</p>
        </section>

        <EditLog order={order} />

        <PhoneHistory order={order} />

        <Attribution order={order} />
        <ReceiptPanel order={order} />
        <CostsPanel order={order} onChanged={onChanged} />

        <section className="mb-5">
          <h3 className="mb-2 font-semibold">Private notes</h3>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3}
            className="w-full rounded-lg border p-2 text-sm outline-none focus:ring-2 focus:ring-gray-900" />
          <button onClick={saveNote} className="mt-2 rounded-lg px-4 py-2 text-sm bg-accent font-bold text-white hover:bg-accent-hover">
            Save note
          </button>
        </section>

        <section>
          <h3 className="mb-2 font-semibold">History</h3>
          <ul className="space-y-1 text-xs text-gray-600">
            {[...order.statusHistory].reverse().map((h, i) => (
              <li key={i}>{fmtDate(h.at)} · <b>{h.status}</b>{h.note ? ` · ${h.note}` : ''}{h.by ? ` · ${h.by}` : ''}</li>
            ))}
          </ul>
        </section>
      </motion.aside>
      <AnimatePresence>
        {failOpen && <FailedDialog title={`Delivery failed: ${order.orderNumber}`} onCancel={() => setFailOpen(false)} onConfirm={markFailed} />}
      </AnimatePresence>
    </motion.div>
  )
}

// ---------------- list ----------------

// Round 16: the filters (several values each) live in the page URL, so a reload, a shared link or coming back from an
// order keeps them. Every value is checked again by the server (utils/orderFilter.js).
const csv = (v) => (v || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 100)
const isId = (v) => /^[a-f0-9]{24}$/i.test(v)
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
// order sources (the real list): website, the manual ones, a recovered unfinished checkout. other = older links
// (everything that is not the website), accepted but not offered.
const SOURCE_OPTS = [['website', 'Website'], ['manual', 'Manual (all)'], ['whatsapp', 'WhatsApp'], ['messenger', 'Messenger'], ['instagram', 'Instagram'], ['phone', 'Phone'], ['recovered', 'Recovered checkout']]
// the last filters of the list (this tab only). Coming back from an order (Edit > Back / Cancel link to ?open=<id>)
// the URL has no filters: they are taken from here, so the list is the same as when you left it.
const LAST_KEY = 'nx_orders_filters'
function startParams() {
  const now = new URLSearchParams(window.location.search)
  const keys = [...now.keys()].filter((k) => k !== 'open')
  if (keys.length || !now.has('open')) return now
  try {
    const saved = new URLSearchParams(session.get(LAST_KEY) || '')
    if (now.get('open')) saved.set('open', now.get('open'))
    return saved
  } catch { return now }
}
const sourceName = (v) => (v === 'other' ? 'Not the website' : SOURCE_OPTS.find(([k]) => k === v)?.[1] || v)


export default function Orders() {
  // filters that can come from the URL (Today panel on the Dashboard): ?status=a,b&overdue=1&failedFrom=YYYY-MM-DD
  const [urlStart] = useState(startParams)
  const [statuses, setStatuses] = useState(() => csv(urlStart.get('status')).filter((x) => STATUSES.some((st) => st.value === x)))
  const [special, setSpecial] = useState(() => ({ overdue: urlStart.get('overdue') === '1', failedFrom: /^\d{4}-\d{2}-\d{2}$/.test(urlStart.get('failedFrom') || '') ? urlStart.get('failedFrom') : '' }))
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') || '') // ?q= from the quick search / Today panel
  const [zone, setZone] = useState(() => (urlStart.get('zone') || '').slice(0, 40))
  // delivery areas (several): keys of the list, "other", "none"; ?area=a,b from the URL; sort by area (A-Z / Z-A)
  const [areas, setAreas] = useState(() => (urlStart.get('area') || '').split(',').filter((k) => /^[a-z0-9-]{1,60}$/.test(k)).slice(0, 100))
  const [sort, setSort] = useState(() => (['area', '-area'].includes(urlStart.get('sort')) ? urlStart.get('sort') : ''))
  const [sources, setSources] = useState(() => csv(urlStart.get('source')).filter((x) => x === 'other' || SOURCE_OPTS.some(([k]) => k === x)))
  const [adFilter, setAdFilter] = useState(() => (urlStart.get('campaign') ? `c:${urlStart.get('campaign')}` : urlStart.get('ad') ? `a:${urlStart.get('ad')}` : '')) // "c:<campaign>" or "a:<ad>"
  const [adOptions, setAdOptions] = useState({ campaigns: [], ads: [] })
  const [angles, setAngles] = useState(() => csv(urlStart.get('angle')).map((x) => x.toLowerCase()))
  const [eventIds, setEventIds] = useState(() => csv(urlStart.get('event')).filter(isId))
  const [events, setEvents] = useState([])
  const [angleOptions, setAngleOptions] = useState([])
  const [from, setFrom] = useState(() => (isDay(urlStart.get('from')) ? urlStart.get('from') : ''))
  const [to, setTo] = useState(() => (isDay(urlStart.get('to')) ? urlStart.get('to') : ''))
  // products (several): an order matches when it contains ANY of them, or ALL of them with the switch on
  const [productIds, setProductIds] = useState(() => csv(urlStart.get('product')).filter(isId))
  const [productAll, setProductAll] = useState(() => urlStart.get('productMode') === 'all')
  const [reasons, setReasons] = useState(() => csv(urlStart.get('reason')).filter((x) => x === 'any' || FAIL_REASONS.some((f) => f.value === x))) // failed reasons ('any' = every failed order with a reason)
  const [flaggedOnly, setFlaggedOnly] = useState(() => urlStart.get('flagged') === '1')
  const [bulkFail, setBulkFail] = useState(false)
  const [prodOpts, setProdOpts] = useState({ key: null, list: [] })
  const [needOpts, setNeedOpts] = useState(() => csv(urlStart.get('product')).length > 0) // the product list is only loaded once the filter is opened (or a product is chosen)
  const [panelOpen, setPanelOpen] = useState(false) // "Filters" panel on narrow screens
  const panelRef = useRef(null)
  useDialogFocus(panelRef, panelOpen)
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ items: [], pages: 1, total: 0 })
  // new orders announced while this page is open (event nx:new-order from OrderToasts): their row slides in at the
  // top with a soft blue flash, ONCE per order id in this tab (lib/motion.js claimNew); the rows below move down smoothly
  const [fresh, setFresh] = useState(() => new Set())
  const announced = useRef(new Set())
  const [counts, setCounts] = useState({})
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [picked, setPicked] = useState(() => new Set())
  const [bulkStatus, setBulkStatus] = useState('confirmed')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [exporting, setExporting] = useState(false)

  // dates are Qatar time (UTC+3)
  const fromIso = from ? new Date(`${from}T00:00:00+03:00`).toISOString() : ''
  const toIso = to ? new Date(`${to}T23:59:59.999+03:00`).toISOString() : ''

  // the filters as URL parameters (shared by the list, the product counts and the Excel export)
  const filterParams = useCallback(({ searchKey = 'q', skipProduct = false } = {}) => {
    const params = new URLSearchParams()
    if (statuses.length) params.set('status', statuses.join(','))
    if (q.trim()) params.set(searchKey, q.trim())
    if (zone.trim()) params.set('zone', zone.trim())
    if (areas.length) params.set('area', areas.join(','))
    if (sources.length) params.set('source', sources.join(','))
    if (adFilter.startsWith('c:')) params.set('campaign', adFilter.slice(2))
    if (adFilter.startsWith('a:')) params.set('ad', adFilter.slice(2))
    if (angles.length) params.set('angle', angles.join(','))
    if (eventIds.length) params.set('event', eventIds.join(','))
    if (fromIso) params.set('from', fromIso)
    if (toIso) params.set('to', toIso)
    if (productIds.length && !skipProduct) {
      params.set('product', productIds.join(','))
      if (productAll && productIds.length > 1) params.set('productMode', 'all')
    }
    if (reasons.length) params.set('reason', reasons.join(','))
    if (flaggedOnly) params.set('flagged', '1')
    if (special.overdue) params.set('overdue', '1')
    if (special.failedFrom) params.set('failedFrom', special.failedFrom)
    return params
  }, [statuses, q, zone, areas, sources, adFilter, angles, eventIds, fromIso, toIso, productIds, productAll, reasons, flaggedOnly, special])

  const load = useCallback(async () => {
    setLoading(true)
    const params = filterParams()
    params.set('page', page)
    params.set('limit', 30)
    if (sort) params.set('sort', sort)
    try {
      const next = await api(`/orders?${params}`)
      const arrived = claimNew(next.items.map((o) => String(o._id)).filter((id) => announced.current.has(id)))
      arrived.forEach((id) => announced.current.delete(id))
      setFresh(new Set(arrived))
      setData(next)
    } finally {
      setLoading(false)
    }
  }, [filterParams, page, sort])
  // the chip names of the areas in the URL (the filter list loads them)
  const [, setAreaNames] = useState(0)
  // the area names (chips, order details: municipality) come from the server list, loaded once
  useEffect(() => { loadAdminAreas().then(() => setAreaNames((n) => n + 1)).catch(() => {}) }, [])

  // products for the Product filter, with their number of orders under the other filters
  const optsKey = filterParams({ skipProduct: true }).toString()
  useEffect(() => {
    if (!needOpts) return
    let cancelled = false
    const t = setTimeout(() => {
      api(`/orders/product-options?${optsKey}`)
        .then((list) => { if (!cancelled) setProdOpts({ key: optsKey, list }) })
        .catch(() => {})
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [needOpts, optsKey])
  const optsLoading = prodOpts.key !== optsKey

  useEffect(() => {
    api('/events').then((list) => setEvents(list.filter((e) => e.orders > 0 || e.status === 'live'))).catch(() => {})
  }, [])

  useEffect(() => {
    api('/orders/by-angle?days=90')
      .then((d) => setAngleOptions([...new Set(d.rows.map((r) => r.slug).filter(Boolean))]))
      .catch(() => {})
  }, [])

  // campaigns and ads seen in the last 90 days, for the filter
  useEffect(() => {
    api('/orders/by-ad?days=90').then((d) => {
      const campaigns = new Map()
      const ads = new Map()
      for (const r of d.rows) {
        const c = r.campaignId || r.campaign
        if (c) campaigns.set(c, r.campaign ? `${r.campaign}${r.campaignId ? ` (#${r.campaignId})` : ''}` : `#${r.campaignId}`)
        const a = r.adId || r.ad
        if (a) ads.set(a, r.ad ? `${r.ad}${r.adId ? ` (#${r.adId})` : ''}` : `#${r.adId}`)
      }
      setAdOptions({ campaigns: [...campaigns], ads: [...ads] })
    }).catch(() => {})
  }, [])

  const loadCounts = useCallback(() => {
    api('/orders/stats')
      .then((d) => setCounts(Object.fromEntries(d.byStatus.map((b) => [b._id, b.count]))))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  useEffect(() => { loadCounts() }, [loadCounts])

  // a new website order: the list and the counts load again at once
  useEffect(() => {
    const on = (e) => {
      for (const id of e.detail?.ids || []) announced.current.add(String(id))
      load()
      loadCounts()
    }
    window.addEventListener('nx:new-order', on)
    return () => window.removeEventListener('nx:new-order', on)
  }, [load, loadCounts])
  // the smooth push: rows already on screen start where they were and slide to their new place (transform only)
  const tbody = useRef(null)
  const rowTops = useRef(new Map())
  useLayoutEffect(() => {
    const tb = tbody.current
    if (!tb) return
    const base = tb.getBoundingClientRect().top
    const now = new Map([...tb.querySelectorAll('tr[data-row-id]')].map((tr) => [tr.dataset.rowId, { tr, top: tr.getBoundingClientRect().top - base }]))
    if (fresh.size && !reduced()) {
      for (const [id, { tr, top }] of now) {
        const old = rowTops.current.get(id)
        if (old === undefined || Math.abs(old - top) < 1 || fresh.has(id)) continue
        tr.classList.remove('nx-row-push')
        tr.style.transform = `translateY(${old - top}px)`
        void tr.offsetHeight // start from the old place
        tr.classList.add('nx-row-push')
        tr.style.transform = ''
        tr.addEventListener('transitionend', () => tr.classList.remove('nx-row-push'), { once: true })
      }
    }
    rowTops.current = new Map([...now].map(([id, r]) => [id, r.top]))
  }, [data, fresh])

  // opened from a "new order" notification: /admin/orders?open=<id>
  const [params, setParams] = useSearchParams()
  const openId = params.get('open')
  useEffect(() => {
    if (!openId) return
    // only the request that is still current opens the drawer AND removes ?open= (a cancelled one must not remove it,
    // or the current one is cancelled too before it answers)
    let live = true
    api(`/orders/${openId}`)
      .then((o) => { if (live) setSelected(o) })
      .catch(() => {})
      .finally(() => {
        if (!live) return
        // from the URL as it is NOW (the filters may have been written into it meanwhile)
        // React Router hands the function the params of an older render: read the live address bar instead
        const next = new URLSearchParams(window.location.search)
        next.delete('open')
        setParams(next, { replace: true })
      })
    return () => { live = false }
  }, [openId]) // eslint-disable-line react-hooks/exhaustive-deps

  // the filters in the page URL (replace: no extra history step per click); ?open= is left as it is
  const pageQuery = (() => {
    const n = new URLSearchParams()
    if (statuses.length) n.set('status', statuses.join(','))
    if (q.trim()) n.set('q', q.trim())
    if (zone.trim()) n.set('zone', zone.trim())
    if (areas.length) n.set('area', areas.join(','))
    if (sources.length) n.set('source', sources.join(','))
    if (adFilter.startsWith('c:')) n.set('campaign', adFilter.slice(2))
    if (adFilter.startsWith('a:')) n.set('ad', adFilter.slice(2))
    if (angles.length) n.set('angle', angles.join(','))
    if (eventIds.length) n.set('event', eventIds.join(','))
    if (from) n.set('from', from)
    if (to) n.set('to', to)
    if (productIds.length) n.set('product', productIds.join(','))
    if (productAll && productIds.length > 1) n.set('productMode', 'all')
    if (reasons.length) n.set('reason', reasons.join(','))
    if (flaggedOnly) n.set('flagged', '1')
    if (special.overdue) n.set('overdue', '1')
    if (special.failedFrom) n.set('failedFrom', special.failedFrom)
    if (sort) n.set('sort', sort)
    return n.toString()
  })()
  useEffect(() => {
    const next = new URLSearchParams(pageQuery)
    if (params.get('open')) next.set('open', params.get('open'))
    try { session.set(LAST_KEY, pageQuery) } catch { /* private mode: the URL still keeps them */ }
    if (next.toString() !== params.toString()) setParams(next, { replace: true })
  }, [pageQuery]) // eslint-disable-line react-hooks/exhaustive-deps

  function onChanged(updated) {
    setSelected(updated)
    setData((d) => ({ ...d, items: d.items.map((o) => (o._id === updated._id ? updated : o)) }))
    loadCounts()
  }

  const reset = (fn) => (e) => { fn(e.target.value); setPage(1); setPicked(new Set()) }

  function quickRange(kind) {
    setPage(1)
    setPicked(new Set())
    if (kind === 'today') { setFrom(qToday()); setTo(qToday()) }
    else if (kind === 'week') { setFrom(qWeekStart()); setTo(qToday()) }
    else { setFrom(''); setTo('') }
  }
  const range = !from && !to ? 'all' : from === qToday() && to === qToday() ? 'today' : from === qWeekStart() && to === qToday() ? 'week' : 'custom'

  // selection
  const pageIds = data.items.map((o) => o._id)
  const allPicked = pageIds.length > 0 && pageIds.every((id) => picked.has(id))
  const toggle = (id) => setPicked((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id); else n.add(id)
    return n
  })
  const toggleAll = () => setPicked((s) => {
    const n = new Set(s)
    if (allPicked) pageIds.forEach((id) => n.delete(id)); else pageIds.forEach((id) => n.add(id))
    return n
  })

  async function applyBulk(extra) {
    // "Failed / returned" first asks for one reason for all the ticked orders
    if (bulkStatus === 'returned' && !extra) return setBulkFail(true)
    const label = STATUSES.find((s) => s.value === bulkStatus)?.label
    if (!extra && !confirm(`Change ${picked.size} order(s) to "${label}"?`)) return
    setBulkBusy(true)
    try {
      const r = await api('/orders/bulk-status', { method: 'PATCH', body: { ids: [...picked], status: bulkStatus, ...(extra || {}) } })
      if (bulkStatus === 'delivered' && r.changed) goalAlertsSoon()
      setBulkFail(false)
      alert(`${r.changed} order(s) changed${r.skipped ? `, ${r.skipped} already had that status` : ''}${r.failed?.length ? `. Not changed: ${r.failed.join(' · ')}` : ''}.`)
      setPicked(new Set())
      await load()
      loadCounts()
    } catch (e) {
      alert(e.message)
    } finally {
      setBulkBusy(false)
    }
  }

  async function exportExcel(onlyPicked = false) {
    setExporting(true)
    try {
      const params = onlyPicked ? new URLSearchParams({ ids: [...picked].join(',') }) : filterParams({ searchKey: 'search' })
      const name = onlyPicked
        ? `orders-selected-${qToday()}.xlsx`
        : `orders-${statuses.length ? statuses.join('-') : 'all'}${zone.trim() ? `-zone${zone.trim()}` : ''}${productIds.length ? '-product' : ''}-${qToday()}.xlsx`
      await downloadFile(`/exports/orders.xlsx?${params}`, name)
    } catch (e) {
      alert(e.message)
    } finally {
      setExporting(false)
    }
  }

  const box = 'h-10 rounded-lg border bg-a-card px-3 text-sm outline-none focus:ring-2 focus:ring-gray-900'
  const pickF = (fn) => (v) => { fn(v); setPage(1); setPicked(new Set()) }
  const noop = () => {}

  const rangeLabel = range === 'all' ? '' : range === 'today' ? 'Today' : range === 'week' ? 'This week' : `${from || '…'} → ${to || '…'}`
  const adLabel = adFilter && (adOptions.campaigns.concat(adOptions.ads).find(([v]) => v === adFilter.slice(2))?.[1] || adFilter.slice(2))
  const eventName = (id) => events.find((e) => e._id === id)?.name?.en || 'Sales event'
  const prodName = (id) => prodOpts.list.find((x) => x.id === id)?.name || 'Product'
  const statusName = (v) => STATUSES.find((st) => st.value === v)?.label || v
  const reasonName = (v) => (v === 'any' ? 'Failed, any reason' : `Failed: ${reasonLabel(v)}`)
  const hasMore = true // the Flagged and campaign filters are always there
  const moreCount = [adFilter, flaggedOnly].filter(Boolean).length
  // the options of the multi-select filters (inside one filter: OR; between filters: AND)
  const statusOpts = STATUSES.map((st) => ({ value: st.value, label: st.label, count: counts[st.value] || 0 }))
  const productOpts = [...prodOpts.list].sort((a, b) => (b.orders || 0) - (a.orders || 0) || a.name.localeCompare(b.name))
    .map((x) => ({ value: x.id, label: x.name, search: x.nameAr, image: x.image || '', count: x.orders || 0, sub: x.active === false ? 'hidden in store' : undefined }))
  // a product chosen from a link but not in the list yet (still loading) stays choosable
  for (const id of productIds) if (!productOpts.some((o) => o.value === id)) productOpts.unshift({ value: id, label: prodName(id), image: '' })
  const sourceOpts = [...SOURCE_OPTS, ...(sources.includes('other') ? [['other', 'Not the website (older link)']] : [])].map(([v, l]) => ({ value: v, label: l }))
  const reasonOpts = [{ value: 'any', label: 'Failed, any reason' }, ...FAIL_REASONS.map((f) => ({ value: f.value, label: `Failed: ${f.label}` }))]
  const angleOpts = [{ value: 'none', label: 'No angle' }, ...[...new Set([...angleOptions, ...angles.filter((x) => x !== 'none')])].map((x) => ({ value: x, label: `angle: ${x}` }))]
  const eventOpts = [...events.map((e) => ({ value: e._id, label: e.name?.en || 'Sales event', sub: e.startDate })), ...eventIds.filter((id) => !events.some((e) => e._id === id)).map((id) => ({ value: id, label: 'Sales event' }))]
  const allProductsSwitch = productIds.length > 1 && (
    <label className="flex min-h-11 items-center gap-2 px-1 text-sm">
      <input type="checkbox" checked={productAll} onChange={(e) => pickF(setProductAll)(e.target.checked)} className="h-4 w-4 accent-a-blue" data-product-all />
      Order must contain all selected products
    </label>
  )
  const productHint = productIds.length > 1 ? (productAll ? 'Orders that contain ALL the chosen products.' : 'Orders that contain ANY of the chosen products.') : 'Number = orders with this product under the other filters.'

  // active filters, shown as removable chips under the bar (one chip per value)
  const drop = (list, set, v) => () => pickF(set)(list.filter((x) => x !== v))
  const active = [
    q.trim() && { key: 'q', label: `Search: ${q.trim()}`, clear: () => pickF(setQ)('') },
    ...statuses.map((v) => ({ key: `status-${v}`, label: `Status: ${statusName(v)}`, clear: drop(statuses, setStatuses, v) })),
    zone.trim() && { key: 'zone', label: `Zone ${zone.trim()}`, clear: () => pickF(setZone)('') },
    ...areas.map((k) => ({ key: `area-${k}`, label: `Area: ${areaFilterLabel(k)}`, clear: drop(areas, setAreas, k) })),
    ...productIds.map((id) => ({ key: `product-${id}`, label: `Product: ${prodName(id)}`, clear: drop(productIds, setProductIds, id) })),
    productAll && productIds.length > 1 && { key: 'productAll', label: 'Must contain all products', clear: () => pickF(setProductAll)(false) },
    ...sources.map((v) => ({ key: `source-${v}`, label: `Source: ${sourceName(v)}`, clear: drop(sources, setSources, v) })),
    range !== 'all' && { key: 'date', label: `Date: ${rangeLabel}`, clear: () => quickRange('all') },
    adFilter && { key: 'ad', label: `${adFilter.startsWith('c:') ? 'Campaign' : 'Ad'}: ${adLabel}`, clear: () => pickF(setAdFilter)('') },
    ...angles.map((v) => ({ key: `angle-${v}`, label: v === 'none' ? 'No angle' : `Angle: ${v}`, clear: drop(angles, setAngles, v) })),
    ...eventIds.map((id) => ({ key: `event-${id}`, label: `Event: ${eventName(id)}`, clear: drop(eventIds, setEventIds, id) })),
    ...reasons.map((v) => ({ key: `reason-${v}`, label: reasonName(v), clear: drop(reasons, setReasons, v) })),
    flaggedOnly && { key: 'flagged', label: 'Flagged only', clear: () => pickF(setFlaggedOnly)(false) },
    special.overdue && { key: 'overdue', label: 'Overdue (older than 2 days, not delivered)', clear: () => pickF(setSpecial)((x) => ({ ...x, overdue: false })) },
    special.failedFrom && { key: 'failedFrom', label: `Failed since ${special.failedFrom}`, clear: () => pickF(setSpecial)((x) => ({ ...x, failedFrom: '' })) },
  ].filter(Boolean)
  const filterCount = active.filter((f) => f.key !== 'q').length

  function clearAll() {
    setFrom(''); setTo(''); setZone(''); setAreas([]); setSources([]); setAdFilter(''); setAngles([]); setEventIds([])
    setQ(''); setStatuses([]); setProductIds([]); setProductAll(false); setReasons([]); setFlaggedOnly(false); setSpecial({ overdue: false, failedFrom: '' }); setPage(1); setPicked(new Set())
  }

  // the content of the filters that are not multi-select (dropdowns, and the "Filters" panel on narrow screens)
  const zoneBody = (close, autoFocus = true) => (
    <form onSubmit={(e) => { e.preventDefault(); close() }} className="p-1">
      <input autoFocus={autoFocus} value={zone} onChange={reset(setZone)} placeholder="Zone no., e.g. 55" inputMode="numeric"
        aria-label="Zone number" className={`${box} w-full`} />
      <p className="mt-1.5 text-xs text-gray-500">Orders delivered to this zone number.</p>
    </form>
  )
  const areaBody = (autoFocus = true) => <AreaFilter value={areas} onChange={pickF(setAreas)} autoFocus={autoFocus} />
  const dateBody = (close) => (
    <div>
      {[['all', 'All time'], ['today', 'Today'], ['week', 'This week']].map(([k, l]) => (
        <MenuOption key={k} selected={range === k} onClick={() => { quickRange(k); close() }}>{l}</MenuOption>
      ))}
      <div className="mt-2 grid grid-cols-2 gap-2 border-t px-1 pt-2">
        <label className="text-xs text-gray-600">From
          <input type="date" value={from} onChange={reset(setFrom)} className={`${box} mt-1 w-full px-2`} />
        </label>
        <label className="text-xs text-gray-600">To
          <input type="date" value={to} onChange={reset(setTo)} className={`${box} mt-1 w-full px-2`} />
        </label>
      </div>
    </div>
  )
  const moreBody = () => (
    <div className="space-y-3 p-1">
      <label className="flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm">
        <input type="checkbox" checked={flaggedOnly} onChange={(e) => pickF(setFlaggedOnly)(e.target.checked)} />
        Flagged only <span className="text-xs text-gray-500">(failed before, duplicate, blocked)</span>
      </label>
      {(adOptions.campaigns.length > 0 || adOptions.ads.length > 0 || adFilter) && (
        <label className="block text-xs text-gray-600">Campaign or ad (one)
          <select value={adFilter} onChange={reset(setAdFilter)} className={`${box} mt-1 w-full`}>
            <option value="">All campaigns and ads</option>
            {adOptions.campaigns.length > 0 && (
              <optgroup label="Campaign">
                {adOptions.campaigns.map(([v, l]) => <option key={`c${v}`} value={`c:${v}`}>{l}</option>)}
              </optgroup>
            )}
            {adOptions.ads.length > 0 && (
              <optgroup label="Ad">
                {adOptions.ads.map(([v, l]) => <option key={`a${v}`} value={`a:${v}`}>{l}</option>)}
              </optgroup>
            )}
          </select>
        </label>
      )}
    </div>
  )
  // the multi-select filters: [label, options, value, setter, extra props]
  const multis = [
    ['Status', statusOpts, statuses, setStatuses, { badge: statuses.length ? 0 : counts.new, width: 'w-72' }],
    ['Product', productOpts, productIds, setProductIds, { loading: optsLoading, onOpen: () => setNeedOpts(true), searchLabel: 'Search products', extra: allProductsSwitch, hint: productHint, width: 'w-80' }],
    ['Source', sourceOpts, sources, setSources, { width: 'w-64' }],
    ['Failed reason', reasonOpts, reasons, setReasons, { width: 'w-72' }],
    ...(angleOptions.length || angles.length ? [['Angle', angleOpts, angles, setAngles, { width: 'w-64' }]] : []),
    ...(events.length || eventIds.length ? [['Sales event', eventOpts, eventIds, setEventIds, { width: 'w-72', align: 'end' }]] : []),
  ]

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Orders</h1>
          <p className="text-sm text-gray-500">Click an order to open it; tick orders to change or export several at once.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/delivery" className="flex h-10 items-center gap-2 rounded-lg border bg-a-card px-4 text-sm font-semibold hover:bg-gray-100">
            <Truck size={16} /> Delivery sheet
          </Link>
          <button onClick={() => exportExcel(false)} disabled={exporting}
            className="flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-60 nx-btn-primary">
            <Download size={16} /> {exporting ? 'Preparing…' : 'Export to Excel'}
          </button>
        </div>
      </div>

      {/* Filter bar: search, then the filters as compact dropdowns (one "Filters" button on narrow screens) */}
      <div className="flex items-start gap-2">
        <label className="relative min-w-0 flex-1 xl:w-64 xl:flex-none">
          <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input value={q} onChange={reset(setQ)} placeholder="Name, phone or order no." aria-label="Search orders"
            className={`${box} w-full ps-9`} />
        </label>
        <div className="hidden min-w-0 flex-1 flex-wrap items-center gap-2 xl:flex">
          {multis.slice(0, 1).map(([label, opts, value, set, extra]) => <MultiSelect key={label} label={label} options={opts} value={value} onChange={pickF(set)} {...extra} />)}
          <FilterMenu label="Zone" value={zone.trim()} active={!!zone.trim()} width="w-56">
            {({ close }) => zoneBody(close)}
          </FilterMenu>
          <FilterMenu label="Area" value={areas.length ? (areas.length === 1 ? areaFilterLabel(areas[0]) : `${areas.length} areas`) : ''} active={areas.length > 0} width="w-72">
            {() => areaBody()}
          </FilterMenu>
          {multis.slice(1).map(([label, opts, value, set, extra]) => <MultiSelect key={label} label={label} options={opts} value={value} onChange={pickF(set)} {...extra} />)}
          <FilterMenu label="Date" value={rangeLabel} active={range !== 'all'} width="w-72" align={hasMore ? 'start' : 'end'}>
            {({ close }) => dateBody(close)}
          </FilterMenu>
          {hasMore && (
            <FilterMenu label="More" value={moreCount ? String(moreCount) : ''} active={moreCount > 0} width="w-72" align="end">
              {() => moreBody()}
            </FilterMenu>
          )}
        </div>
        <button type="button" onClick={() => { setPanelOpen(true); setNeedOpts(true) }} aria-haspopup="dialog"
          className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-medium xl:hidden ${filterCount ? 'border-ink bg-ink text-white' : 'bg-a-card hover:bg-gray-100'}`}>
          <SlidersHorizontal size={16} aria-hidden="true" /> Filters
          {filterCount > 0 && <span className="rounded-full bg-white/20 px-1.5 text-xs font-bold">{filterCount}</span>}
          {!filterCount && counts.new > 0 && <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">{counts.new}</span>}
        </button>
      </div>

      {/* result count + active filters */}
      <div className="mb-4 mt-3 flex min-h-8 flex-wrap items-center gap-2" aria-live="polite">
        <span className="nx-card-hero me-1 inline-flex min-h-8 items-baseline gap-1 rounded-xl px-3 py-1 text-sm" data-hero data-total-orders><b className="text-lg font-extrabold tabular-nums">{data.total}</b> order{data.total === 1 ? '' : 's'}</span>
        {active.map((f) => <ActiveChip key={f.key} onRemove={f.clear}>{f.label}</ActiveChip>)}
        {active.length > 1 && (
          <button type="button" onClick={clearAll} className="min-h-11 px-1 text-sm font-semibold text-gray-600 underline hover:text-ink" data-clear-all>Clear all filters</button>
        )}
      </div>

      {/* narrow screens: all filters in one panel */}
      <AnimatePresence>
        {panelOpen && (
          <motion.div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setPanelOpen(false)}
            onKeyDown={(e) => e.key === 'Escape' && setPanelOpen(false)}>
            <motion.div ref={panelRef} role="dialog" aria-modal="true" aria-label="Filters" onClick={(e) => e.stopPropagation()}
              initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} transition={{ type: 'tween', duration: 0.2 }}
              className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-t-[20px] bg-a-card shadow-[var(--a-modal-shadow)] sm:rounded-[20px]">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <h2 className="text-lg font-bold">Filters</h2>
                <button onClick={() => setPanelOpen(false)} aria-label="Close filters" className="grid h-10 w-10 place-items-center rounded-lg hover:bg-gray-100"><X size={18} /></button>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
                {multis.map(([label, opts, value, set, extra]) => (
                  <section key={label}><h3 className="mb-1 text-sm font-semibold">{label}</h3>
                    <MultiSelectList options={opts} value={value} onChange={pickF(set)} loading={extra.loading} searchLabel={extra.searchLabel} extra={extra.extra} hint={extra.hint} autoFocus={false} />
                  </section>
                ))}
                <section><h3 className="mb-1 text-sm font-semibold">Zone</h3>{zoneBody(noop, false)}</section>
                <section><h3 className="mb-1 text-sm font-semibold">Area</h3>{areaBody(false)}</section>
                <section><h3 className="mb-1 text-sm font-semibold">Date</h3>{dateBody(noop)}</section>
                {hasMore && <section><h3 className="mb-1 text-sm font-semibold">More</h3>{moreBody()}</section>}
              </div>
              <div className="flex items-center gap-3 border-t px-4 py-3">
                {active.length > 0 && <button type="button" onClick={clearAll} className="min-h-11 text-sm underline">Clear all filters</button>}
                <button type="button" onClick={() => setPanelOpen(false)}
                  className="ms-auto h-11 rounded-lg px-5 text-sm font-semibold nx-btn-primary">
                  Show {data.total} order{data.total === 1 ? '' : 's'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bulk actions */}
      <AnimatePresence>
        {picked.size > 0 && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm text-white">
            <b>{picked.size} selected</b>
            <span className="mx-1 opacity-50">|</span>
            <label className="flex items-center gap-2">Change status to
              <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}
                className="rounded-lg bg-a-card px-2 py-1.5 text-ink">
                {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
            <button onClick={() => applyBulk()} disabled={bulkBusy}
              className="rounded-lg bg-a-card px-3 py-1.5 font-bold text-ink hover:bg-gray-100 disabled:opacity-60">
              {bulkBusy ? 'Saving…' : 'Apply'}
            </button>
            <button onClick={() => exportExcel(true)} disabled={exporting}
              className="flex items-center gap-1 rounded-lg border border-paper/40 px-3 py-1.5 hover:bg-white/10">
              <Download size={14} /> Export selected
            </button>
            <button onClick={() => openPrint(picked, 'slips')} className="flex items-center gap-1 rounded-lg border border-paper/40 px-3 py-1.5 hover:bg-white/10">
              <Printer size={14} /> Print packing slips
            </button>
            <button onClick={() => openPrint(picked, 'labels')} className="flex items-center gap-1 rounded-lg border border-paper/40 px-3 py-1.5 hover:bg-white/10">
              <Printer size={14} /> Print labels
            </button>
            <button onClick={() => setPicked(new Set())} className="ms-auto underline">Clear selection</button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Table with sticky header */}
      <div className="nx-card p-0 max-h-[70vh] overflow-auto">
        <table className="w-full min-w-[64rem] text-sm">
          <thead className="sticky top-0 z-10 bg-a-card shadow-[0_1px_0_var(--a-row-border)]">
            <tr className="text-xs text-gray-500">
              <th className="w-10 p-3 text-start">
                <input type="checkbox" checked={allPicked} onChange={toggleAll} aria-label="Select all orders on this page" />
              </th>
              <th className="p-3 text-start">Order</th>
              <th className="p-3 text-start">Customer</th>
              <th className="p-3 text-start" aria-sort={sort === 'area' ? 'ascending' : sort === '-area' ? 'descending' : 'none'}>
                <button type="button" onClick={() => { setSort((x) => (x === 'area' ? '-area' : x === '-area' ? '' : 'area')); setPage(1) }} data-sort-area
                  className="inline-flex min-h-8 items-center gap-1 font-semibold hover:underline" title="Sort by area (A-Z, Z-A, newest first)">
                  Area <span aria-hidden="true" className="text-xs text-gray-500">{sort === 'area' ? '▲' : sort === '-area' ? '▼' : '↕'}</span>
                </button>
              </th>
              <th className="p-3 text-start">Items</th>
              <th className="p-3 text-start">Ad</th>
              <th className="p-3 text-end">Total</th>
              <th className="p-3 text-start">Status</th>
              <th className="p-3 text-end"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody ref={tbody} className="nx-a-rows divide-y">
            {loading && data.items.length === 0 && [0, 1, 2, 3, 4].map((i) => (
              <tr key={i} className="animate-pulse">
                <td colSpan={9} className="p-3"><div className="h-10 rounded bg-gray-100" /></td>
              </tr>
            ))}
            {!loading && data.items.length === 0 && (
              <tr><td colSpan={9} className="p-6 text-center text-gray-500">No orders found.</td></tr>
            )}
            {data.items.map((o) => (
              <tr key={o._id} onClick={() => setSelected(o)} data-row-id={o._id} data-new={fresh.has(String(o._id)) ? '1' : undefined}
                className={`cursor-pointer align-top transition-colors hover:bg-gray-50 ${picked.has(o._id) ? 'bg-gray-100' : ''} ${fresh.has(String(o._id)) ? 'nx-row-new' : ''}`}>
                <td className="p-3" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={picked.has(o._id)} onChange={() => toggle(o._id)} aria-label={`Select ${o.orderNumber}`} />
                </td>
                <td className="p-3">
                  <div className="flex items-center gap-1.5 font-semibold">
                    {o.status === 'new' && <span className="h-2 w-2 rounded-full bg-red-500" aria-label="New" />}
                    {o.orderNumber}
                  </div>
                  <div className="text-xs text-gray-500">{fmtDate(o.createdAt)}</div>
                  {o.source && o.source !== 'website' && (
                    <span className="mt-1 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">{o.source}</span>
                  )}
                </td>
                <td className="p-3">
                  <div className="font-medium">{o.customer.name}</div>
                  <div className="text-xs text-gray-500" dir="ltr">{o.customer.phone}</div>
                </td>
                <td className="p-3 text-gray-700">
                  <AreaCell c={o.customer} />
                  {o.customer.zone && <div className="text-xs text-gray-500">Zone {o.customer.zone}</div>}
                </td>
                <td className="max-w-[16rem] p-3">
                  <div className="line-clamp-2 text-gray-800">{itemsSummary(o)}</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <FailureChip failure={o.failure} />
                    <FlagChips flags={o.flags} />
                    <ManualPriceChip order={o} />
                    <EditedChip order={o} />
                    <RecoveredChip order={o} />
                    <WhatsAppState order={o} />
                    <LocationState order={o} />
                  </div>
                </td>
                <td className="max-w-[12rem] p-3"><AdCell order={o} /></td>
                <td className="p-3 text-end font-semibold">{money(o.total)}</td>
                <td className="p-3"><StatusBadge status={o.status} /></td>
                <td className="whitespace-nowrap p-3 text-end" onClick={(e) => e.stopPropagation()}>
                  {canEdit(o) && (
                    <Link to={`/admin/orders/${o._id}/edit`} aria-label={`Edit ${o.orderNumber}`} title="Edit order"
                      className="me-1.5 inline-grid h-9 w-9 place-items-center rounded-full border bg-a-card text-ink hover:bg-gray-100" data-row-edit>
                      <Pencil size={15} aria-hidden="true" />
                    </Link>
                  )}
                  <a href={waLink(o)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${o.customer.name}`}
                    title="WhatsApp customer"
                    className="inline-grid h-9 w-9 place-items-center rounded-full bg-[#25D366] text-white hover:brightness-110">
                    <WhatsAppIcon size={18} />
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-gray-600">
        <span>{data.total} order(s)</span>
        <div className="flex items-center gap-2">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}
            className="rounded-lg border bg-a-card px-3 py-1.5 disabled:opacity-40">Previous</button>
          <span>{page} / {data.pages || 1}</span>
          <button disabled={page >= data.pages} onClick={() => setPage(page + 1)}
            className="rounded-lg border bg-a-card px-3 py-1.5 disabled:opacity-40">Next</button>
        </div>
      </div>

      <AnimatePresence>
        {selected && <Drawer key={selected._id} order={selected} onClose={() => setSelected(null)} onChanged={onChanged} />}
      </AnimatePresence>
      <AnimatePresence>
        {bulkFail && <FailedDialog count={picked.size} onCancel={() => setBulkFail(false)} onConfirm={(body) => applyBulk(body)} />}
      </AnimatePresence>
    </div>
  )
}
