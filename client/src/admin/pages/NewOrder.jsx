import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Gift, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { money, STATUSES } from '../../lib/constants'
import { AREAS } from '../../store/areas'
import { isValidQatarPhone, normalizeQatarPhone } from '../../lib/phone'
import { overrideProblem, quoteOrder } from '../../lib/orderQuote'

// Part 3: every line is priced AUTOMATICALLY with the storefront rules (lib/orderQuote.js: pack prices, cheapest
// combination of the packs, variants with their own price, add-ons, free gifts, delivery free from the threshold).
// The server recalculates the same numbers when you save. A price changed by hand ("Override price" on a line, or
// "Override total") always shows the automatic price next to it, needs a reason, and flags the order "Manual price".
const SOURCES = [['whatsapp', 'WhatsApp'], ['messenger', 'Messenger'], ['instagram', 'Instagram'], ['phone', 'Phone call'], ['other', 'Other']]
const inputCls = 'w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900'
const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)
// addons: { addonId: { qty } } (with), declined: { addonId: true } ("without", for "customer must choose" add-ons)
const blankItem = () => ({ productId: '', variantName: '', qty: '1', cost: '', addons: {}, declined: {}, override: null })
const blankCustomer = { name: '', phone: '', area: '', zone: '', street: '', building: '', address: '', notes: '' }
const qtyOk = (v) => /^\d+$/.test(String(v)) && Number(v) >= 1 && Number(v) <= 1000

function Field({ label, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      {children}
    </label>
  )
}

