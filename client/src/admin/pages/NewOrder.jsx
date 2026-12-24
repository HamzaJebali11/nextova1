import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Gift, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { money, STATUSES, statusInfo } from '../../lib/constants'
import AreaSelect from '../../store/components/AreaSelect'
import { useAreas, areaFeeOf } from '../../lib/areas'
import { isValidQatarPhone, normalizeQatarPhone } from '../../lib/phone'
import { overrideProblem, quoteOrder } from '../../lib/orderQuote'
import { bundleFor, bundlesFor, isBundleOnly } from '../../lib/pricing'
import { presetSize, pickBundle, stockOf } from '../../lib/bundles'
import { WhatsAppIcon } from '../../store/components/icons'
import { updatedSummaryLink } from '../whatsapp'

// ONE editor for four jobs (the same lines, prices and checks everywhere):
//   /admin/new-order                 Register an order (WhatsApp / phone / past sale)
//   /admin/new-order?from=<order>    Duplicate an order as a new one (a delivered / cancelled order cannot be edited)
//   /admin/orders/<id>/edit          Edit an order that is not delivered yet (Part 2)
//   /admin/leads/<id>/convert        Convert an unfinished checkout to an order (Part 3)
// Every line is priced AUTOMATICALLY with the storefront rules (lib/orderQuote.js -> lib/pricing.js: pack prices, option
// bundles, add-ons, free gifts, delivery free from the threshold). The server recalculates the same numbers when you save
// and ignores any price from this page. A price changed by hand ("Override price" on a line, or "Override total") always
// shows the automatic price next to it, needs a reason, and flags the order "Manual price".
const SOURCES = [['whatsapp', 'WhatsApp'], ['messenger', 'Messenger'], ['instagram', 'Instagram'], ['phone', 'Phone call'], ['other', 'Other']]
const inputCls = 'w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900'
const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)
// addons: { addonId: { qty } } (with), declined: { addonId: true } ("without", for "customer must choose" add-ons)
// bundle: the bundle size of a bundle-only product ('' = none; qty is then the NUMBER OF BUNDLES)
// the preselected bundle (lib/bundles.js, the product page's rule); none in stock = the first one (the admin sees
// "(not enough stock)" next to it)
const presetBundleOf = (p, v) => {
  const list = bundlesFor(p, v)
  return pickBundle(list, presetSize(p, v), stockOf(p, v)) || list[0] || null
}
const blankItem = () => ({ productId: '', variantName: '', bundle: '', qty: '1', cost: '', addons: {}, declined: {}, override: null })
const blankCustomer = { name: '', phone: '', area: '', areaKey: '', areaOther: '', zone: '', street: '', building: '', address: '', notes: '' }
const qtyOk = (v) => /^\d+$/.test(String(v)) && Number(v) >= 1 && Number(v) <= 1000
const isGift = (l) => l?.gift === true || (Number(l?.price) === 0 && / \(free gift\)$/.test(String(l?.name || '')))
const idOf = (v) => String(v?._id || v || '')
const r2 = (n) => Math.round(n * 100) / 100
// the area: a key of the server list (GET /areas) or "other" with a text; an older order keeps its area text (area)
// until you choose one from the list

// an order / lead -> the editor's lines (free gift lines are left out: they are added again by the price rules)
function linesOf(items, { keepOverride = true } = {}) {
  return (items || []).filter((l) => !isGift(l)).map((l) => ({
    ...blankItem(),
    productId: idOf(l.product),
    variantName: l.variantName || '',
    // a bundle line: the saved bundle size and number of bundles (qty saved on the order = pieces)
    bundle: l.bundle?.qty ? String(l.bundle.qty) : '',
    qty: String(l.bundle?.count || l.qty || 1),
    cost: l.cost === undefined ? '' : String(l.cost),
    addons: Object.fromEntries((l.addons || []).map((a) => [idOf(a.addon), { qty: String(a.qty || 1) }])),
    declined: Object.fromEntries((l.declined || []).map((d) => [idOf(d.addon), true])),
    override: keepOverride && l.priceOverride !== undefined && l.priceOverride !== null ? String(l.priceOverride) : null,
  }))
}
const customerOf = (c = {}) => ({
  ...blankCustomer,
  name: c.name || '', phone: c.phone && c.phone !== 'N/A' ? c.phone : '', area: c.area || '',
  areaKey: c.areaKey || '', areaOther: c.areaKey === 'other' ? c.areaOther || '' : '', areaNameEn: c.areaNameEn || '',
  zone: c.zone || '', street: c.street || '', building: c.building || '', address: c.address || '', notes: c.notes || '',
})

function Field({ label, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      {children}
    </label>
  )
}

