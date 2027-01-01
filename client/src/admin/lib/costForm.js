import { useRef, useState } from 'react'
import { money as baseMoney } from '../../lib/constants'
import { adminLangNow } from './adminLang'

// COST FORMS (Round 21): the plain helpers of components/CostForms.jsx (kept apart for fast refresh): texts, money,
// the digits of an Arabic keyboard, the one-at-a-time submit, and the History lines of a cost entry.
export const isAr = () => adminLangNow() === 'ar'
export const tx = (en, ar) => (isAr() ? ar : en)
export const money = (n) => baseMoney((Number(n) || 0) + 0)
export const field = 'min-h-11 w-full rounded-xl border border-[#E7EAF3] bg-white px-3 text-base sm:text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]'
export const btnPrimary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60'
export const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#E7EAF3] bg-white px-3 text-sm font-medium text-ink hover:bg-[#F1F4FA] disabled:opacity-60'
export const btnDanger = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#DC2626] px-4 text-sm font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-60'
export const today = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10) // Qatar day
export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100 + 0
export const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000 + 0
export const MAX_NOTE = 300

// ٠١٢٣٤٥٦٧٨٩ / ۰۱۲۳۴۵۶۷۸۹, the Arabic decimal mark and thousands separators -> 0123456789 . (what the server reads too)
export function toWestern(v) {
  return String(v ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\u066B/g, '.')
    .replace(/[\u066C,\s]/g, '')
}
export const UNITS_RE = /^\d+$/
export const COST_RE = /^\d+(\.\d{1,3})?$/
export const TOTAL_RE = /^\d+(\.\d{1,2})?$/

export const errText = (e) => (isAr() && e?.messageAr ? e.messageAr : e?.message || 'Error')

// a form sent ONCE at a time (a double tap is ignored; the server refuses it too). The last error is kept whole
// (status, data.code) so a form can offer the right next step (reload, confirm 0, set the stock to 0).
export function useSubmit(fn, onDone) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const lock = useRef(false)
  const run = async (e, ...args) => {
    e?.preventDefault?.()
    if (lock.current) return
    lock.current = true
    setBusy(true); setError(null)
    try { const r = await fn(...args); onDone(r) } catch (err) { setError(err) } finally { lock.current = false; setBusy(false) }
  }
  return { busy, error: error ? errText(error) : '', err: error, run, setError }
}

const FIELD_NAMES = {
  units: ['units', 'القطع'], unitCost: ['unit cost', 'تكلفة القطعة'], total: ['total', 'الإجمالي'], purchasedOn: ['date', 'التاريخ'],
  note: ['label', 'الوصف'], countsInCost: ['real / test', 'حقيقي / تجريبي'], addedToStock: ['added to stock', 'أضيف إلى المخزون'],
  amount: ['amount', 'المبلغ'], date: ['date', 'التاريخ'], platform: ['platform', 'المنصة'], product: ['product', 'المنتج'],
  deliveryCostPerOrder: ['delivery cost per delivered order', 'تكلفة التوصيل لكل طلب مسلّم'], failedDeliveryCost: ['cost of a failed delivery', 'تكلفة التوصيل الفاشل'],
  shippingCostPerOrder: ['default delivery cost of a new order', 'تكلفة التوصيل الافتراضية لطلب جديد'], shippingCost: ['delivery cost', 'تكلفة التوصيل'],
}
const show = (k, v) => {
  if (v === null || v === undefined || v === '') return '–'
  if (typeof v === 'boolean') return k === 'countsInCost' ? (v ? tx('real', 'حقيقي') : tx('test only', 'تجريبي')) : v ? tx('yes', 'نعم') : tx('no', 'لا')
  if (typeof v === 'number') return v.toLocaleString('en', { maximumFractionDigits: 3 })
  if (k === 'product') return `…${String(v).slice(-6)}`
  return String(v)
}
const when = (at) => new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Qatar' })
// one line per change: "Changed units 400 -> 350 on 2 Jan 2027, 10:00 by admin"
export function describe(l) {
  const d = l.details || {}
  const by = l.by || tx('admin', 'مشرف')
  const tail = ` · ${when(l.at)} · ${by}`
  if (l.action === 'cost.purchaseAdd' || l.action === 'adspend.create') {
    const n = d.new || {}
    return tx('Added', 'أضيف') + (n.units ? ` ${n.units} × ${money(n.unitCost)}` : n.amount !== undefined ? ` ${money(n.amount)}` : '') + tail
  }
  if (l.action === 'cost.purchaseDelete' || l.action === 'adspend.delete') return tx('Deleted', 'حُذف') + (d.stock?.applied ? tx(` (stock ${d.stock.old} → ${d.stock.new})`, ` (المخزون ${d.stock.old} ← ${d.stock.new})`) : '') + tail
  if (l.action === 'cost.purchaseRestore' || l.action === 'adspend.restore') return tx('Restored', 'استُرجع') + (d.stock?.applied ? tx(` (stock ${d.stock.old} → ${d.stock.new})`, ` (المخزون ${d.stock.old} ← ${d.stock.new})`) : '') + tail
  if (l.action === 'cost.countsInCost') {
    const c = (d.changes || [])[0]
    return (c ? (c.new ? tx('Marked as real', 'عُلّم كحقيقي') : tx('Marked as test only', 'عُلّم كتجريبي')) : tx('Real / test changed', 'تغيير حقيقي / تجريبي')) + tail
  }
  if (l.action === 'adspend.manualTotal') return tx(`Total ${money(d.old?.total)} → ${money(d.total)}`, `الإجمالي ${money(d.old?.total)} ← ${money(d.total)}`) + tail
  const keys = [...new Set([...Object.keys(d.old || {}), ...Object.keys(d.new || {})])].filter((k) => FIELD_NAMES[k] && show(k, d.old?.[k]) !== show(k, d.new?.[k]))
  const parts = keys.map((k) => `${tx(...FIELD_NAMES[k])} ${show(k, d.old?.[k])} → ${show(k, d.new?.[k])}`)
  return `${tx('Changed', 'تغيير')} ${parts.join(', ') || tx('(no value changed)', '(لم تتغير قيمة)')}${d.stock?.applied ? tx(`; stock ${d.stock.old} → ${d.stock.new}`, `؛ المخزون ${d.stock.old} ← ${d.stock.new}`) : ''}${tail}`
}
// the log rows about one entry (purchase id / 'main' / ad entry id), newest first
export const logFor = (log, id) => (log || []).filter((l) => {
  const d = l.details || {}
  if (d.ref === id || d.entry === id || d.new?.id === id || d.old?.id === id) return true
  if (id === 'main' && l.action === 'cost.purchase') return true
  return Array.isArray(d.changes) && d.changes.some((c) => c && c.id === id && !d.all)
})