export default function NewOrder() {
  const [products, setProducts] = useState([])
  const [settings, setSettings] = useState({})
  const [past, setPast] = useState(false)
  const [date, setDate] = useState(today())
  const [source, setSource] = useState('whatsapp')
  const [status, setStatus] = useState('new')
  const [takeStock, setTakeStock] = useState(true)
  const [phoneOverride, setPhoneOverride] = useState(false)
  const [customer, setCustomer] = useState(blankCustomer)
  const [items, setItems] = useState([blankItem()])
  const [discount, setDiscount] = useState('0')
  const [shippingCost, setShippingCost] = useState('0')
  const [totalOverride, setTotalOverride] = useState(null) // null = automatic total
  const [reason, setReason] = useState('')
  const [adminNotes, setAdminNotes] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState(null)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false) // one order per press, even for two clicks in the same instant

  useEffect(() => {
    api('/products/admin/all?limit=100').then((d) => setProducts(d.items)).catch(() => {})
    api('/settings/admin')
      .then((s) => {
        setSettings({ deliveryFee: Number(s.deliveryFee) || 0, freeDeliveryThreshold: Number(s.freeDeliveryThreshold) || 0 })
        setShippingCost(String(s.shippingCostPerOrder || 0))
      })
      .catch(() => {})
  }, [])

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
    setItem(i, { productId: id, variantName: v?.name || '', cost: String(v?.cost ?? p.costPrice ?? 0), addons: {}, declined: {}, override: null })
  }
  function pickVariant(i, name) {
    const p = products.find((x) => x._id === items[i].productId)
    const v = p?.variants?.find((x) => x.name === name)
    setItem(i, { variantName: name, cost: String(v?.cost ?? p?.costPrice ?? 0), override: null })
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
  const quote = useMemo(() => quoteOrder(items.map((it) => ({ ...it, override: overrideProblem(it.override) ? null : it.override })), products, settings, {
    discount, totalOverride: overrideProblem(totalOverride) ? null : totalOverride,
  }), [items, products, settings, discount, totalOverride])
  const anyOverride = items.some((it) => it.override !== null) || totalOverride !== null
  const missingChoice = (it) => {
    const p = products.find((x) => x._id === it.productId)
    return (p?.addons || []).filter((a) => a.mustChoose && a.active !== false && !(typeof a.stock === 'number' && a.stock <= 0) && !it.addons[a._id] && !it.declined[a._id])
  }

  async function submit(e) {
    e.preventDefault()
    if (busy || sending.current) return
    setError('')
    setDone(null)
    if (items.some((it) => !it.productId)) return setError('Choose a product for every item.')
    if (items.some((it) => !qtyOk(it.qty))) return setError('Enter a whole quantity from 1 to 1000 for every item.')
    const miss = items.map(missingChoice).flat()
    if (miss.length) return setError(`Choose with or without ${miss[0].name?.en} (the customer must choose).`)
    const bad = [...items.map((it) => (it.override === null ? '' : overrideProblem(it.override))), totalOverride === null ? '' : overrideProblem(totalOverride)].find(Boolean)
    if (bad) return setError(bad)
    if (items.some((it) => it.override === '') || totalOverride === '') return setError('Enter the override price, or press Reset to use the automatic price.')
    if (anyOverride && reason.trim().length < 3) return setError('Give a short reason for the price you changed by hand.')
    if (past && !date) return setError('Choose the date of the past sale.')

    sending.current = true
    setBusy(true)
    try {
      const res = await api('/manual-orders', {
        method: 'POST',
        body: {
          customer: {
            name: customer.name,
            phone: normalizeQatarPhone(customer.phone) || customer.phone.trim(),
            area: AREAS.find((a) => a.id === customer.area)?.en,
            zone: customer.zone,
            street: customer.street,
            building: customer.building,
            address: customer.address,
            notes: customer.notes,
          },
          // no price is sent: the server calculates it (an override is sent apart, with its reason)
          items: items.map((it) => ({
            productId: it.productId,
            variantName: it.variantName || undefined,
            qty: Number(it.qty),
            ...(it.override !== null ? { priceOverride: Number(it.override) } : {}),
            cost: it.cost === '' ? undefined : Number(it.cost),
            ...(Object.keys(it.addons).length ? { addons: Object.entries(it.addons).map(([id, a]) => ({ id, qty: Math.max(1, Math.round(Number(a.qty) || 1)) })) } : {}),
            ...(Object.keys(it.declined).length ? { declined: Object.keys(it.declined) } : {}),
          })),
          discount: quote.discount,
          ...(totalOverride !== null ? { totalOverride: Number(totalOverride) } : {}),
          ...(anyOverride ? { overrideReason: reason.trim() } : {}),
          shippingCost: Number(shippingCost) || 0,
          status,
          source,
          date: past ? date : undefined,
          takeStock,
          adminNotes: adminNotes || undefined,
          phoneOverride,
        },
      })
      setDone(res)
      setCustomer(blankCustomer)
      setPhoneOverride(false)
      setItems([blankItem()])
      setDiscount('0')
      setTotalOverride(null)
      setReason('')
      setAdminNotes('')
    } catch (err) {
      setError(err.details?.map((d) => `${d.field}: ${d.message}`).join(' · ') || err.message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-5" data-new-order>
      <div>
        <h1 className="text-2xl font-bold">Register an order</h1>
        <p className="text-sm text-gray-500">For orders taken on WhatsApp, Messenger, or by phone, and for sales you made before the website existed. Prices are calculated automatically, as on the storefront.</p>
      </div>

      <div className="flex gap-2">
        <button type="button" onClick={() => chooseMode(false)}
          className={`rounded-full px-5 py-2 text-sm font-medium ${!past ? 'bg-gray-900 text-white' : 'border bg-white hover:bg-gray-100'}`}>
          New order
        </button>
        <button type="button" onClick={() => chooseMode(true)}
          className={`rounded-full px-5 py-2 text-sm font-medium ${past ? 'bg-gray-900 text-white' : 'border bg-white hover:bg-gray-100'}`}>
          Past sale (already delivered)
        </button>
      </div>

      {past && (
        <div className="rounded-xl bg-gray-100 p-3 text-sm text-ink">
          Past sale mode: the order gets the date you choose, is marked delivered, does <b>not</b> change today's stock, and sends no messages.
          Its revenue and profit appear on that date in your dashboard.
        </div>
      )}

      {done && (
        <div className="rounded-xl bg-gray-100 p-3 text-sm text-ink" role="status" data-order-saved>
          Saved as <b>{done.orderNumber}</b> ({money(done.total)}{done.manualPrice ? `, manual price · automatic ${money(done.autoTotal)}` : ''}). You can add the next one below.{' '}
          <Link to="/admin/orders" className="font-semibold underline">See orders</Link>
        </div>
      )}
      {error && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-600" role="alert">{error}</div>}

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

      <section className="space-y-3 rounded-2xl border bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Customer</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name *"><input required className={inputCls} value={customer.name} onChange={(e) => setC('name', e.target.value)} /></Field>
          <Field label={past ? 'Mobile (optional for old sales)' : 'Mobile *'}>
            <input type="tel" inputMode="tel" autoComplete="off" dir="ltr" placeholder="5512 3456 or +974 5512 3456"
              className={inputCls} value={customer.phone} maxLength={24}
              onChange={(e) => { setC('phone', e.target.value); setPhoneOverride(false) }} />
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
          <Field label="Area">
            <select className={inputCls} value={customer.area} onChange={(e) => setC('area', e.target.value)}>
              <option value="">Select…</option>
              {AREAS.map((a) => <option key={a.id} value={a.id}>{a.en}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Zone"><input className={inputCls} value={customer.zone} onChange={(e) => setC('zone', e.target.value)} /></Field>
            <Field label="Street"><input className={inputCls} value={customer.street} onChange={(e) => setC('street', e.target.value)} /></Field>
            <Field label="Building"><input className={inputCls} value={customer.building} onChange={(e) => setC('building', e.target.value)} /></Field>
          </div>
          <Field label="Landmark / details" className="sm:col-span-2">
            <input className={inputCls} value={customer.address} onChange={(e) => setC('address', e.target.value)} />
          </Field>
          <Field label="Customer notes" className="sm:col-span-2">
            <input className={inputCls} value={customer.notes} onChange={(e) => setC('notes', e.target.value)} />
          </Field>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Items</h2>
          <button type="button" onClick={() => setItems((l) => [...l, blankItem()])}
            className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-gray-100"><Plus size={16} /> Add item</button>
        </div>

        {items.map((it, i) => {
          const p = products.find((x) => x._id === it.productId)
          const q = quote.lines[i]
          const overBad = it.override !== null && it.override !== '' ? overrideProblem(it.override) : ''
          return (
            <div key={i} className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_9rem_5rem_6rem_auto]" data-order-line={i}>
              <Field label="Product">
                <select className={inputCls} value={it.productId} onChange={(e) => pickProduct(i, e.target.value)} data-line-product>
                  <option value="">Choose product…</option>
                  {products.map((x) => <option key={x._id} value={x._id}>{x.name.en} (stock {x.stock})</option>)}
                </select>
              </Field>
              {p?.variants?.length > 0 ? (
                <Field label="Option">
                  <select className={inputCls} value={it.variantName} onChange={(e) => pickVariant(i, e.target.value)} data-line-variant>
                    {p.variants.map((v) => <option key={v.name} value={v.name}>{v.name}{v.price ? ` · ${money(v.price)}` : ''}{v.enabled === false ? ' (off)' : ''}</option>)}
                  </select>
                </Field>
              ) : <div className="hidden sm:block" />}
              <Field label="Quantity">
                <input type="number" inputMode="numeric" min="1" max="1000" step="1" className={inputCls} value={it.qty} aria-invalid={!qtyOk(it.qty)}
                  onChange={(e) => setItem(i, { qty: e.target.value })} data-line-qty />
              </Field>
              <Field label="Your unit cost">
                <input type="number" min="0" step="0.01" className={inputCls} value={it.cost} onChange={(e) => setItem(i, { cost: e.target.value })} title="Filled from the product; change it for old sales" />
              </Field>
              <button type="button" disabled={items.length === 1} onClick={() => setItems((l) => l.filter((_, j) => j !== i))} aria-label="Remove this item"
                className="self-end rounded-lg p-2 text-red-600 hover:bg-red-50 disabled:opacity-30"><Trash2 size={16} /></button>

              {/* the automatic price of the line, how it is made, and the override (the space is kept: no jump) */}
              <div className="min-h-[8.5rem] rounded-lg bg-gray-50 px-3 py-2 text-sm sm:col-span-5 sm:min-h-[3.75rem]" data-line-price aria-live="polite">
                {!p ? <span className="text-gray-400">Choose a product to see its price.</span> : !qtyOk(it.qty) ? (
                  <span className="text-red-700">Enter a whole quantity from 1 to 1000.</span>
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
                <div className="space-y-1.5 sm:col-span-5" data-manual-addons>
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
                            <input type="checkbox" checked={!!sel} onChange={(e) => setAddon(i, a._id, e.target.checked ? 'with' : null)} />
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
        <p className="text-xs text-gray-500">Prices follow the product: packs (the cheapest combination of the packs for any quantity), an option&apos;s own price, add-ons and free gifts, exactly as the storefront. Your unit cost is filled from the product.</p>
      </section>

      <section className="space-y-3 rounded-2xl border bg-white p-5 shadow-sm" data-order-totals>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Discount (amount)"><input type="number" min="0" className={inputCls} value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
          <Field label="Your delivery cost"><input type="number" min="0" className={inputCls} value={shippingCost} onChange={(e) => setShippingCost(e.target.value)} /></Field>
        </div>
        <dl className="ms-auto max-w-sm space-y-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd data-sum-subtotal>{money(quote.subtotal)}</dd></div>
          {quote.addonsTotal > 0 && <div className="flex justify-between"><dt>Add-ons</dt><dd data-sum-addons>{money(quote.addonsTotal)}</dd></div>}
          {quote.discount > 0 && <div className="flex justify-between"><dt>Discount</dt><dd>− {money(quote.discount)}</dd></div>}
          <div className="flex justify-between"><dt>Delivery {quote.freeFrom > 0 && <span className="text-xs text-gray-500">(free from {money(quote.freeFrom)})</span>}</dt><dd data-sum-delivery>{quote.deliveryFee ? money(quote.deliveryFee) : 'Free'}</dd></div>
          <div className="flex items-end justify-between border-t pt-2">
            <dt className="font-semibold">Total to collect</dt>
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
          {anyOverride && <div className="text-end text-xs text-amber-800" data-auto-total>Automatic total (storefront rules): {money(quote.autoTotal)}</div>}
        </dl>
        {anyOverride && (
          <Field label="Reason for the manual price * (saved on the order as a note)">
            <input className={`${inputCls} border-amber-400`} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="For example: negotiated deal, loyal customer" data-override-reason />
          </Field>
        )}
        <Field label="Private note">
          <input className={inputCls} value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} />
        </Field>
      </section>

      <button disabled={busy} className="rounded-lg px-6 py-3 bg-accent font-bold text-white hover:bg-accent-hover disabled:opacity-60" data-save-order>
        {busy ? 'Saving…' : past ? 'Save past sale' : 'Save order'}
      </button>
    </form>
  )
}