export default function NewOrder() {
  const { orderId, leadId } = useParams()
  const [search] = useSearchParams()
  const fromId = search.get('from')
  const mode = orderId ? 'edit' : leadId ? 'convert' : 'new'
  const editing = mode === 'edit', converting = mode === 'convert'

  const [products, setProducts] = useState([])
  const [settings, setSettings] = useState({})
  const [past, setPast] = useState(false)
  const [date, setDate] = useState(today())
  const [source, setSource] = useState('whatsapp')
  const [status, setStatus] = useState('new')
  const [takeStock, setTakeStock] = useState(true)
  const [phoneOverride, setPhoneOverride] = useState(false)
  const [customer, setCustomer] = useState(blankCustomer)
  const [locationUrl, setLocationUrl] = useState('')
  const [items, setItems] = useState([blankItem()])
  const [discount, setDiscount] = useState('0')
  const [shippingCost, setShippingCost] = useState('0')
  const [totalOverride, setTotalOverride] = useState(null) // null = automatic total
  const [reason, setReason] = useState('')
  const [editReason, setEditReason] = useState('')
  const [confirmOut, setConfirmOut] = useState(false)
  const [adminNotes, setAdminNotes] = useState('')
  const [error, setError] = useState('')
  const [conflictLink, setConflictLink] = useState(null) // { id, orderNumber } of an existing order (converted already)
  const [stale, setStale] = useState(false) // the order changed since it was opened: reload
  const [done, setDone] = useState(null)
  const [busy, setBusy] = useState(false)
  const [source0, setSource0] = useState(null) // the order / lead this page was opened for
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const sending = useRef(false) // one save per press, even for two clicks in the same instant

  useEffect(() => {
    // every product (the list is paged by 100; at most 5 pages): an order may hold an older product
    let off = false
    ;(async () => {
      const first = await api('/products/admin/all?limit=100&page=1')
      let list = first.items || []
      for (let pg = 2; pg <= Math.min(first.pages || 1, 5); pg++) list = list.concat((await api(`/products/admin/all?limit=100&page=${pg}`)).items || [])
      if (!off) setProducts(list)
    })().catch(() => {})
    api('/settings/admin')
      .then((s) => {
        setSettings({ deliveryFee: Number(s.deliveryFee) || 0, freeDeliveryThreshold: Number(s.freeDeliveryThreshold) || 0, storeName: s.storeName })
        if (!orderId) setShippingCost(String(s.shippingCostPerOrder || 0))
      })
      .catch(() => {})
    return () => { off = true }
  }, [orderId])

  // the order (edit / duplicate) or the unfinished checkout (convert): the form starts from it
  useEffect(() => {
    const path = orderId ? `/orders/${orderId}` : leadId ? `/leads/${leadId}` : fromId ? `/orders/${fromId}` : null
    if (!path) return undefined
    let off = false
    api(path).then((d) => {
      if (off) return
      setSource0(d)
      setLoadError('')
      setStale(false)
      setDone(null)
      if (leadId) {
        setCustomer(customerOf({ name: d.name, phone: d.phone, area: d.area, areaKey: d.areaKey, areaOther: d.areaOther }))
        setItems(d.items?.length ? d.items.map((i) => ({ ...blankItem(), productId: i.missing ? '' : idOf(i.product), variantName: i.variantName || '', bundle: i.bundle ? String(i.bundle) : '', qty: String(i.qty || 1) })) : [blankItem()])
        return
      }
      setCustomer(customerOf(d.customer))
      setItems(linesOf(d.items, { keepOverride: !!orderId }).length ? linesOf(d.items, { keepOverride: !!orderId }) : [blankItem()])
      setDiscount(String(d.discount || 0))
      if (orderId) {
        setLocationUrl(d.location?.url || '')
        setTotalOverride(d.manualPrice?.totalOverride !== undefined && d.manualPrice?.totalOverride !== null ? String(d.manualPrice.totalOverride) : null)
        setReason(d.manualPrice?.on ? d.manualPrice.reason || '' : '')
        setConfirmOut(false)
        setEditReason('')
      } else {
        setAdminNotes(`Duplicated from ${d.orderNumber}`)
      }
    }).catch((e) => { if (!off) setLoadError(e.status === 404 ? 'Not found (it may have been deleted).' : e.message) })
    return () => { off = true }
  }, [orderId, leadId, fromId, reloadKey])

  function chooseMode(isPast) {
    setPast(isPast)
    setStatus(isPast ? 'delivered' : 'new')
    setTakeStock(!isPast)
    setDone(null)
  }

  const setC = (k, v) => setCustomer((c) => ({ ...c, [k]: v }))
  const setItem = (i, patch) => setItems((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  // changing the product or the option resets the line to the automatic price (no stale price)
  function pickProduct(i, id) {
    const p = products.find((x) => x._id === id)
    if (!p) return setItem(i, blankItem())
    const v = p.variants?.[0]
    // bundle-only: the preselected bundle of that option (as on the product page; you can change it), 1 bundle
    const b = isBundleOnly(p) ? presetBundleOf(p, v || null) : null
    setItem(i, { productId: id, variantName: v?.name || '', bundle: b ? String(b.qty) : '', ...(b ? { qty: '1' } : {}), cost: String(v?.cost ?? p.costPrice ?? 0), addons: {}, declined: {}, override: null })
  }
  function pickVariant(i, name) {
    const p = products.find((x) => x._id === items[i].productId)
    const v = p?.variants?.find((x) => x.name === name)
    // bundle-only: the preselected bundle of the new option (as on the product page)
    const b = p && isBundleOnly(p) ? presetBundleOf(p, v || null) : null
    const keep = b ? String(b.qty) : ''
    setItem(i, { variantName: name, ...(p && isBundleOnly(p) ? { bundle: keep } : {}), cost: String(v?.cost ?? p?.costPrice ?? 0), override: null })
  }
  const setAddon = (i, id, value) => setItems((list) => list.map((x, j) => {
    if (j !== i) return x
    const addons = { ...x.addons }, declined = { ...x.declined }
    delete addons[id]; delete declined[id]
    if (value === 'with') addons[id] = { qty: '1' }
    if (value === 'without') declined[id] = true
    return { ...x, addons, declined }
  }))
  const setAddonQty = (i, id, qty) => setItems((list) => list.map((x, j) => (j === i ? { ...x, addons: { ...x.addons, [id]: { qty } } } : x)))

  // the automatic prices, recalculated on every change (same rules as the storefront and the server)
  // the delivery fee of the chosen area (the server decides it again with the same rule)
  const { data: areas } = useAreas()
  const areaFee = areaFeeOf(areas, customer.areaKey)
  const quote = useMemo(() => quoteOrder(items.map((it) => ({ ...it, override: overrideProblem(it.override) ? null : it.override })), products, settings, {
    discount, totalOverride: overrideProblem(totalOverride) ? null : totalOverride, areaFee,
  }), [items, products, settings, discount, totalOverride, areaFee])
  const anyOverride = items.some((it) => it.override !== null) || totalOverride !== null
  const missingChoice = (it) => {
    const p = products.find((x) => x._id === it.productId)
    return (p?.addons || []).filter((a) => a.mustChoose && a.active !== false && !(typeof a.stock === 'number' && a.stock <= 0) && !it.addons[a._id] && !it.declined[a._id])
  }

  const order0 = editing ? source0 : null
  const locked = editing && order0 && ['delivered', 'cancelled', 'returned'].includes(order0.status)
  const isOut = editing && order0?.status === 'out_for_delivery'
  const checkoutTotal = converting && typeof source0?.total === 'number' ? source0.total : null
  const productsReady = products.length > 0

  function customerBody() {
    return {
      name: customer.name.trim(),
      phone: normalizeQatarPhone(customer.phone) || customer.phone.trim(),
      // a key of the list (the server sets the names), or the older order's area text as it was
      ...(customer.areaKey
        ? { areaKey: customer.areaKey, ...(customer.areaKey === 'other' ? { areaOther: customer.areaOther.trim().slice(0, 80) } : {}) }
        : { area: customer.area.trim() || undefined }),
      zone: customer.zone.trim() || undefined,
      street: customer.street.trim() || undefined,
      building: customer.building.trim() || undefined,
      address: customer.address.trim() || undefined,
      notes: customer.notes.trim() || undefined,
    }
  }
  // no price is sent: the server calculates it (an override is sent apart, with its reason)
  const itemsBody = (withCost) => items.map((it) => ({
    productId: it.productId,
    variantName: it.variantName || undefined,
    qty: Number(it.qty),
    ...(it.bundle && isBundleOnly(products.find((p) => p._id === it.productId)) ? { bundle: Number(it.bundle) } : {}),
    ...(it.override !== null ? { priceOverride: Number(it.override) } : {}),
    ...(withCost && it.cost !== '' ? { cost: Number(it.cost) } : {}),
    ...(Object.keys(it.addons).length ? { addons: Object.entries(it.addons).map(([id, a]) => ({ id, qty: Math.max(1, Math.round(Number(a.qty) || 1)) })) } : {}),
    ...(Object.keys(it.declined).length ? { declined: Object.keys(it.declined) } : {}),
  }))

  async function submit(e) {
    e.preventDefault()
    if (busy || sending.current) return
    setError('')
    setConflictLink(null)
    setDone(null)
    if (locked) return setError('This order can no longer be edited.')
    if (items.some((it) => !it.productId)) return setError('Choose a product for every item.')
    if (items.some((it) => !qtyOk(it.qty))) return setError('Enter a whole quantity from 1 to 1000 for every item.')
    if (items.some((it) => { const p = products.find((x) => x._id === it.productId); return p && isBundleOnly(p) && !bundleFor(p, p.variants?.find((v) => v.name === it.variantName) || null, it.bundle) })) {
      return setError('Choose a bundle for every product that is sold in bundles only.')
    }
    if (items.some((it) => it.productId && productsReady && !products.some((p) => p._id === it.productId))) return setError('A product of this order no longer exists. Choose another product for that line.')
    const miss = items.map(missingChoice).flat()
    if (miss.length) return setError(`Choose with or without ${miss[0].name?.en} (the customer must choose).`)
    const bad = [...items.map((it) => (it.override === null ? '' : overrideProblem(it.override))), totalOverride === null ? '' : overrideProblem(totalOverride)].find(Boolean)
    if (bad) return setError(bad)
    if (items.some((it) => it.override === '') || totalOverride === '') return setError('Enter the override price, or press Reset to use the automatic price.')
    if (anyOverride && reason.trim().length < 3) return setError('Give a short reason for the price you changed by hand.')
    if ((editing || converting) && !customer.phone.trim()) return setError('Enter the customer mobile number (ask the customer on WhatsApp if it is missing).')
    if (past && !date) return setError('Choose the date of the past sale.')
    if (isOut && !confirmOut) return setError('This order is already out for delivery: tick the box to confirm the change.')
    if (editing && locationUrl.trim() && !/^https:\/\/\S+$/i.test(locationUrl.trim())) return setError('The location link must be a full https:// link.')

    sending.current = true
    setBusy(true)
    try {
      const priceBits = {
        discount: quote.discount,
        ...(totalOverride !== null ? { totalOverride: Number(totalOverride) } : {}),
        ...(anyOverride ? { overrideReason: reason.trim() } : {}),
      }
      if (editing) {
        const res = await api(`/manual-orders/${orderId}`, {
          method: 'PUT',
          body: {
            version: order0.editVersion || 0, customer: customerBody(), phoneOverride, location: { url: locationUrl.trim() },
            items: itemsBody(false), ...priceBits, ...(editReason.trim() ? { editReason: editReason.trim() } : {}), confirmOut,
          },
        })
        setSource0(res.order) // the next edit starts from the saved order (new version)
        setConfirmOut(false)
        setEditReason('')
        setDone({ kind: 'edit', ...res })
      } else if (converting) {
        const res = await api(`/manual-orders/from-lead/${leadId}`, {
          method: 'POST',
          body: { customer: customerBody(), phoneOverride, items: itemsBody(false), ...priceBits, shippingCost: Number(shippingCost) || 0, ...(adminNotes.trim() ? { adminNotes: adminNotes.trim() } : {}) },
        })
        setDone({ kind: 'convert', ...res })
        setSource0((l) => (l ? { ...l, status: 'converted', converted: { order: res.id, orderNumber: res.orderNumber } } : l))
      } else {
        const res = await api('/manual-orders', {
          method: 'POST',
          body: {
            customer: customerBody(), items: itemsBody(true), ...priceBits,
            shippingCost: Number(shippingCost) || 0, status, source, date: past ? date : undefined, takeStock,
            adminNotes: adminNotes || undefined, phoneOverride,
          },
        })
        setDone({ kind: 'new', ...res })
        setCustomer(blankCustomer)
        setPhoneOverride(false)
        setItems([blankItem()])
        setDiscount('0')
        setTotalOverride(null)
        setReason('')
        setAdminNotes('')
      }
    } catch (err) {
      setError(err.details?.map((d) => `${d.field}: ${d.message}`).join(' · ') || err.message)
      if (err.status === 409 && editing && /changed since you opened it/.test(err.message)) setStale(true)
      if (err.status === 409 && err.data?.order) setConflictLink(err.data.order)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const title = editing ? `Edit order ${order0?.orderNumber || ''}` : converting ? 'Convert to order' : 'Register an order'
  const oldTotal = editing && order0 ? Number(order0.total) || 0 : null
  const diff = oldTotal !== null ? r2(quote.total - oldTotal) : 0

  if (loadError) {
    return (
      <div className="max-w-3xl space-y-4">
        <h1 className="text-2xl font-bold">{title}</h1>
        <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{loadError}</div>
        <Link to={converting ? '/admin/leads' : '/admin/orders'} className="inline-flex items-center gap-1 text-sm font-semibold underline"><ArrowLeft size={14} /> Back</Link>
      </div>
    )
  }
  if ((editing || converting || fromId) && !source0) {
    return <div className="max-w-3xl animate-pulse space-y-4" aria-busy="true"><div className="h-8 w-64 rounded bg-gray-200" /><div className="h-64 rounded-2xl bg-gray-200" /></div>
  }

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-5" data-new-order data-mode={mode} noValidate={editing || converting}>
      <div>
        {(editing || converting) && (
          <Link to={converting ? '/admin/leads' : `/admin/orders?open=${orderId}`} className="mb-1 inline-flex items-center gap-1 text-sm text-gray-600 hover:text-ink">
            <ArrowLeft size={14} aria-hidden="true" /> {converting ? 'Unfinished orders' : `Back to ${order0?.orderNumber}`}
          </Link>
        )}
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="text-sm text-gray-500">
          {editing
            ? 'Change the products, options, quantities, add-ons or customer details. Prices are recalculated with the storefront rules; stock is given back and taken again when you save.'
            : converting
              ? 'Check everything with the customer (they may have changed their mind on WhatsApp), then save. Prices are today’s storefront prices; stock is taken as for any order.'
              : 'For orders taken on WhatsApp, Messenger, or by phone, and for sales you made before the website existed. Prices are calculated automatically, as on the storefront.'}
        </p>
      </div>

      {editing && order0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-edit-status>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusInfo(order0.status).color}`}>{statusInfo(order0.status).label}</span>
          <span className="text-gray-500">{order0.source === 'website' ? 'Website order' : order0.source}</span>
          {order0.stockTaken === false && <span className="text-gray-500">· not taken from stock</span>}
        </div>
      )}
      {locked && (
        <div className="rounded-xl bg-gray-100 p-3 text-sm text-ink" role="alert" data-edit-locked>
          <b>{order0.orderNumber} is {statusInfo(order0.status).label.toLowerCase()}</b>: its lines, money and stock are final and can no longer be edited.
          <div className="mt-2"><Link to={`/admin/new-order?from=${order0._id}`} className="font-semibold underline">Duplicate as new order</Link></div>
        </div>
      )}
      {isOut && !locked && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="alert" data-edit-out>
          <div className="flex items-start gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>This order is already <b>out for delivery</b>. The driver may have the old items and total: tell them about the change.
              <label className="mt-2 flex items-center gap-2 font-semibold"><input type="checkbox" checked={confirmOut} onChange={(e) => setConfirmOut(e.target.checked)} /> I will tell the driver, save the change</label>
            </div>
          </div>
        </div>
      )}
      {converting && source0?.status === 'converted' && !done && (
        <div className="rounded-xl bg-gray-100 p-3 text-sm" role="alert">
          Already converted to <Link className="font-semibold underline" to={`/admin/orders?open=${idOf(source0.converted?.order)}`}>{source0.converted?.orderNumber}</Link>.
        </div>
      )}
      {converting && (source0?.items || []).some((i) => i.missing) && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="alert" data-lead-missing>
          A product of this unfinished checkout was deleted: {(source0.items || []).filter((i) => i.missing).map((i) => i.name).join(', ')}. Choose another product (or remove the line).
        </div>
      )}

      {!editing && !converting && (
        <div className="flex gap-2">
          <button type="button" onClick={() => chooseMode(false)} aria-pressed={!past}
            className={`rounded-full px-5 py-2 text-sm font-medium ${!past ? 'bg-gray-900 text-white' : 'border bg-white hover:bg-gray-100'}`}>
            New order
          </button>
          <button type="button" onClick={() => chooseMode(true)} aria-pressed={past}
            className={`rounded-full px-5 py-2 text-sm font-medium ${past ? 'bg-gray-900 text-white' : 'border bg-white hover:bg-gray-100'}`}>
            Past sale (already delivered)
          </button>
        </div>
      )}

      {past && (
        <div className="rounded-xl bg-gray-100 p-3 text-sm text-ink">
          Past sale mode: the order gets the date you choose, is marked delivered, does <b>not</b> change today's stock, and sends no messages.
          Its revenue and profit appear on that date in your dashboard.
        </div>
      )}

      {done && done.kind === 'new' && (
        <div className="rounded-xl bg-gray-100 p-3 text-sm text-ink" role="status" data-order-saved>
          Saved as <b>{done.orderNumber}</b> ({money(done.total)}{done.manualPrice ? `, manual price · automatic ${money(done.autoTotal)}` : ''}). You can add the next one below.{' '}
          <Link to="/admin/orders" className="font-semibold underline">See orders</Link>
        </div>
      )}
      {done && done.kind === 'convert' && (
        <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900" role="status" data-order-saved>
          Converted: order <b>{done.orderNumber}</b> ({money(done.total)}), status New, marked “Recovered”.{' '}
          <Link to={`/admin/orders?open=${done.id}`} className="font-semibold underline">Open the order</Link>
        </div>
      )}
      {done && done.kind === 'edit' && (
        <div className="space-y-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900" role="status" data-order-saved>
          <div>Saved. Total <b>{money(done.oldTotal)}</b> → <b>{money(done.newTotal)}</b> ({done.difference > 0 ? '+' : done.difference < 0 ? '−' : '±'}{money(Math.abs(done.difference))}).</div>
          <div className="flex flex-wrap gap-2">
            <a href={updatedSummaryLink(done.order, settings)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-3 py-2 font-semibold text-white hover:brightness-110" data-wa-summary>
              <WhatsAppIcon size={16} /> Send updated summary to customer on WhatsApp
            </a>
            <Link to={`/admin/orders?open=${orderId}`} className="inline-flex items-center rounded-lg border bg-white px-3 py-2 font-semibold text-ink hover:bg-gray-50">Back to the order</Link>
          </div>
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-red-50 p-3 text-sm text-red-600" role="alert" data-form-error>
          {error}
          {conflictLink && <> <Link className="font-semibold underline" to={`/admin/orders?open=${conflictLink.id}`}>Open {conflictLink.orderNumber}</Link></>}
          {stale && <> <button type="button" className="font-semibold underline" onClick={() => setReloadKey((k) => k + 1)}>Reload the order</button></>}
        </div>
      )}

      {!editing && !converting && (
        <section className="grid gap-3 rounded-2xl border bg-white p-5 shadow-sm sm:grid-cols-3">
          <Field label="Where did it come from?">
            <select className={inputCls} value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          {past && (
            <Field label="Date of the sale">
              <input type="date" required max={today()} className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          )}
          <Field label="Status">
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm sm:col-span-3">
            <input type="checkbox" checked={takeStock} onChange={(e) => setTakeStock(e.target.checked)} />
            Take these items from stock now
          </label>
        </section>
      )}

      <fieldset disabled={!!locked} className="contents">
        <section className="space-y-3 rounded-2xl border bg-white p-5 shadow-sm">
          <h2 className="font-semibold">Customer</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name *"><input required maxLength={80} className={inputCls} value={customer.name} onChange={(e) => setC('name', e.target.value)} data-customer-name /></Field>
            <Field label={past ? 'Mobile (optional for old sales)' : 'Mobile *'}>
              <input type="tel" inputMode="tel" autoComplete="off" dir="ltr" placeholder="5512 3456 or +974 5512 3456"
                className={inputCls} value={customer.phone} maxLength={24} aria-invalid={(editing || converting) && !customer.phone.trim()}
                onChange={(e) => { setC('phone', e.target.value); setPhoneOverride(false) }} data-customer-phone />
              {(editing || converting) && !customer.phone.trim() && <div className="mt-1 text-xs font-medium text-red-700">Required: ask the customer for their mobile number.</div>}
              {customer.phone.trim() && !isValidQatarPhone(customer.phone) && (
                <div className="mt-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
                  Not a valid Qatar mobile number (8 digits starting with 3, 5, 6 or 7).
                  <label className="mt-1 flex items-center gap-2 font-medium">
                    <input type="checkbox" checked={phoneOverride} onChange={(e) => setPhoneOverride(e.target.checked)} />
                    Use this number anyway
                  </label>
                </div>
              )}
              {isValidQatarPhone(customer.phone) && <div className="mt-1 text-xs text-gray-500">Saved as {normalizeQatarPhone(customer.phone)}</div>}
            </Field>
            <div>
              <AreaSelect label="Area" lang="en" inputCls={inputCls} savedName={customer.areaNameEn}
                value={{ areaKey: customer.areaKey, areaOther: customer.areaOther }}
                onChange={(v) => setCustomer((c) => ({ ...c, areaKey: v.areaKey, areaOther: v.areaOther, areaNameEn: '' }))} />
              {!customer.areaKey && customer.area && (
                <div className="mt-1 text-xs text-gray-500" data-old-area>Saved on this order: “{customer.area}” (older order, not from the list). Choose an area to change it.</div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Zone"><input className={inputCls} maxLength={10} value={customer.zone} onChange={(e) => setC('zone', e.target.value)} /></Field>
              <Field label="Street"><input className={inputCls} maxLength={10} value={customer.street} onChange={(e) => setC('street', e.target.value)} /></Field>
              <Field label="Building"><input className={inputCls} maxLength={10} value={customer.building} onChange={(e) => setC('building', e.target.value)} /></Field>
            </div>
            <Field label="Landmark / details" className="sm:col-span-2">
              <input className={inputCls} maxLength={300} value={customer.address} onChange={(e) => setC('address', e.target.value)} />
            </Field>
            {editing && (
              <Field label="Location link (Google Maps, https://…)" className="sm:col-span-2">
                <input type="url" inputMode="url" dir="ltr" className={inputCls} maxLength={500} value={locationUrl} onChange={(e) => setLocationUrl(e.target.value)} placeholder="https://maps.google.com/…" data-location-url />
              </Field>
            )}
            <Field label="Customer notes" className="sm:col-span-2">
              <input className={inputCls} maxLength={500} value={customer.notes} onChange={(e) => setC('notes', e.target.value)} />
            </Field>
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Items</h2>
            <button type="button" onClick={() => setItems((l) => [...l, blankItem()])} data-add-line
              className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-gray-100"><Plus size={16} /> Add item</button>
          </div>

          {items.map((it, i) => {
            const p = products.find((x) => x._id === it.productId)
            const gone = it.productId && productsReady && !p
            const q = quote.lines[i]
            const overBad = it.override !== null && it.override !== '' ? overrideProblem(it.override) : ''
            const showCost = !editing && !converting
            return (
              <div key={i} className={`grid gap-2 rounded-xl border p-3 ${showCost ? 'sm:grid-cols-[1fr_9rem_5rem_6rem_auto]' : 'sm:grid-cols-[1fr_9rem_5rem_auto]'}`} data-order-line={i}>
                <Field label="Product">
                  <select className={inputCls} value={gone ? '' : it.productId} onChange={(e) => pickProduct(i, e.target.value)} data-line-product aria-invalid={!!gone}>
                    <option value="">{gone ? 'Product deleted: choose another…' : 'Choose product…'}</option>
                    {products.map((x) => <option key={x._id} value={x._id}>{x.name.en} (stock {x.stock}){x.isActive === false ? ' (off)' : ''}</option>)}
                  </select>
                </Field>
                {p?.variants?.length > 0 ? (
                  <Field label="Option">
                    <select className={inputCls} value={it.variantName} onChange={(e) => pickVariant(i, e.target.value)} data-line-variant>
                      {!p.variants.some((v) => v.name === it.variantName) && <option value={it.variantName}>{it.variantName || 'Choose…'} (no longer exists)</option>}
                      {p.variants.map((v) => <option key={v.name} value={v.name}>{v.name}{v.price ? ` · ${money(v.price)}` : ''} · stock {v.stock ?? 0}{v.enabled === false ? ' (off)' : ''}</option>)}
                    </select>
                  </Field>
                ) : <div className="hidden sm:block" />}
                <Field label={p && isBundleOnly(p) ? 'Bundles' : 'Quantity'}>
                  <input type="number" inputMode="numeric" min="1" max="1000" step="1" className={inputCls} value={it.qty} aria-invalid={!qtyOk(it.qty)}
                    onChange={(e) => setItem(i, { qty: e.target.value })} data-line-qty />
                </Field>
                {showCost && (
                  <Field label="Your unit cost">
                    <input type="number" min="0" step="0.01" className={inputCls} value={it.cost} onChange={(e) => setItem(i, { cost: e.target.value })} title="Filled from the product; change it for old sales" />
                  </Field>
                )}
                <button type="button" disabled={items.length === 1} onClick={() => setItems((l) => l.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`} data-remove-line
                  className="h-10 w-10 self-end justify-self-end rounded-lg p-2 text-red-600 hover:bg-red-50 disabled:opacity-30"><Trash2 size={16} /></button>

                {/* bundle-only products: the bundle (your description, price, pieces included); the quantity = bundles */}
                {p && isBundleOnly(p) && (() => {
                  const v = p.variants?.find((x) => x.name === it.variantName) || null
                  const list = bundlesFor(p, v)
                  const stock = Number(v ? v.stock : p.stock) || 0
                  return (
                    <div className={showCost ? 'sm:col-span-5' : 'sm:col-span-4'}>
                      <Field label="Bundle">
                        <select className={inputCls} value={list.some((b) => String(b.qty) === it.bundle) ? it.bundle : ''} data-line-bundle
                          onChange={(e) => setItem(i, { bundle: e.target.value, override: null })} aria-invalid={!list.some((b) => String(b.qty) === it.bundle)}>
                          <option value="">{list.length ? 'Choose a bundle…' : 'This option has no bundle'}</option>
                          {list.map((b) => (
                            <option key={b.qty} value={b.qty}>
                              {(b.desc?.en || b.badge?.en || `${b.qty}-bundle`).slice(0, 120)} · {money(b.price)} · {b.pieces} piece{b.pieces === 1 ? '' : 's'}{b.pieces > stock ? ' (not enough stock)' : ''}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  )
                })()}

                {/* the automatic price of the line, how it is made, and the override (the space is kept: no jump) */}
                <div className={`min-h-[8.5rem] rounded-lg bg-gray-50 px-3 py-2 text-sm sm:min-h-[3.75rem] ${showCost ? 'sm:col-span-5' : 'sm:col-span-4'}`} data-line-price aria-live="polite">
                  {!p ? <span className="text-gray-400">Choose a product to see its price.</span> : !qtyOk(it.qty) ? (
                    <span className="text-red-700">Enter a whole quantity from 1 to 1000.</span>
                  ) : !q && isBundleOnly(p) ? (
                    <span className="text-gray-500">Choose a bundle to see its price.</span>
                  ) : q && (
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                      <div className="min-w-0 sm:min-h-[2.5rem]">
                        <div className="text-gray-700" data-line-breakdown>{q.breakdown}{q.sharedWith > 0 && <span className="text-gray-500"> · priced together with the other line{q.sharedWith > 1 ? 's' : ''} of this product (as in the cart)</span>}</div>
                        {/* always one line high, empty when there is no saving (no jump while typing) */}
                        <div className="min-h-4 text-xs font-semibold text-[#1D4ED8]" data-line-saving>{q.saving > 0 ? `Saving ${money(q.saving)} compared with the unit price` : ''}</div>
                      </div>
                      <div className="sm:text-end">
                        {it.override === null ? (
                          <>
                            <div className="text-base font-extrabold" data-line-auto>{money(q.auto)}</div>
                            <button type="button" onClick={() => setItem(i, { override: String(q.auto) })} className="text-xs font-semibold text-gray-600 underline hover:text-ink" data-line-override-open>Override price</button>
                          </>
                        ) : (
                          <div className="flex flex-wrap items-end justify-end gap-2">
                            <label className="block text-start">
                              <span className="block text-xs font-semibold text-amber-800">Override price (line total, QAR)</span>
                              <input type="text" inputMode="decimal" className={`${inputCls} w-28 border-amber-400`} value={it.override} aria-invalid={!!overBad}
                                onChange={(e) => setItem(i, { override: e.target.value })} data-line-override />
                            </label>
                            <div className="pb-2 text-xs text-gray-600" data-line-auto-note>Auto: {money(q.auto)}</div>
                            <button type="button" onClick={() => setItem(i, { override: null })} className="mb-1 flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs hover:bg-white" data-line-reset><RotateCcw size={13} /> Reset</button>
                            {overBad && <div className="basis-full text-end text-xs font-medium text-red-700" role="alert">{overBad}</div>}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* paid add-ons of this product, at their own price as on the storefront */}
                {p?.addons?.length > 0 && (
                  <div className={`space-y-1.5 ${showCost ? 'sm:col-span-5' : 'sm:col-span-4'}`} data-manual-addons>
                    <div className="text-xs font-semibold text-gray-600">Add-ons</div>
                    {p.addons.map((a) => {
                      const sel = it.addons[a._id]
                      const must = a.mustChoose && a.active !== false && !(typeof a.stock === 'number' && a.stock <= 0)
                      const note = `${money(a.price)}${typeof a.stock === 'number' ? ` · stock ${a.stock}` : ''}${a.active === false ? ' · off' : ''}`
                      return (
                        <div key={a._id} className="flex flex-wrap items-center gap-2 text-sm">
                          {must ? (
                            <fieldset className="flex flex-wrap items-center gap-3">
                              <legend className="sr-only">{a.name?.en}</legend>
                              <span className="min-w-[10rem] font-medium">{a.name?.en} <span className="text-xs text-gray-500">{note} · must choose</span></span>
                              <label className="flex items-center gap-1"><input type="radio" name={`addon-${i}-${a._id}`} checked={!!sel} onChange={() => setAddon(i, a._id, 'with')} /> With</label>
                              <label className="flex items-center gap-1"><input type="radio" name={`addon-${i}-${a._id}`} checked={!!it.declined[a._id]} onChange={() => setAddon(i, a._id, 'without')} /> Without</label>
                            </fieldset>
                          ) : (
                            <label className="flex min-w-[12rem] items-center gap-2">
                              <input type="checkbox" checked={!!sel} onChange={(e) => setAddon(i, a._id, e.target.checked ? 'with' : null)} data-addon-toggle />
                              {a.name?.en} <span className="text-xs text-gray-500">{note}</span>
                            </label>
                          )}
                          {sel && (
                            <input type="number" min="1" className={`${inputCls} w-20`} value={sel.qty} title="Add-on quantity" aria-label={`${a.name?.en} quantity`}
                              onChange={(e) => setAddonQty(i, a._id, e.target.value)} />
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
          {quote.gifts.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-blue-50 p-3 text-sm text-[#1E3A8A]" data-gifts>
              {quote.gifts.map((g) => <li key={g.id} className="flex items-center gap-2"><Gift size={15} aria-hidden="true" /> Free gift: {g.name} × {g.qty} (QAR 0, added to the order as on the storefront)</li>)}
            </ul>
          )}
          <p className="text-xs text-gray-500">Prices follow the product: packs (the cheapest combination of the packs for any quantity), an option&apos;s own price, add-ons and free gifts, exactly as the storefront.{!editing && !converting && ' Your unit cost is filled from the product.'}{editing && ' Lines you keep keep the cost saved with the order; new or changed lines save today’s cost.'}</p>
        </section>

        <section className="space-y-3 rounded-2xl border bg-white p-5 shadow-sm" data-order-totals>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Discount (amount)"><input type="number" min="0" className={inputCls} value={discount} onChange={(e) => setDiscount(e.target.value)} data-discount /></Field>
            {!editing && <Field label="Your delivery cost"><input type="number" min="0" className={inputCls} value={shippingCost} onChange={(e) => setShippingCost(e.target.value)} /></Field>}
          </div>
          {editing && order0?.couponCode && <p className="text-xs text-gray-600">This order used the offer “{order0.couponCode}”: its discount is kept as an amount. Change it above if the basket changed.</p>}
          <dl className="ms-auto max-w-sm space-y-1 text-sm">
            <div className="flex justify-between"><dt>Subtotal</dt><dd data-sum-subtotal>{money(quote.subtotal)}</dd></div>
            {quote.addonsTotal > 0 && <div className="flex justify-between"><dt>Add-ons</dt><dd data-sum-addons>{money(quote.addonsTotal)}</dd></div>}
            {quote.discount > 0 && <div className="flex justify-between"><dt>Discount</dt><dd>− {money(quote.discount)}</dd></div>}
            <div className="flex justify-between"><dt>Delivery {quote.freeFrom > 0 && <span className="text-xs text-gray-500">(free from {money(quote.freeFrom)})</span>}</dt><dd data-sum-delivery>{quote.deliveryFee ? money(quote.deliveryFee) : 'Free'}</dd></div>
            <div className="flex items-end justify-between border-t pt-2">
              <dt className="font-semibold">{editing ? 'New total' : 'Total to collect'}</dt>
              <dd className="text-end">
                {totalOverride === null ? (
                  <>
                    <div className="text-2xl font-extrabold" data-sum-total>{money(quote.total)}</div>
                    <button type="button" onClick={() => setTotalOverride(String(quote.calculated))} className="text-xs font-semibold text-gray-600 underline hover:text-ink" data-total-override-open>Override total</button>
                  </>
                ) : (
                  <div className="flex flex-wrap items-end justify-end gap-2">
                    <label className="block text-start">
                      <span className="block text-xs font-semibold text-amber-800">Override total (QAR)</span>
                      <input type="text" inputMode="decimal" className={`${inputCls} w-28 border-amber-400`} value={totalOverride} aria-invalid={!!overrideProblem(totalOverride)}
                        onChange={(e) => setTotalOverride(e.target.value)} data-total-override />
                    </label>
                    <div className="pb-2 text-xs text-gray-600">Auto: {money(quote.calculated)}</div>
                    <button type="button" onClick={() => setTotalOverride(null)} className="mb-1 flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs hover:bg-gray-50" data-total-reset><RotateCcw size={13} /> Reset</button>
                  </div>
                )}
              </dd>
            </div>
            {editing && oldTotal !== null && (
              <div className="space-y-0.5 rounded-lg bg-gray-50 p-2 text-xs" data-total-diff>
                <div className="flex justify-between"><span>Old total</span><span>{money(oldTotal)}</span></div>
                <div className="flex justify-between"><span>New total</span><span>{money(quote.total)}</span></div>
                <div className={`flex justify-between font-semibold ${diff > 0 ? 'text-emerald-800' : diff < 0 ? 'text-red-700' : ''}`}><span>Difference</span><span>{diff > 0 ? '+' : diff < 0 ? '−' : '±'}{money(Math.abs(diff))}</span></div>
              </div>
            )}
            {converting && checkoutTotal !== null && Math.abs(checkoutTotal - quote.total) >= 0.01 && (
              <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900" data-price-changed>
                The price changed since checkout: the customer saw <b>{money(checkoutTotal)}</b> at checkout; today’s price for this basket is <b>{money(quote.total)}</b>.
              </div>
            )}
            {anyOverride && <div className="text-end text-xs text-amber-800" data-auto-total>Automatic total (storefront rules): {money(quote.autoTotal)}</div>}
          </dl>
          {anyOverride && (
            <Field label="Reason for the manual price * (saved on the order as a note)">
              <input className={`${inputCls} border-amber-400`} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="For example: negotiated deal, loyal customer" data-override-reason />
            </Field>
          )}
          {editing ? (
            <Field label="Why are you changing it? (optional, shown in the edit log)">
              <input className={inputCls} value={editReason} maxLength={300} onChange={(e) => setEditReason(e.target.value)} placeholder="For example: customer wants the black one" data-edit-reason />
            </Field>
          ) : (
            <Field label="Private note">
              <input className={inputCls} maxLength={500} value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} />
            </Field>
          )}
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <button disabled={busy || !!locked || (converting && source0?.status === 'converted')} className="rounded-lg px-6 py-3 bg-accent font-bold text-white hover:bg-accent-hover disabled:opacity-60" data-save-order>
            {busy ? 'Saving…' : editing ? 'Save changes' : converting ? 'Save order' : past ? 'Save past sale' : 'Save order'}
          </button>
          {(editing || converting) && <Link to={converting ? '/admin/leads' : `/admin/orders?open=${orderId}`} className="text-sm font-semibold text-gray-600 underline">Cancel</Link>}
        </div>
      </fieldset>
    </form>
  )
}
