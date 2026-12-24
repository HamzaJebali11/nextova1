import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { api } from '../../lib/api'
import { getUtm, getAttribution } from '../../lib/utm'
import { getAngle } from '../../lib/angle'
import { track } from '../../lib/pixel'
import { deliveryFor } from '../../lib/delivery'
import { hasOffer, clearOffer } from '../../lib/offer'
import AreaSelect from './AreaSelect'
import { useAreas, areaFeeOf, findArea } from '../../lib/areas'
import { useStore } from '../storeContext'
import { friendlyError } from '../friendlyError'
import { isValidQatarPhone, toLocalDigits } from '../../lib/phone'
import { addonsTotalOf } from '../../lib/addons'
import { bundleLineText } from '../../lib/bundles'

const EMPTY = { name: '', phone: '', areaKey: '', areaOther: '', zone: '', street: '', building: '', address: '', notes: '', website: '' }
const DRAFT = 'nx_order_draft' // what the customer typed, kept for this tab until the order is placed

function loadDraft() {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT) || '{}')
    const clean = Object.fromEntries(Object.keys(EMPTY).filter((k) => k !== 'website' && typeof d[k] === 'string').map((k) => [k, d[k]]))
    return { ...EMPTY, ...clean }
  } catch {
    return { ...EMPTY }
  }
}

// 8 local digits (the +974 is shown in front); obvious fakes such as 55555555 or 56789012 are refused
const phoneOk = (v) => isValidQatarPhone(v)
const codeOk = (v) => /^[0-9A-Za-z/-]{1,10}$/.test(v.trim())

function Field({ label, error, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {error && <span role="alert" className="mt-1 block text-xs text-red-600">{error}</span>}
    </label>
  )
}

const inputCls = (err) =>
  `glass-input w-full px-3.5 py-2.5 text-sm outline-none transition focus:ring-2 ${
    err ? 'is-error focus:ring-red-200' : 'focus:ring-emerald-200'
  }`

// lines: [{ productId, variantName, qty, price }]
export default function OrderForm({ lines, onPlaced }) {
  const { t, lang, money, settings, pick } = useStore()
  const navigate = useNavigate()
  // the form comes back filled after closing the pop-up, a reload or a failed request (never lost)
  const [f, setF] = useState(loadDraft)
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState('')
  const [busy, setBusy] = useState(false)

  const submitted = useRef(false)
  const lastLead = useRef('')
  const linesRef = useRef(lines)
  useEffect(() => { linesRef.current = lines })

  const set = (k, v) => setF((s) => ({ ...s, [k]: v }))
  useEffect(() => {
    try {
      const { website, ...draft } = f
      void website
      sessionStorage.setItem(DRAFT, JSON.stringify(draft))
    } catch { /* storage blocked: the form still works */ }
  }, [f])


  const subtotal = lines.reduce((s, l) => s + l.price * l.qty, 0)
  const percent = settings.exitOffer?.enabled && hasOffer() ? Number(settings.exitOffer.percent) || 0 : 0
  const discount = percent ? Math.round(subtotal * percent) / 100 : 0
  // paid add-ons: never discounted, they count toward free delivery (same rule as the server)
  const extras = addonsTotalOf(lines)
  const extraLines = lines.flatMap((l) => l.addons || [])
  // the delivery area (GET /areas): its fee before the free-delivery threshold (the server decides it again)
  const { data: areas } = useAreas()
  const areaInfo = f.areaKey && f.areaKey !== 'other' ? findArea(areas, f.areaKey) : null
  const delivery = deliveryFor(Math.round((subtotal - discount + extras) * 100) / 100, settings, areaFeeOf(areas, f.areaKey))
  const total = subtotal - discount + extras + delivery
  const linesKey = lines.map((l) => `${l.productId}|${l.variantName || ''}|${l.bundle ? `b${l.bundle.qty}|` : ''}${l.qty}`).join(',')

  // remember an unfinished order once a valid phone number has been typed
  useEffect(() => {
    if (!phoneOk(f.phone)) return
    const timer = setTimeout(() => {
      if (submitted.current) return
      const current = linesRef.current
      if (current.length === 0) return
      const body = {
        phone: f.phone,
        name: f.name.trim() || undefined,
        ...(f.areaKey && (f.areaKey !== 'other' || f.areaOther.trim()) ? { areaKey: f.areaKey, ...(f.areaKey === 'other' ? { areaOther: f.areaOther.trim().slice(0, 80) } : {}) } : {}),
        items: current.map((l) => ({ productId: l.productId, variantName: l.variantName || undefined, qty: l.qty, ...(l.bundle ? { bundle: l.bundle.qty } : {}) })),
        total: Math.round((current.reduce((s, l) => s + l.price * l.qty, 0) + addonsTotalOf(current)) * 100) / 100,
        utm: getUtm(),
        angle: getAngle(),
        website: f.website,
      }
      const signature = JSON.stringify(body)
      if (signature === lastLead.current) return
      lastLead.current = signature
      sessionStorage.setItem('nx_lead', '1')
      api('/leads', { method: 'POST', body }).catch(() => {})
    }, 1500)
    return () => clearTimeout(timer)
  }, [f.phone, f.name, f.areaKey, f.areaOther, f.website, linesKey])

  function validate() {
    const e = {}
    if (f.name.trim().length < 2) e.name = t('errName')
    if (!phoneOk(f.phone.trim())) e.phone = t('errPhone')
    if (!f.areaKey) e.area = t('errArea')
    else if (f.areaKey === 'other' && !f.areaOther.trim()) e.area = lang === 'ar' ? 'اكتب منطقتك' : 'Type your area'
    if (!codeOk(f.zone)) e.zone = t('errZone')
    if (!codeOk(f.street)) e.street = t('errStreet')
    if (!codeOk(f.building)) e.building = t('errBuilding')
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function submit(ev) {
    ev.preventDefault()
    setServerError('')
    if (busy || lines.length === 0 || !validate()) return
    setBusy(true)
    submitted.current = true
    try {
      const res = await api('/orders', {
        method: 'POST',
        body: {
          customer: {
            name: f.name.trim(),
            phone: f.phone.trim(),
            // the area: a key of the server list, or "other" with the typed text (names come from the server)
            areaKey: f.areaKey,
            ...(f.areaKey === 'other' ? { areaOther: f.areaOther.trim().slice(0, 80) } : {}),
            zone: f.zone.trim(),
            street: f.street.trim(),
            building: f.building.trim(),
            address: f.address.trim() || undefined,
            notes: f.notes.trim() || undefined,
          },
          items: lines.map((l) => ({
            productId: l.productId, variantName: l.variantName || undefined, qty: l.qty,
            // bundle-only products: the bundle size chosen (qty = the number of bundles); the server prices it
            ...(l.bundle ? { bundle: l.bundle.qty } : {}),
            // add-ons: only the id and quantity (the server takes the price and name from the database)
            ...(l.addons?.length ? { addons: l.addons.map((a) => ({ id: a.id, qty: a.qty })) } : {}),
            ...(l.declined?.length ? { declined: l.declined.map((d) => d.id) } : {}),
          })),
          offer: percent > 0 ? true : undefined,
          source: 'website',
          utm: getUtm(),
          attribution: getAttribution(), // first-touch ad data + Meta cookies (lib/utm.js)
          angle: getAngle(), // ad angle page this visit came through (lib/angle.js)
          website: f.website,
        },
      })
      track('Purchase', {
        value: res.total, currency: 'QAR', content_type: 'product',
        content_ids: lines.map((l) => l.productId),
        num_items: lines.reduce((n, l) => n + l.qty * (l.bundle ? (Number(l.bundle.pieces) || 1) : 1), 0),
      })
      if (percent > 0) clearOffer()
      try { sessionStorage.removeItem(DRAFT) } catch { /* optional */ }
      // the thank-you page leaves these products out of "add more" (this tab only; nothing is sent anywhere)
      try {
        sessionStorage.setItem('nx_last_order', JSON.stringify({
          n: res.orderNumber, ids: lines.map((l) => l.productId),
          // the add-on choices, shown on the confirmation page ("With …" / "Without …")
          // bundle-only products: "3 locks + 1 lock × 2 · 8 pieces" (in the language the order was placed in)
          bundles: lines.filter((l) => l.bundle).map((l) => ({ name: pick(l.name), text: bundleLineText(l, pick, t) })),
          choices: lines.flatMap((l) => [
            ...(l.addons || []).map((a) => ({ name: a.name, qty: a.qty, amount: Math.round(a.price * a.qty * 100) / 100 })),
            ...(l.declined || []).map((d) => ({ name: d.name, no: true })),
          ]),
        }))
      } catch { /* optional */ }
      onPlaced?.()
      navigate(`/order-success?n=${encodeURIComponent(res.orderNumber)}&t=${res.total}`)
    } catch (err) {
      submitted.current = false
      setServerError(friendlyError(err, t, lang))
    } finally {
      setBusy(false)
    }
  }

  const numberInput = (key, error) => (
    <input inputMode="numeric" maxLength={10} value={f[key]} dir="ltr"
      onChange={(e) => set(key, e.target.value.replace(/[^0-9A-Za-z/-]/g, ''))}
      className={inputCls(error)} />
  )

  return (
    <form onSubmit={submit} noValidate className="relative space-y-4">
      {/* hidden trap for spam bots: real people never see or fill this */}
      <input tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.website}
        onChange={(e) => set('website', e.target.value)}
        className="absolute -left-[9999px] h-0 w-0 opacity-0" />

      <Field label={t('fullName')} error={errors.name}>
        <input autoComplete="name" maxLength={80} value={f.name}
          onChange={(e) => set('name', e.target.value)} className={inputCls(errors.name)} />
      </Field>

      <Field label={t('phone')} error={errors.phone}>
        <div className="flex" dir="ltr">
          <span className="glass-input grid place-items-center rounded-e-none border-e-0 px-3 text-sm text-gray-600">+974</span>
          <input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={f.phone}
            onChange={(e) => set('phone', toLocalDigits(e.target.value))}
            className={`${inputCls(errors.phone)} rounded-s-none`} placeholder="5512 3456" />
        </div>
      </Field>
      <p className="-mt-2 text-xs text-gray-500">{t('leadNote')}</p>

      <div>
        <AreaSelect label={lang === 'ar' ? 'المنطقة' : 'Area'} lang={lang} value={{ areaKey: f.areaKey, areaOther: f.areaOther }}
          onChange={(v) => { setF((s) => ({ ...s, areaKey: v.areaKey, areaOther: v.areaOther })); setErrors((e) => ({ ...e, area: undefined })) }}
          error={errors.area} whatsapp={settings.whatsappNumber} inputCls={inputCls(errors.area)} />
        {/* the delivery line for the chosen area (the free-delivery rule applied) */}
        {(areaInfo || (f.areaKey === 'other' && f.areaOther.trim())) && (
          <p className="mt-1.5 rounded-lg bg-[#F5F5F4] px-3 py-2 text-xs text-[#111111]" data-delivery-line>
            {(lang === 'ar' ? 'التوصيل إلى {area}: {fee}' : 'Delivery to {area}: {fee}')
              .replace('{area}', areaInfo ? (lang === 'ar' ? areaInfo.nameAr || areaInfo.nameEn : areaInfo.nameEn) : f.areaOther.trim())
              .replace('{fee}', delivery === 0 ? t('free') : money(delivery))}
          </p>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Field label={t('zone')} error={errors.zone}>{numberInput('zone', errors.zone)}</Field>
        <Field label={t('street')} error={errors.street}>{numberInput('street', errors.street)}</Field>
        <Field label={t('building')} error={errors.building}>{numberInput('building', errors.building)}</Field>
      </div>

      <Field label={t('landmark')}>
        <textarea rows={2} maxLength={300} value={f.address} placeholder={t('addressHint')}
          onChange={(e) => set('address', e.target.value)} className={inputCls(false)} />
      </Field>

      <Field label={t('notes')}>
        <textarea rows={2} maxLength={500} value={f.notes}
          onChange={(e) => set('notes', e.target.value)} className={inputCls(false)} />
      </Field>

      <div className="glass space-y-1 rounded-2xl p-4 text-sm">
        <div className="flex justify-between"><span>{t('subtotal')}</span><span>{money(subtotal)}</span></div>
        {extraLines.map((a, i) => (
          <div key={`${a.id}-${i}`} className="flex justify-between" data-total-addon>
            <span>{t('addonWith').replace('{name}', `${a.qty > 1 ? `${a.qty} × ` : ''}${pick(a.name)}`)}</span><span dir="ltr">+ {money(Math.round(a.price * a.qty * 100) / 100)}</span>
          </div>
        ))}
        {discount > 0 && (
          <div className="flex justify-between text-ink font-semibold">
            <span>{t('discountLine').replace('{n}', percent)}</span><span>− {money(discount)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>{t('delivery')}</span><span>{delivery === 0 ? t('free') : money(delivery)}</span>
        </div>
        <div className="flex justify-between border-t pt-2 text-base font-bold">
          <span>{t('total')}</span><span>{money(total)}</span>
        </div>
        <p className="pt-1 text-xs text-gray-500">{t('codNote')}</p>
      </div>

      {serverError && <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{serverError}</div>}

      <motion.button whileTap={{ scale: 0.98 }} disabled={busy || lines.length === 0}
        className="btn-primary-glass min-h-[52px] w-full py-3.5">
        {busy ? t('placing') : `${t('placeOrder')} · ${money(total)}`}
      </motion.button>
    </form>
  )
}