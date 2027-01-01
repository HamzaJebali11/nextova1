import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChevronLeft, History, Pencil, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import { api } from '../../lib/api'
import { money as baseMoney } from '../../lib/constants'
import { optimizeImg } from '../../lib/image'
import { RangeHeader } from '../components/DateRange'
import { useDateRange, forgetFirstDays } from '../useDateRange'
import CountUp from '../components/CountUp'
import { ChartTip } from '../components/ChartKit'
import { C, axisProps, compact, dayLabel } from '../chartStyle'
import { useReducedMotion } from '../lib/motion'
import { forgetBatch } from '../lib/useBatch'
import { ScorecardBadge } from '../components/VerdictBadge'
import { toast } from '../lib/toast'
import { adminLangNow, useAdminLang } from '../lib/adminLang'
import { CountsSwitch, CountsToggle, TestTag } from '../components/CountsSwitch'
import { Sheet, Field, ErrorBox, PurchaseEditor, HistoryButton, ConflictNote } from '../components/CostForms'
import { useSubmit, logFor, toWestern, errText } from '../lib/costForm'

// PRODUCT COSTS (Round 16, Parts 4 + 5): /admin/ads-costs/<productId>
// - the batch tracker (all time): progress to break-even, profit so far, the figures of utils/batch.js trackerOf
// - the summary of the chosen range (default All time): the numbers of Reports (utils/reportData.js profitReport)
// - the purchase (the product's one batch), the ad spend entries, "Set total manually", deleted entries, the change log
// Every change goes through the server (modules/adspend/costs.routes.js), which logs it and keeps it reversible.
const isAr = () => adminLangNow() === 'ar' // the admin's Arabic switch: ?lang=ar (as Best periods and the goal card)
const tx = (en, ar) => (isAr() ? ar : en)
const money = (n) => baseMoney((Number(n) || 0) + 0) // + 0: never "QAR -0"
const pct = (v) => (v === null || v === undefined ? tx('n/a', 'غير متاح') : `${Number(v).toFixed(1)}%`)
const card = 'rounded-[20px] border border-[#E7EAF3] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_8px_24px_rgba(37,99,235,0.06)] sm:p-5'
const field = 'min-h-11 w-full rounded-xl border border-[#E7EAF3] bg-white px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]'
const btnPrimary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60'
const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#E7EAF3] bg-white px-3 text-sm font-medium text-ink hover:bg-[#F1F4FA] disabled:opacity-60'
const SOURCE = { manual: ['Manual', 'يدوي'], weekly: ['Weekly reminder', 'التذكير الأسبوعي'], 'manual-total': ['Manual total', 'إجمالي يدوي'] }
const ACTION = {
  'cost.purchase': ['Purchase edited', 'تعديل الشراء'], 'adspend.create': ['Ad spend added', 'إضافة إنفاق إعلاني'],
  'adspend.edit': ['Ad spend edited', 'تعديل إنفاق إعلاني'], 'adspend.delete': ['Ad spend deleted', 'حذف إنفاق إعلاني'],
  'adspend.restore': ['Ad spend restored', 'استرجاع إنفاق إعلاني'], 'adspend.manualTotal': ['Manual total set', 'تعيين إجمالي يدوي'],
  // Round 19
  'cost.purchaseAdd': ['Purchase added', 'إضافة شراء'], 'cost.purchaseDelete': ['Purchase removed', 'حذف شراء'],
  'cost.countsInCost': ['Counts in cost changed', 'تغيير الحساب في التكلفة'],
  // Round 21
  'cost.purchaseEdit': ['Purchase edited', 'تعديل شراء'], 'cost.purchaseRestore': ['Purchase restored', 'استرجاع شراء'],
}
const today = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10)

// split a total over n days to the cent (the same rule as the server): the first days get the extra cents
const splitCents = (amount, n) => {
  const cents = Math.round((Number(amount) || 0) * 100)
  const each = Math.floor(cents / n)
  return { each: each / 100, extra: cents - each * n }
}
function AdForm({ pid, entry, onClose, onSaved, onReload }) {
  const lang = useAdminLang()
  const [products, setProducts] = useState(null)
  useEffect(() => {
    if (!entry) return undefined
    let off = false
    api('/products/admin/all?limit=100').then((d) => { if (!off) setProducts(d.items || []) }).catch(() => { if (!off) setProducts([]) })
    return () => { off = true }
  }, [entry])
  const [f, setF] = useState(() => entry
    ? { from: entry.date, to: entry.date, amount: String(entry.amount), platform: entry.platform || 'Facebook', note: entry.note || '', editNote: '', range: false, counts: entry.countsInCost !== false, product: pid }
    : { from: today(), to: today(), amount: '', platform: 'Facebook', note: '', range: false, counts: true })
  const s = useSubmit(() => (entry
    ? api(`/adspend/product/${pid}/ads/${entry.id}`, { method: 'PUT', body: { version: entry.version, date: f.from, amount: toWestern(f.amount), platform: f.platform, note: f.note, countsInCost: f.counts !== false, ...(f.product && f.product !== pid ? { product: f.product } : {}), ...(f.editNote.trim() ? { editNote: f.editNote.trim() } : {}) } })
    : api(`/adspend/product/${pid}/ads`, { method: 'POST', body: { from: f.from, to: f.range ? f.to : f.from, amount: toWestern(f.amount), platform: f.platform, countsInCost: f.counts !== false, ...(f.note.trim() ? { note: f.note.trim() } : {}) } })),
  () => onSaved(entry ? tx('Entry saved', 'تم حفظ الإدخال') : tx('Ad spend added', 'تمت إضافة الإنفاق')))
  const n = f.range && f.from && f.to && f.from <= f.to ? Math.round((Date.parse(f.to) - Date.parse(f.from)) / 86400000) + 1 : 1
  const sp = splitCents(f.amount, n)
  return (
    <Sheet title={entry ? tx('Edit ad spend', 'تعديل الإنفاق الإعلاني') : tx('Add ad spend', 'إضافة إنفاق إعلاني')} onClose={onClose}>
      <form onSubmit={s.run} className="space-y-3" data-ad-form>
        <ErrorBox text={s.error}><ConflictNote err={s.err} onReload={() => { onClose(); onReload?.() }} /></ErrorBox>
        {!entry && (
          <div className="flex rounded-xl border border-[#E7EAF3] p-1 text-sm" role="radiogroup" aria-label={tx('Days', 'الأيام')}>
            {[[false, tx('One day', 'يوم واحد')], [true, tx('A range, split evenly', 'فترة، مقسّمة بالتساوي')]].map(([v, l]) => (
              <button key={String(v)} type="button" role="radio" aria-checked={f.range === v} onClick={() => setF({ ...f, range: v })}
                className={`min-h-11 flex-1 rounded-lg px-2 font-medium ${f.range === v ? 'bg-[#2563EB] text-white' : 'text-gray-600 hover:bg-[#F1F4FA]'}`}>{l}</button>
            ))}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={f.range ? tx('From', 'من') : tx('Date', 'التاريخ')}><input type="date" required max={today()} className={field} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          {f.range && <Field label={tx('To', 'إلى')}><input type="date" required min={f.from} max={today()} className={field} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>}
          <Field label={f.range ? tx('Total amount (QAR)', 'المبلغ الإجمالي (ر.ق)') : tx('Amount (QAR)', 'المبلغ (ر.ق)')}>
            <input className={field} inputMode="decimal" required value={f.amount} onChange={(e) => setF({ ...f, amount: toWestern(e.target.value) })} data-amount /></Field>
          <Field label={tx('Platform', 'المنصة')}><input className={field} maxLength={40} value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} /></Field>
        </div>
        {f.range && n > 1 && Number(f.amount) > 0 && (
          <p className="rounded-xl bg-[#F1F4FA] p-3 text-sm" data-split-preview>
            {tx(`${n} daily entries of ${money(sp.each)}`, `${n} إدخالات يومية بقيمة ${money(sp.each)}`)}
            {sp.extra > 0 && tx(` (the first ${sp.extra} get 0.01 more)`, ` (أول ${sp.extra} تزيد 0.01)`)}{tx(': they add up to exactly ', ': مجموعها بالضبط ')}<b>{money(Math.round(Number(f.amount) * 100) / 100)}</b>.
          </p>
        )}
        <CountsSwitch kind="ads" name="adCounts" lang={lang} value={f.counts !== false} onChange={(v) => setF({ ...f, counts: v })} />
        {entry && (
          <Field label={tx('Product', 'المنتج')} hint={f.product !== pid ? tx('The entry moves to that product (and off this page).', 'ينتقل الإدخال إلى ذلك المنتج (ويختفي من هذه الصفحة).') : undefined}>
            <select className={field} value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} data-ad-product disabled={!products}>
              <option value={pid}>{tx('This product', 'هذا المنتج')}</option>
              {(products || []).filter((p) => p._id !== pid).map((p) => <option key={p._id} value={p._id}>{isAr() && p.name?.ar ? p.name.ar : p.name?.en || p.name}</option>)}
            </select>
          </Field>
        )}
        <Field label={tx('Note (optional)', 'ملاحظة (اختياري)')}><input className={field} maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {entry && <Field label={tx('Why this change (optional)', 'سبب التعديل (اختياري)')} hint={tx('Saved in the change log with the old and new values.', 'تُحفظ في سجل التغييرات مع القيم القديمة والجديدة.')}>
          <input className={field} maxLength={300} value={f.editNote} onChange={(e) => setF({ ...f, editNote: e.target.value })} /></Field>}
        <button type="submit" disabled={s.busy} className={`${btnPrimary} w-full`} data-save>{s.busy ? tx('Saving…', 'جارٍ الحفظ…') : entry ? tx('Save', 'حفظ') : tx('Add', 'إضافة')}</button>
      </form>
    </Sheet>
  )
}

function ManualTotalForm({ pid, onClose, onSaved }) {
  const [f, setF] = useState({ type: 'ads', whole: true, from: '', to: today(), total: '', reason: '' })
  const [preview, setPreview] = useState(null)
  const q = `type=${f.type}${f.whole ? '' : `&from=${f.from}&to=${f.to}`}`
  const canPreview = f.whole || (f.from && f.to && f.from <= f.to)
  useEffect(() => {
    if (!canPreview) return
    let off = false
    const t = setTimeout(() => {
      api(`/adspend/product/${pid}/manual-total?${q}`).then((d) => { if (!off) setPreview({ ...d, q }) }).catch((e) => { if (!off) setPreview({ error: e.message, q }) })
    }, 250)
    return () => { off = true; clearTimeout(t) }
  }, [pid, q, canPreview])
  const p = preview?.q === q ? preview : null
  const total = Number(f.total)
  const hasTotal = f.total.trim() !== '' && Number.isFinite(total)
  const s = useSubmit(() => api(`/adspend/product/${pid}/manual-total`, { method: 'POST', body: { type: f.type, ...(f.whole ? {} : { from: f.from, to: f.to }), total: f.total.trim(), reason: f.reason.trim() } }),
    () => onSaved(tx('Manual total saved', 'تم حفظ الإجمالي اليدوي')))
  return (
    <Sheet title={tx('Set total manually', 'تعيين الإجمالي يدويًا')} onClose={onClose}>
      <form onSubmit={s.run} className="space-y-3" data-manual-form>
        <ErrorBox text={s.error} />
        <p className="text-sm text-gray-600">{tx('Your original entries are never changed: one adjustment entry makes the total match what you set. A new total for the same period replaces it.', 'لا تتغير إدخالاتك الأصلية: إدخال تعديل واحد يجعل الإجمالي مطابقًا لما تحدده. إجمالي جديد لنفس الفترة يستبدله.')}</p>
        <div className="flex rounded-xl border border-[#E7EAF3] p-1 text-sm" role="radiogroup" aria-label={tx('Type', 'النوع')}>
          {[['ads', tx('Ad spend', 'الإنفاق الإعلاني')], ['base', tx('Base cost', 'التكلفة الأساسية')]].map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={f.type === v} onClick={() => setF({ ...f, type: v })} data-type={v}
              className={`min-h-11 flex-1 rounded-lg px-2 font-medium ${f.type === v ? 'bg-[#2563EB] text-white' : 'text-gray-600 hover:bg-[#F1F4FA]'}`}>{l}</button>
          ))}
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={f.whole} onChange={(e) => setF({ ...f, whole: e.target.checked, from: f.from || p?.from || '' })} className="h-4 w-4 accent-[#2563EB]" />
          {tx('The whole history', 'كامل السجل')}{f.whole && p?.from ? ` (${p.from} → ${p.to})` : ''}
        </label>
        {!f.whole && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tx('From', 'من')}><input type="date" required max={today()} className={field} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
            <Field label={tx('To', 'إلى')}><input type="date" required min={f.from} max={today()} className={field} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          </div>
        )}
        <Field label={tx('The real total (QAR)', 'الإجمالي الحقيقي (ر.ق)')}><input className={field} inputMode="decimal" required value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} data-total /></Field>
        <Field label={tx('Reason (required)', 'السبب (مطلوب)')}><input className={field} required minLength={3} maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} data-reason /></Field>
        <div className="rounded-xl bg-[#F1F4FA] p-3 text-sm" aria-live="polite" data-manual-preview>
          {p?.error ? <span className="text-red-700">{p.error}</span> : !p ? tx('Calculating…', 'جارٍ الحساب…') : (
            <>
              {tx('Calculated', 'المحسوب')} <b className="tabular-nums">{money(p.calculated)}</b>
              {hasTotal && <>, {tx('you set', 'حدّدت')} <b className="tabular-nums">{money(total)}</b>, {tx('adjustment', 'التعديل')} <b className={`tabular-nums ${total - p.calculated < 0 ? 'text-red-700' : ''}`}>{money(Math.round((total - p.calculated) * 100) / 100)}</b></>}
              {p.existing && <span className="mt-1 block text-xs text-gray-600">{tx(`This replaces the manual total of ${money(p.existing.total)} set by ${p.existing.by || 'an admin'}.`, `يستبدل الإجمالي اليدوي ${money(p.existing.total)} الذي عيّنه ${p.existing.by || 'مشرف'}.`)}</span>}
            </>
          )}
        </div>
        <button type="submit" disabled={s.busy || !p || !!p.error} className={`${btnPrimary} w-full`} data-save>{s.busy ? tx('Saving…', 'جارٍ الحفظ…') : tx('Save total', 'حفظ الإجمالي')}</button>
      </form>
    </Sheet>
  )
}

// Round 21: edit a manual total (the real total and the reason; the adjustment follows for its own period)
function ManualTotalEdit({ pid, entry, onClose, onSaved, onReload }) {
  const [f, setF] = useState({ total: String(entry.total ?? ''), reason: entry.reason || '' })
  const s = useSubmit(() => api(`/adspend/product/${pid}/manual-total/${entry.id}`, { method: 'PUT', body: { version: entry.version, total: toWestern(f.total), reason: f.reason.trim() } }),
    () => onSaved(tx('Manual total saved', 'تم حفظ الإجمالي اليدوي')))
  const bad = !/^\d+(\.\d{1,2})?$/.test(toWestern(f.total)) ? tx('A number, 0 or more, at most 2 decimals', 'رقم، 0 أو أكثر، حتى منزلتين') : ''
  return (
    <Sheet title={tx('Edit manual total', 'تعديل الإجمالي اليدوي')} onClose={onClose} data="manual-edit">
      <form onSubmit={s.run} className="space-y-3" data-manual-edit-form>
        <ErrorBox text={s.error}><ConflictNote err={s.err} onReload={() => { onClose(); onReload?.() }} /></ErrorBox>
        <p className="text-sm text-gray-600">{entry.costType === 'base' ? tx('Base cost', 'التكلفة الأساسية') : tx('Ad spend', 'الإنفاق الإعلاني')} {entry.periodFrom} → {entry.periodTo} · {tx('calculated', 'المحسوب')} {money(entry.calculated)}</p>
        <Field label={tx('The real total (QAR)', 'الإجمالي الحقيقي (ر.ق)')} error={f.total && bad}><input className={field} inputMode="decimal" required value={f.total} onChange={(e) => setF({ ...f, total: toWestern(e.target.value) })} data-total /></Field>
        <Field label={tx('Reason (required)', 'السبب (مطلوب)')}><input className={field} required minLength={3} maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} data-reason /></Field>
        <p className="rounded-xl bg-[#F1F4FA] p-3 text-sm">{tx('The adjustment is recalculated when you save: the total you set minus what is calculated now for this period.', 'يُعاد حساب التعديل عند الحفظ: الإجمالي الذي تحدده ناقص المحسوب الآن لهذه الفترة.')}</p>
        <button type="submit" disabled={s.busy || !!bad || f.reason.trim().length < 3} className={`${btnPrimary} w-full`} data-save>{s.busy ? tx('Saving…', 'جارٍ الحفظ…') : tx('Save changes', 'حفظ التغييرات')}</button>
      </form>
    </Sheet>
  )
}

function ConfirmDelete({ title, text, onClose, onConfirm, label, tone = 'bad', children }) {
  const [note, setNote] = useState('')
  const s = useSubmit(() => onConfirm(note.trim()), onClose)
  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={s.run} className="space-y-3" data-confirm>
        <ErrorBox text={s.error} />
        <div className="text-sm text-gray-700" data-confirm-text>{text}</div>
        {children}
        <Field label={tx('Note (optional)', 'ملاحظة (اختياري)')}><input className={field} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={`${btnGhost} flex-1`}>{tx('Cancel', 'إلغاء')}</button>
          <button type="submit" disabled={s.busy} className={tone === 'bad' ? 'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60' : `${btnPrimary} flex-1`} data-confirm-yes>{label}</button>
        </div>
      </form>
    </Sheet>
  )
}


// a per-row "Counts in cost" switch: PATCH /counts (logged; Undo in the change log)
function RowCounts({ pid, target, id, on, onDone }) {
  const lang = useAdminLang()
  const [busy, setBusy] = useState(false)
  const flip = (v) => {
    setBusy(true)
    api(`/adspend/product/${pid}/counts`, { method: 'PATCH', body: { target, ...(id ? { id } : {}), countsInCost: v } })
      .then(() => onDone(v ? tx('Counted in cost again', 'يُحسب في التكلفة مجدداً') : tx('Marked as test only: not counted', 'عُلّم كتجريبي فقط: غير محسوب')))
      .catch((e) => toast(e.message || 'Error', { tone: 'error' }))
      .finally(() => setBusy(false))
  }
  return <CountsToggle on={on} onChange={flip} busy={busy} lang={lang} />
}

// ---------------------------------------------------------------- the batch tracker card
// extra: a second, information-only line; title: the tooltip of the label; data: a data-* name for the tests
function Box({ label, value, hint, extra, tone, title, data }) {
  return (
    <div className="rounded-2xl bg-[#F1F4FA] p-3" {...(data ? { [`data-box-${data}`]: '' } : {})}>
      <div className="text-xs text-gray-500" title={title || undefined}>{label}</div>
      <div className={`mt-0.5 text-base font-bold tabular-nums ${tone === 'bad' ? 'text-red-700' : tone === 'good' ? 'text-[#047857]' : 'text-ink'}`} data-value>{value}</div>
      {hint && <div className="text-[11px] text-gray-500" data-hint>{hint}</div>}
      {extra && <div className="text-[11px] text-gray-500" data-extra>{extra}</div>}
    </div>
  )
}
function Tracker({ batch, history }) {
  const t = batch.tracker
  const reduce = useReducedMotion()
  if (t.status === 'no-purchase') {
    return (
      <section className={card} data-tracker>
        <h2 className="font-semibold">{tx('Batch to break even', 'الدفعة حتى نقطة التعادل')}</h2>
        <p className="mt-2 text-sm text-gray-600" data-no-real-purchase={batch.onlyTest || undefined}>{batch.onlyTest
          ? tx('No real purchase recorded: only test purchases (not counted). Mark a purchase as real, or add one (Purchases, below).', 'لا يوجد شراء حقيقي مسجّل: مشتريات تجريبية فقط (غير محسوبة). علّم شراءً كحقيقي أو أضف واحداً (المشتريات، بالأسفل).')
          : tx('No purchase recorded: enter the units purchased and the unit cost (Purchase, below).', 'لا يوجد شراء مسجّل: أدخل القطع المشتراة وتكلفة القطعة (الشراء، بالأسفل).')}</p>
      </section>
    )
  }
  const rec = t.recoveredPct
  const positive = t.profit > 0
  // the bar runs to 125% (or further when the batch went beyond), with the 100% marker where break-even is
  const scale = Math.max(125, rec || 0)
  const fill = rec === null ? 0 : Math.min(100, (rec / scale) * 100)
  const mark = (100 / scale) * 100
  const points = history?.points || []
  return (
    <section className={card} data-tracker>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{tx('Batch to break even', 'الدفعة حتى نقطة التعادل')}</h2>
          <p className="text-xs text-gray-500">{tx('All time: delivered revenue against the full cost of the batch.', 'كل الوقت: إيراد الطلبات المسلّمة مقابل التكلفة الكاملة للدفعة.')}</p>
        </div>
        <div className="text-end">
          <div className="text-xs text-gray-500">{tx('Profit so far', 'الربح حتى الآن')}</div>
          <div className={`text-2xl font-bold ${t.profit < 0 ? 'text-red-700' : positive ? 'text-[#047857]' : 'text-ink'}`} data-profit-so-far>
            <CountUp value={t.profit} format={money} />
          </div>
          <div className={`text-xs tabular-nums ${t.profitPerPiece < 0 ? 'text-red-700' : positive ? 'text-[#047857]' : 'text-gray-600'}`} data-per-piece-purchased>
            {money(t.profitPerPiece)} {tx('per piece purchased', 'لكل قطعة مشتراة')}
          </div>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1 flex justify-between text-xs"><span className="font-semibold tabular-nums" data-recovered-pct>{tx('Recovered', 'تم استرداد')} {pct(rec)}</span><span className="text-gray-500">{money(batch.revenue)} / {money(batch.fullCost)}</span></div>
        <div className="relative h-3 rounded-full bg-[#E7EAF3]" role="progressbar" aria-label={tx('Recovered', 'تم استرداد')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(rec || 0))} aria-valuetext={pct(rec)}>
          <motion.div className={`h-3 rounded-full ${positive ? 'bg-[#10B981]' : 'bg-[#2563EB]'}`} style={{ originX: 0 }}
            initial={reduce ? false : { width: 0 }} animate={{ width: `${fill}%` }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} />
          <span className="absolute -top-1 h-5 w-0.5 rounded bg-ink" style={{ insetInlineStart: `${mark}%` }} aria-hidden="true" />
          <span className="absolute top-4 -translate-x-1/2 text-[10px] text-gray-500 rtl:translate-x-1/2" style={{ insetInlineStart: `${mark}%` }} aria-hidden="true">100%</span>
        </div>
        <p className={`mt-6 text-sm font-semibold ${t.status === 'reached' ? 'text-[#047857]' : 'text-ink'}`} data-break-even-text>
          {t.status === 'reached'
            ? tx(`Break-even reached${t.breakEvenPiece ? ` (at piece ${t.breakEvenPiece})` : ''}`, `تم بلوغ نقطة التعادل${t.breakEvenPiece ? ` (عند القطعة ${t.breakEvenPiece})` : ''}`)
            : t.piecesToBreakEven === null ? tx('No price to estimate the break-even', 'لا يوجد سعر لتقدير نقطة التعادل')
              : tx(`Sell ${t.piecesToBreakEven} more ${t.piecesToBreakEven === 1 ? 'piece' : 'pieces'} to break even`, `بِع ${t.piecesToBreakEven} قطعة إضافية للوصول إلى نقطة التعادل`)}
        </p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Box label={tx('Units purchased', 'القطع المشتراة')} value={batch.unitsPurchased} hint={batch.unitsPurchasedIsDefault ? tx('stock + sold', 'المخزون + المباع') : undefined} />
        <Box label={tx('Pieces delivered', 'القطع المسلّمة')} value={batch.unitsDelivered} />
        <Box label={tx('All-in cost / piece', 'التكلفة الشاملة للقطعة')} value={money(t.allInCostPerPiece)} />
        <Box label={tx('Still to recover', 'المتبقي للاسترداد')} value={money(t.stillToRecover)} tone={t.stillToRecover > 0 ? undefined : 'good'} />
        <Box label={tx('Average selling price', 'متوسط سعر البيع')} value={money(t.avgPrice)} hint={t.priceIsCurrent ? tx('based on current price', 'حسب السعر الحالي') : tx('delivered revenue ÷ pieces', 'الإيراد ÷ القطع')} />
        <Box label={tx('Break-even point', 'نقطة التعادل')} value={t.breakEvenPieces === null ? tx('n/a', 'غير متاح') : tx(`${t.breakEvenPieces} pieces`, `${t.breakEvenPieces} قطعة`)} />
        <Box label={tx('Stock left', 'المخزون المتبقي')} value={batch.stock} />
        <Box label={tx('Projected final profit', 'الربح النهائي المتوقع')} value={t.projectedProfit === null ? tx('n/a', 'غير متاح') : money(t.projectedProfit)} tone={t.projectedProfit < 0 ? 'bad' : undefined}
          hint={tx('if every piece sells at the average price', 'إذا بيعت كل القطع بمتوسط السعر')} />
      </div>
      {t.pendingValue > 0 && (
        <p className="mt-3 text-xs text-gray-600" data-pending-line>{tx(`Pending orders would add ${money(t.pendingValue)} if delivered (not counted).`, `الطلبات المعلقة ستضيف ${money(t.pendingValue)} إذا سُلّمت (غير محتسبة).`)}</p>
      )}

      <div className="mt-4">
        <h3 className="mb-1 text-sm font-semibold">{tx('Profit since the batch started', 'الربح منذ بداية الدفعة')}</h3>
        {points.length < 2 ? <p className="text-xs text-gray-500">{tx('Not enough days yet for a line.', 'لا توجد أيام كافية بعد.')}</p> : (
          <div className="h-40" dir="ltr" data-history-chart>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                <XAxis dataKey="day" {...axisProps} tickFormatter={(k) => dayLabel(k, { day: 'numeric', month: 'short' })} minTickGap={24} />
                <YAxis {...axisProps} width={44} tickFormatter={compact} />
                <ReferenceLine y={0} stroke={C.axis} strokeDasharray="4 4" />
                <Tooltip content={<ChartTip titleFormat={(k) => dayLabel(k)} />} />
                <Line type="monotone" dataKey="profit" name={tx('Profit so far', 'الربح حتى الآن')} stroke={positive ? C.success : C.revenue} strokeWidth={2} dot={false} isAnimationActive={!reduce} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- the page
export default function ProductCosts() {
  const { productId: pid } = useParams()
  const lang = useAdminLang() // re-render when ?lang changes
  const r = useDateRange('productCosts', { defaultPreset: 'all', since: ['orders', 'ads', 'purchases'] })
  const [data, setData] = useState(null)
  const [history, setHistory] = useState(null)
  const [error, setError] = useState('')
  const [showDeleted, setShowDeleted] = useState(false)
  const [dialog, setDialog] = useState(null) // { kind, entry }
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let off = false
    api(`/adspend/product/${pid}?${r.query}${showDeleted ? '&deleted=1' : ''}`)
      .then((d) => { if (!off) { setData(d); setError('') } })
      .catch((e) => { if (!off) setError(e.message || 'Error') })
    return () => { off = true }
  }, [pid, r.query, showDeleted, tick])
  useEffect(() => {
    let off = false
    api(`/adspend/product/${pid}/history`).then((h) => { if (!off) setHistory(h) }).catch(() => { if (!off) setHistory({ points: [] }) })
    return () => { off = true }
  }, [pid, tick])

  const done = (msg) => { setDialog(null); forgetBatch(); forgetFirstDays(); reload(); if (msg) toast(msg) }
  // Round 21: a delete shows an Undo for 10 s (it is a soft delete: the same entry comes back, once)
  const doneUndo = (msg, undo) => {
    setDialog(null); forgetBatch(); forgetFirstDays(); reload()
    toast(msg, { stay: 10000, action: { label: tx('Undo', 'تراجع'), onClick: () => undo().then(() => done(tx('Restored', 'تم الاسترجاع'))).catch((e) => toast(errText(e), { tone: 'error' })) } })
  }
  const close = useCallback(() => setDialog(null), [])

  if (error && !data) return <div className={card}><p className="text-sm text-red-700" role="alert">{error}</p><Link to="/admin/ads" className="mt-2 inline-block text-sm underline">{tx('Back to Ads & costs', 'العودة إلى الإعلانات والتكاليف')}</Link></div>
  if (!data) return <div className={`${card} animate-pulse`}><div className="h-6 w-48 rounded bg-[#E7EAF3]" /><div className="mt-4 h-32 rounded bg-[#F1F4FA]" /></div>
  const { product, purchase, batch, summary, entries, deleted, log } = data
  const purchases = data.purchases || []
  const nc = data.notCounted || { total: 0, purchases: 0, units: 0, ads: 0, noRealPurchase: false }
  const r2c = (n) => Math.round((Number(n) || 0) * 100) / 100
  const sm = summary
  const manualTotals = entries.filter((e) => e.source === 'manual-total')
  const deletedPurchases = data.deletedPurchases || []
  // the main purchase in the shape of a purchase row, for THE purchase form (the saved unit cost, not the rounded one)
  const mainEntry = { main: true, id: 'main', version: purchase.version, purchasedOn: purchase.purchasedOn, units: purchase.units || null, unitCost: purchase.rawUnitCost ?? purchase.unitCost,
    note: purchase.note || '', countsInCost: purchase.countsInCost, mainUnitsIsDefault: !purchase.units, effectiveUnits: purchase.mainUnits }

  return (
    <div className="space-y-5 pb-10" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-product-costs>
      {/* back + breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link to={`/admin/ads${lang === 'ar' ? '?lang=ar' : ''}`} className={`${btnGhost} px-2`} aria-label={tx('Back to Ads & costs', 'العودة إلى الإعلانات والتكاليف')} data-back>
          <ChevronLeft size={18} className="rtl:rotate-180" aria-hidden="true" />
        </Link>
        <nav aria-label={tx('Breadcrumb', 'مسار التنقل')}>
          <ol className="flex flex-wrap items-center gap-1 text-gray-500">
            <li><Link to="/admin/ads" className="underline-offset-2 hover:underline">{tx('Ads & costs', 'الإعلانات والتكاليف')}</Link></li>
            <li aria-hidden="true">/</li>
            <li aria-current="page" className="font-medium text-ink">{tx('Product costs', 'تكاليف المنتج')}</li>
          </ol>
        </nav>
      </div>

      <RangeHeader r={r} quick={['month', 'last30']} basis="revenue by delivery date, stock by purchase date, ad spend by entry date"
        title={<span className="flex min-w-0 items-center gap-3">
          {product.image ? <img src={optimizeImg(product.image, 96)} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl object-cover" /> : <span className="h-11 w-11 shrink-0 rounded-xl bg-[#E7EAF3]" />}
          <span className="min-w-0"><span className="block truncate">{isAr() && product.nameAr ? product.nameAr : product.name}</span>
            <span className="block text-sm font-normal text-gray-500">{tx('Product costs', 'تكاليف المنتج')}{!product.active ? ` · ${tx('hidden in store', 'مخفي في المتجر')}` : ''}</span></span>
        </span>}
        note="The batch card is all time. The boxes below follow the range with the Reports rule: the whole batch (unit cost × units purchased) when it was bought in the range, plus the ad spend dated in the range." />

      {/* Round 18: the Product scorecard verdict of this product (the same row as the scorecard, for this range) */}
      <ScorecardBadge key={tick} productId={pid} query={r.query} />

      <Tracker batch={batch} history={history} />

      {/* the range (the same numbers as Reports) */}
      <section className={card} data-summary>
        <h2 className="mb-3 font-semibold">{tx('In this range', 'في هذه الفترة')} <span className="text-xs font-normal text-gray-500">({tx('same rule as Reports', 'نفس قاعدة التقارير')})</span></h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Box label={tx('Units purchased', 'القطع المشتراة')} value={sm.unitsPurchased} hint={tx('the batch', 'الدفعة')} />
          <Box data="base" label={tx('Base cost', 'التكلفة الأساسية')} value={money(sm.baseCost)}
            hint={!(purchase.unitCost > 0 && sm.unitsPurchased > 0) ? tx('No purchase recorded', 'لا توجد عملية شراء مسجّلة')
              : sm.batchInRange ? tx(`${sm.unitsPurchased} pieces purchased`, `${sm.unitsPurchased} قطعة مشتراة`)
                : tx(`Bought ${sm.purchasedOn}, outside this range: no base cost here`, `اشتُريت في ${sm.purchasedOn}، خارج هذه الفترة: لا تكلفة أساسية هنا`)}
            extra={sm.batchInRange && sm.stockLeft > 0 ? tx(`${sm.stockLeft} ${sm.stockLeft === 1 ? 'piece' : 'pieces'} still in stock, ${money(sm.stockValue)}`, `${sm.stockLeft} قطعة ما زالت في المخزون، ${money(sm.stockValue)}`) : ''} />
          <Box label={tx('Ad spend', 'الإنفاق الإعلاني')} value={money(sm.adSpend)} />
          <Box label={tx('Full cost', 'التكلفة الكاملة')} value={money(sm.fullCost)} />
          <Box label={tx('Delivered revenue', 'إيراد المسلّم')} value={money(sm.revenue)} />
          <Box data="profit" label={tx('Profit', 'الربح')} value={money(sm.profit)} tone={sm.profit < 0 ? 'bad' : undefined}
            title={sm.batchInRange ? tx('Includes the full cost of stock bought in this period', 'يشمل التكلفة الكاملة للمخزون المشترى في هذه الفترة') : ''}
            hint={sm.batchInRange ? tx('Includes the full cost of stock bought in this period', 'يشمل التكلفة الكاملة للمخزون المشترى في هذه الفترة') : ''} />
          <Box data="per-delivered" label={tx('Cost per delivered piece', 'التكلفة لكل قطعة مسلّمة')} value={sm.costPerPiece === null ? tx('n/a', 'غير متاح') : money(sm.costPerPiece)}
            hint={tx('full cost ÷ delivered pieces', 'التكلفة الكاملة ÷ القطع المسلّمة')} />
          <Box data="not-counted" label={tx('Not counted (test)', 'غير محسوب (تجريبي)')} value={money(sm.excludedCost || 0)} hint={tx('never part of these numbers', 'لا يدخل في هذه الأرقام أبداً')} />
          <Box label={tx('Ad spend per delivered order', 'الإنفاق لكل طلب مسلّم')} value={sm.adPerOrder === null ? tx('n/a', 'غير متاح') : money(sm.adPerOrder)} />
        </div>
      </section>

      {/* purchases: the product's batch (Round 19: each one real or test only; only the real ones count).
          Round 21: every purchase, the main one included, has Edit (the same form as Add purchase) and History;
          an added one has Delete (Undo for 10 s, then "Deleted entries" for 30 days). */}
      <section className={card} data-purchases>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{tx('Purchases', 'المشتريات')} <span className="text-sm font-normal text-gray-500">· {tx('stock', 'المخزون')} <b className="tabular-nums" data-stock-now>{product.stock}</b></span></h2>
          <button type="button" className={btnPrimary} onClick={() => setDialog({ kind: 'addPurchase' })} data-add-purchase><Plus size={16} aria-hidden="true" /> {tx('Add purchase', 'إضافة شراء')}</button>
        </div>
        <div className={`rounded-2xl ${purchase.countsInCost ? '' : 'opacity-60'}`} data-main-purchase={purchase.countsInCost ? 'real' : 'test'}>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="min-w-0 font-medium">{tx('Main purchase', 'الشراء الرئيسي')}{!purchase.countsInCost && <TestTag lang={lang} />}
              {purchase.note && <span className="ms-2 text-xs font-normal text-gray-500" data-main-note>{purchase.note}</span>}</span>
            <span className="flex flex-wrap items-center gap-1">
              <RowCounts pid={pid} target="main" on={purchase.countsInCost} onDone={done} />
              <HistoryButton items={logFor(log, 'main')} label={tx('History of the main purchase', 'سجل الشراء الرئيسي')} />
              <button type="button" className={btnGhost} onClick={() => setDialog({ kind: 'editPurchase', entry: mainEntry })} data-edit-purchase="main"
                aria-label={tx('Edit main purchase', 'تعديل الشراء الرئيسي')}><Pencil size={15} aria-hidden="true" /> {tx('Edit', 'تعديل')}</button>
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Box label={tx('Date', 'التاريخ')} value={purchase.purchasedOn || '–'} />
            <Box label={tx('Units', 'القطع')} value={purchase.units || purchase.mainUnits} hint={purchase.mainUnitsIsDefault ? tx('not entered: stock + sold', 'غير مُدخل: المخزون + المباع') : undefined} />
            <Box label={tx('Unit cost', 'تكلفة القطعة')} value={money(purchase.unitCost)} />
            <Box label={purchase.countsInCost ? tx('Base cost total', 'إجمالي التكلفة الأساسية') : tx('Not counted (test)', 'غير محسوب (تجريبي)')} value={money(r2c(purchase.unitCost * (purchase.units || purchase.mainUnits || 0)))} hint={purchase.estimated ? tx('estimated from option costs', 'تقدير من تكاليف الخيارات') : batch.baseAdjustments ? tx(`+ ${money(batch.baseAdjustments)} manual correction`, `+ ${money(batch.baseAdjustments)} تصحيح يدوي`) : undefined} />
          </dl>
        </div>
        {purchases.length > 0 && (
          <ul className="mt-3 divide-y divide-[#E7EAF3] rounded-2xl border border-[#E7EAF3]" data-purchase-list>
            {purchases.map((x) => (
              <li key={x.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-sm ${x.countsInCost ? '' : 'bg-[#F6F7F9] text-gray-500'}`} data-purchase-row={x.countsInCost ? 'real' : 'test'} data-purchase-id={x.id}>
                <span className="tabular-nums" data-row-date>{x.purchasedOn}</span>
                <span className="tabular-nums" dir="ltr" data-row-math>{x.units} × {money(x.unitCost)} = <b>{money(x.total)}</b></span>
                {!x.countsInCost && <TestTag lang={lang} />}
                {x.addedToStock && <span className="text-xs text-gray-500">{tx('added to stock', 'أضيف إلى المخزون')}</span>}
                {x.note && <span className="w-full break-words text-xs text-gray-500" data-row-note>{x.note}</span>}
                <span className="ms-auto flex flex-wrap items-center gap-1">
                  <RowCounts pid={pid} target="purchase" id={x.id} on={x.countsInCost} onDone={done} />
                  <HistoryButton items={logFor(log, x.id)} label={tx(`History of the purchase of ${x.purchasedOn}`, `سجل شراء ${x.purchasedOn}`)} />
                  <button type="button" onClick={() => setDialog({ kind: 'editPurchase', entry: x })} aria-label={tx(`Edit purchase of ${x.purchasedOn}`, `تعديل شراء ${x.purchasedOn}`)} data-edit-purchase={x.id}
                    className="inline-grid h-11 w-11 place-items-center rounded-xl text-[#2563EB] hover:bg-[#EFF4FF]"><Pencil size={16} /></button>
                  <button type="button" onClick={() => setDialog({ kind: 'deletePurchase', entry: x })} aria-label={tx(`Delete purchase of ${x.purchasedOn}`, `حذف شراء ${x.purchasedOn}`)} data-delete-purchase={x.id}
                    className="inline-grid h-11 w-11 place-items-center rounded-xl text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {showDeleted && deletedPurchases.length > 0 && (
          <ul className="mt-3 space-y-2" data-deleted-purchases>
            {deletedPurchases.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[#E7EAF3] p-3 text-sm text-gray-600" data-deleted-purchase={x.id}>
                <span className="tabular-nums line-through" dir="ltr">{x.units} × {money(x.unitCost)} = {money(x.total)}</span><span>{x.purchasedOn}</span>
                <span className="text-xs">{tx('deleted by', 'حذفه')} {x.deletedBy} · {tx('restorable until', 'قابل للاسترجاع حتى')} {new Date(x.restoreUntil).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Qatar' })}{x.stockRemoved ? ` · ${tx(`stock +${x.stockRemoved} when restored`, `المخزون +${x.stockRemoved} عند الاسترجاع`)}` : ''}</span>
                <RestorePurchase pid={pid} entry={x} onDone={done} />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F6F7F9] p-3 text-sm text-gray-500" data-not-counted-line>
          <span>{tx('Not counted (test)', 'غير محسوب (تجريبي)')}: <b className="tabular-nums">{money(nc.total)}</b>
            <span className="text-xs"> · {tx(`purchases ${money(nc.purchases)} (${nc.units} units), ad spend ${money(nc.ads)}`, `مشتريات ${money(nc.purchases)} (${nc.units} قطعة)، إنفاق إعلاني ${money(nc.ads)}`)}</span></span>
          <span className="flex flex-wrap gap-2">
            <button type="button" className={btnGhost} onClick={() => setDialog({ kind: 'markAll', value: false })} data-mark-all-test>{tx('Mark all as test', 'علّم الكل كتجريبي')}</button>
            <button type="button" className={btnGhost} onClick={() => setDialog({ kind: 'markAll', value: true })} data-mark-all-real>{tx('Mark all as real', 'علّم الكل كحقيقي')}</button>
          </span>
        </div>
        {nc.noRealPurchase && <p className="mt-2 text-sm font-medium text-gray-700" data-no-real-purchase>{tx('No real purchase recorded', 'لا يوجد شراء حقيقي مسجّل')}</p>}
      </section>

      {/* ad spend */}
      <section className={card} data-ads>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{tx('Ad spend', 'الإنفاق الإعلاني')} <span className="text-sm font-normal text-gray-500">· {money(batch.adsOnly)} {tx('all time', 'كل الوقت')}</span></h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} onClick={() => setDialog({ kind: 'ad' })} data-add-ad><Plus size={16} aria-hidden="true" /> {tx('Add ad spend', 'إضافة إنفاق')}</button>
            <button type="button" className={btnGhost} onClick={() => setDialog({ kind: 'manual' })} data-set-total>{tx('Set total manually', 'تعيين الإجمالي يدويًا')}</button>
          </div>
        </div>
        {manualTotals.length > 0 && (
          <ul className="mb-3 space-y-2">
            {manualTotals.map((m) => (
              <li key={m.id} className={`flex flex-wrap items-center gap-2 rounded-xl border border-[#BFD3FB] bg-[#EFF4FF] p-3 text-sm ${m.countsInCost ? '' : 'opacity-60'}`} data-manual-total={m.id}>
                <span className="rounded-full bg-[#2563EB] px-2 py-0.5 text-[11px] font-semibold text-white">{tx('Manual total', 'إجمالي يدوي')}</span>{!m.countsInCost && <TestTag lang={lang} />}
                <span>{m.costType === 'base' ? tx('Base cost', 'التكلفة الأساسية') : tx('Ad spend', 'الإنفاق الإعلاني')} {m.periodFrom} → {m.periodTo}: <b className="tabular-nums">{money(m.total)}</b>
                  <span className="text-gray-600"> ({tx('calculated', 'المحسوب')} {money(m.calculated)}, {tx('adjustment', 'التعديل')} {money(m.amount)})</span></span>
                <span className="basis-full text-xs text-gray-600 sm:basis-auto">{m.reason} · {m.by}{m.at ? ` · ${new Date(m.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Qatar' })}` : ''}</span>
                <span className="ms-auto flex items-center gap-1"><RowCounts pid={pid} target="ad" id={m.id} on={m.countsInCost} onDone={done} /><HistoryButton items={logFor(log, m.id)} /></span>
                <button type="button" className={btnGhost} onClick={() => setDialog({ kind: 'manualEdit', entry: m })} data-edit-total={m.id}><Pencil size={15} aria-hidden="true" /> {tx('Edit', 'تعديل')}</button>
                <button type="button" className={btnGhost} onClick={() => setDialog({ kind: 'undo', entry: m })} data-undo-total><Undo2 size={15} aria-hidden="true" /> {tx('Undo', 'تراجع')}</button>
              </li>
            ))}
          </ul>
        )}
        {entries.filter((e) => e.source !== 'manual-total').length === 0 ? <p className="text-sm text-gray-500">{tx('No ad spend for this product yet.', 'لا يوجد إنفاق إعلاني لهذا المنتج بعد.')}</p> : (
          <>
            {/* phone: stacked cards; wider: a table */}
            <ul className="space-y-2 md:hidden">
              {entries.filter((e) => e.source !== 'manual-total').map((e) => (
                <li key={e.id} className={`rounded-xl border border-[#E7EAF3] p-3 ${e.countsInCost ? '' : 'bg-[#F6F7F9] text-gray-500'}`} data-entry={e.id} data-counts={e.countsInCost ? 'real' : 'test'}>
                  <div className="flex items-center justify-between gap-2"><b className="tabular-nums">{money(e.amount)}{!e.countsInCost && <TestTag lang={lang} />}</b><span className="text-sm text-gray-600">{e.date}{e.days > 1 ? ` +${e.days - 1}d` : ''}</span></div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-600"><span className="rounded-full bg-[#F1F4FA] px-2 py-0.5">{tx(...SOURCE[e.source])}</span>{e.platform}{e.note && <span className="w-full">{e.note}</span>}</div>
                  <div className="mt-2 flex gap-2">
                    <RowCounts pid={pid} target="ad" id={e.id} on={e.countsInCost} onDone={done} />
                    <HistoryButton items={logFor(log, e.id)} />
                    <button type="button" className={`${btnGhost} flex-1`} onClick={() => setDialog({ kind: 'ad', entry: e })} data-edit-ad={e.id}><Pencil size={15} aria-hidden="true" /> {tx('Edit', 'تعديل')}</button>
                    <button type="button" className={`${btnGhost} flex-1 text-red-700`} onClick={() => setDialog({ kind: 'delete', entry: e })}><Trash2 size={15} aria-hidden="true" /> {tx('Delete', 'حذف')}</button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-[#E7EAF3] text-xs text-gray-500"><th className="py-2 text-start">{tx('Date', 'التاريخ')}</th><th className="text-end">{tx('Amount', 'المبلغ')}</th><th className="ps-4 text-start">{tx('Source', 'المصدر')}</th><th className="text-start">{tx('Platform', 'المنصة')}</th><th className="text-start">{tx('Note', 'ملاحظة')}</th><th className="text-start">{tx('Counts in cost', 'يُحسب في التكلفة')}</th><th className="w-48"><span className="sr-only">{tx('Actions', 'إجراءات')}</span></th></tr></thead>
                <tbody className="divide-y divide-[#E7EAF3]">
                  {entries.filter((e) => e.source !== 'manual-total').map((e) => (
                    <tr key={e.id} data-entry={e.id} data-counts={e.countsInCost ? 'real' : 'test'} className={e.countsInCost ? '' : 'bg-[#F6F7F9] text-gray-500'}>
                      <td className="py-2 tabular-nums">{e.date}{e.days > 1 ? <span className="text-xs text-gray-500"> ({e.days} {tx('days', 'أيام')})</span> : ''}</td>
                      <td className="text-end font-semibold tabular-nums">{money(e.amount)}{!e.countsInCost && <TestTag lang={lang} />}</td>
                      <td className="ps-4"><span className="rounded-full bg-[#F1F4FA] px-2 py-0.5 text-xs">{tx(...SOURCE[e.source])}</span></td>
                      <td className="text-gray-600">{e.platform}</td>
                      <td className="max-w-[16rem] truncate text-gray-600" title={e.note}>{e.note}</td>
                      <td><RowCounts pid={pid} target="ad" id={e.id} on={e.countsInCost} onDone={done} /></td>
                      <td className="whitespace-nowrap text-end">
                        <HistoryButton items={logFor(log, e.id)} />
                        <button type="button" onClick={() => setDialog({ kind: 'ad', entry: e })} data-edit-ad={e.id} aria-label={tx(`Edit entry of ${e.date}`, `تعديل إدخال ${e.date}`)} className="inline-grid h-11 w-11 place-items-center rounded-xl text-gray-600 hover:bg-[#F1F4FA]"><Pencil size={16} /></button>
                        <button type="button" onClick={() => setDialog({ kind: 'delete', entry: e })} aria-label={tx(`Delete entry of ${e.date}`, `حذف إدخال ${e.date}`)} className="inline-grid h-11 w-11 place-items-center rounded-xl text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <label className="mt-4 flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} className="h-4 w-4 accent-[#2563EB]" data-show-deleted />
          {tx('Deleted entries (restorable for 30 days)', 'الإدخالات المحذوفة (قابلة للاسترجاع لمدة 30 يومًا)')}
        </label>
        {showDeleted && (
          deleted.length === 0 ? <p className="text-sm text-gray-500">{tx('Nothing deleted in the last 30 days.', 'لا شيء محذوف في آخر 30 يومًا.')}</p> : (
            <ul className="mt-2 space-y-2">
              {deleted.map((e) => (
                <li key={e.trashId} className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[#E7EAF3] p-3 text-sm text-gray-600" data-deleted={e.id}>
                  <span className="tabular-nums line-through">{money(e.amount)}</span><span>{e.date}</span><span className="rounded-full bg-[#F1F4FA] px-2 py-0.5 text-xs">{tx(...SOURCE[e.source])}</span>
                  <span className="text-xs">{tx('deleted by', 'حذفه')} {e.deletedBy} · {tx('restorable until', 'قابل للاسترجاع حتى')} {new Date(e.restoreUntil).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Qatar' })}</span>
                  <RestoreButton pid={pid} entry={e} onDone={done} />
                </li>
              ))}
            </ul>
          )
        )}
      </section>

      {/* change log */}
      <details className={card} data-log>
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold"><History size={16} aria-hidden="true" /> {tx('Change log', 'سجل التغييرات')} <span className="text-sm font-normal text-gray-500">({log.length})</span></summary>
        {log.length === 0 ? <p className="mt-2 text-sm text-gray-500">{tx('No changes yet.', 'لا توجد تغييرات بعد.')}</p> : (
          <ul className="mt-2 divide-y divide-[#E7EAF3] text-sm">
            {log.map((l) => (
              <li key={l.id} className="py-2" data-log-row={l.action}>
                <div className="flex flex-wrap justify-between gap-2"><b>{tx(...(ACTION[l.action] || [l.action, l.action]))}</b><span className="text-xs text-gray-500">{l.by} · {new Date(l.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Qatar' })}</span></div>
                <LogDetails d={l.details} />
                {l.action === 'cost.countsInCost' && !l.details?.undone && !l.details?.undo && (
                  <UndoCounts pid={pid} logId={l.id} onDone={done} />
                )}
              </li>
            ))}
          </ul>
        )}
      </details>

      <AnimatePresence>
        {dialog?.kind === 'editPurchase' && <PurchaseEditor key="ep" pid={pid} purchase={dialog.entry} stock={product.stock} onClose={close} onSaved={done} onReload={reload} />}
        {dialog?.kind === 'ad' && <AdForm key="a" pid={pid} entry={dialog.entry} onClose={close} onSaved={done} onReload={reload} />}
        {dialog?.kind === 'manualEdit' && <ManualTotalEdit key="me" pid={pid} entry={dialog.entry} onClose={close} onSaved={done} onReload={reload} />}
        {dialog?.kind === 'manual' && <ManualTotalForm key="m" pid={pid} onClose={close} onSaved={done} />}
        {dialog?.kind === 'addPurchase' && <PurchaseEditor key="ap" pid={pid} purchase={null} stock={product.stock} onClose={close} onSaved={done} />}
        {dialog?.kind === 'deletePurchase' && (
          <DeletePurchase key="dp" pid={pid} entry={dialog.entry} stock={product.stock} onClose={close}
            onDeleted={() => doneUndo(tx('Purchase deleted', 'تم حذف الشراء'), () => api(`/adspend/product/${pid}/purchases/${dialog.entry.id}/restore`, { method: 'POST' }))} />
        )}
        {dialog?.kind === 'markAll' && (
          <ConfirmDelete key="ma" tone={dialog.value ? 'ok' : 'bad'} onClose={close}
            title={dialog.value ? tx('Mark everything as real?', 'تعليم الكل كحقيقي؟') : tx('Mark everything as test only?', 'تعليم الكل كتجريبي فقط؟')}
            label={dialog.value ? tx('Mark all as real', 'علّم الكل كحقيقي') : tx('Mark all as test', 'علّم الكل كتجريبي')}
            text={dialog.value
              ? tx('Every purchase and ad spend entry of this product will count in cost and profit again. Each old value is kept in the change log, with Undo.', 'كل المشتريات وإدخالات الإنفاق الإعلاني لهذا المنتج ستُحسب مجدداً في التكلفة والربح. تُحفظ كل قيمة قديمة في سجل التغييرات مع إمكانية التراجع.')
              : tx('Every purchase and ad spend entry of this product will stop counting in cost and profit (they stay listed, in grey). Each old value is kept in the change log, with Undo.', 'كل المشتريات وإدخالات الإنفاق الإعلاني لهذا المنتج لن تُحسب في التكلفة والربح (تبقى ظاهرة بالرمادي). تُحفظ كل قيمة قديمة في سجل التغييرات مع إمكانية التراجع.')}
            onConfirm={(note) => api(`/adspend/product/${pid}/counts-all`, { method: 'POST', body: { countsInCost: dialog.value, ...(note ? { note } : {}) } }).then((x) => done(x.changed ? tx(`${x.changed} record(s) changed`, `تم تغيير ${x.changed} سجل`) : tx('Nothing to change', 'لا شيء لتغييره')))} />
        )}
        {dialog?.kind === 'delete' && (
          <ConfirmDelete key="d" title={tx('Delete ad spend entry?', 'حذف إدخال الإنفاق؟')} label={tx('Delete', 'حذف')} onClose={close}
            text={<>
              <p><b dir="ltr">{money(dialog.entry.amount)}</b> · {dialog.entry.date} · {dialog.entry.platform}{dialog.entry.note ? ` · ${dialog.entry.note}` : ''}</p>
              <p className="mt-1" data-delete-effect>{dialog.entry.countsInCost ? tx(`Profit will change by ${money(dialog.entry.amount)} (the cost of ${dialog.entry.date} goes down).`, `سيتغير الربح بمقدار ${money(dialog.entry.amount)} (تنخفض تكلفة ${dialog.entry.date}).`) : tx('Test only: no effect on cost or profit.', 'تجريبي فقط: لا أثر على التكلفة أو الربح.')}</p>
              <p className="mt-1 text-xs text-gray-500">{tx('Undo for 10 seconds, then "Deleted entries" for 30 days.', 'تراجع لمدة 10 ثوانٍ، ثم "الإدخالات المحذوفة" لمدة 30 يومًا.')}</p>
            </>}
            onConfirm={(note) => api(`/adspend/product/${pid}/ads/${dialog.entry.id}`, { method: 'DELETE', body: note ? { note } : {} }).then(() => doneUndo(tx('Entry deleted', 'تم حذف الإدخال'), () => api(`/adspend/product/${pid}/ads/${dialog.entry.id}/restore`, { method: 'POST' })))} />
        )}
        {dialog?.kind === 'undo' && (
          <ConfirmDelete key="u" title={tx('Undo manual total?', 'التراجع عن الإجمالي اليدوي؟')} label={tx('Undo', 'تراجع')} onClose={close}
            text={tx('The adjustment entry is removed, so the calculated total counts again. It stays in "Deleted entries" for 30 days.', 'يُزال إدخال التعديل فيعود الإجمالي المحسوب. يبقى في "الإدخالات المحذوفة" لمدة 30 يومًا.')}
            onConfirm={() => api(`/adspend/product/${pid}/manual-total/${dialog.entry.id}`, { method: 'DELETE' }).then(() => done(tx('Manual total undone', 'تم التراجع عن الإجمالي اليدوي')))} />
        )}
      </AnimatePresence>
    </div>
  )
}

// Round 19: put back the values a "Counts in cost" change replaced (one row or "Mark all")
function UndoCounts({ pid, logId, onDone }) {
  const s = useSubmit(() => api(`/adspend/product/${pid}/counts/undo/${logId}`, { method: 'POST' }), () => onDone(tx('Change undone', 'تم التراجع عن التغيير')))
  return (
    <span className="mt-1 flex items-center gap-2">
      <button type="button" disabled={s.busy} onClick={s.run} className={btnGhost} data-undo-counts><Undo2 size={15} aria-hidden="true" /> {tx('Undo', 'تراجع')}</button>
      {s.error && <span className="text-xs text-red-700" role="alert">{s.error}</span>}
    </span>
  )
}

function RestorePurchase({ pid, entry, onDone }) {
  const s = useSubmit(() => api(`/adspend/product/${pid}/purchases/${entry.id}/restore`, { method: 'POST' }), () => onDone(tx('Purchase restored', 'تم استرجاع الشراء')))
  return (
    <span className="ms-auto flex items-center gap-2">
      {s.error && <span className="text-xs text-red-700" role="alert">{s.error}</span>}
      <button type="button" disabled={s.busy} onClick={s.run} className={btnGhost} data-restore-purchase><RotateCcw size={15} aria-hidden="true" /> {tx('Restore', 'استرجاع')}</button>
    </span>
  )
}

// Round 21: delete an added purchase: what it is, what it does (stock, profit), then Undo for 10 s
function DeletePurchase({ pid, entry, stock, onClose, onDeleted }) {
  const [note, setNote] = useState('')
  const [clamp, setClamp] = useState(false)
  const now = Math.max(0, Number(stock) || 0)
  const off = entry.addedToStock ? entry.units : 0
  const negative = now - off < 0
  const s = useSubmit(() => api(`/adspend/product/${pid}/purchases/${entry.id}`, { method: 'DELETE', body: { version: entry.version, ...(clamp ? { clampStock: true } : {}), ...(note.trim() ? { note: note.trim() } : {}) } }), onDeleted)
  return (
    <Sheet title={tx('Delete this purchase?', 'حذف هذا الشراء؟')} onClose={onClose} data="delete-purchase-dialog">
      <form onSubmit={s.run} className="space-y-3" data-confirm>
        <ErrorBox text={s.error} />
        <div className="rounded-xl bg-[#F1F4FA] p-3 text-sm">
          <p className="font-semibold tabular-nums" dir="ltr">{entry.purchasedOn} · {entry.units} × {money(entry.unitCost)} = {money(entry.total)}</p>
          {entry.note && <p className="mt-1 text-xs text-gray-600">{entry.note}</p>}
        </div>
        <ul className="space-y-1 text-sm" data-delete-effect>
          <li>{off ? (negative ? tx(`Stock will decrease by ${off}, but it is only ${now}.`, `سينخفض المخزون بمقدار ${off}، لكنه ${now} فقط.`) : tx(`Stock will decrease by ${off} (from ${now} to ${now - off})`, `سينخفض المخزون بمقدار ${off} (من ${now} إلى ${now - off})`)) : tx('Stock does not change (these units were not added to stock).', 'لا يتغير المخزون (لم تُضف هذه القطع إلى المخزون).')}</li>
          <li>{entry.countsInCost ? tx(`Profit will change by ${money(entry.total)} (the cost of ${entry.purchasedOn} goes down).`, `سيتغير الربح بمقدار ${money(entry.total)} (تنخفض تكلفة ${entry.purchasedOn}).`) : tx('Test only: no effect on cost or profit.', 'تجريبي فقط: لا أثر على التكلفة أو الربح.')}</li>
          <li className="text-xs text-gray-500">{tx('Undo for 10 seconds, then "Deleted entries" for 30 days.', 'تراجع لمدة 10 ثوانٍ، ثم "الإدخالات المحذوفة" لمدة 30 يومًا.')}</li>
        </ul>
        {negative && (
          <label className="flex min-h-11 items-center gap-2 rounded-xl bg-[#FEF2F2] p-3 text-sm font-medium text-[#B91C1C]">
            <input type="checkbox" className="h-5 w-5 accent-[#DC2626]" checked={clamp} onChange={(e) => setClamp(e.target.checked)} data-clamp />
            {tx(`Stock cannot go below 0: set it to 0 (from ${now}). Orders already placed keep their quantities.`, `لا يمكن أن ينزل المخزون تحت 0: اجعله 0 (من ${now}). الطلبات المسجلة تحتفظ بكمياتها.`)}
          </label>
        )}
        <Field label={tx('Note (optional)', 'ملاحظة (اختياري)')}><input className={field} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={`${btnGhost} flex-1`}>{tx('Cancel', 'إلغاء')}</button>
          <button type="submit" disabled={s.busy || (negative && !clamp)} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60" data-confirm-yes>{tx('Delete', 'حذف')}</button>
        </div>
      </form>
    </Sheet>
  )
}

function RestoreButton({ pid, entry, onDone }) {
  const s = useSubmit(() => api(`/adspend/product/${pid}/ads/${entry.id}/restore`, { method: 'POST' }), () => onDone(tx('Entry restored', 'تم الاسترجاع')))
  return (
    <span className="ms-auto flex items-center gap-2">
      {s.error && <span className="text-xs text-red-700" role="alert">{s.error}</span>}
      <button type="button" disabled={s.busy} onClick={s.run} className={btnGhost} data-restore><RotateCcw size={15} aria-hidden="true" /> {tx('Restore', 'استرجاع')}</button>
    </span>
  )
}

// old -> new values of a change, in one line each
function LogDetails({ d }) {
  const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('en', { maximumFractionDigits: 2 }) : v === null || v === undefined || v === '' ? '–' : String(v))
  const keys = [...new Set([...Object.keys(d.old || {}), ...Object.keys(d.new || {})])].filter((k) => !['id', 'createdAt', 'updatedAt', 'source'].includes(k))
  return (
    <div className="mt-1 space-y-0.5 text-xs text-gray-600">
      {d.type && <div>{d.type === 'base' ? 'Base cost' : 'Ad spend'} {d.from} → {d.to}: {tx('calculated', 'المحسوب')} {money(d.calculated)}, {tx('set', 'المحدد')} {money(d.total)}, {tx('adjustment', 'التعديل')} {money(d.adjustment)}{d.replaced ? ` (${tx('replaced', 'استبدال')} ${money(d.old?.total)})` : ''}</div>}
      {d.reason && <div>{tx('Reason', 'السبب')}: {d.reason}</div>}
      {Array.isArray(d.changes) && <div data-log-changes>{d.all ? tx('Mark all', 'تعليم الكل') : d.undo ? tx('Undo', 'تراجع') : ''} {tx(`${d.changes.length} record(s)`, `${d.changes.length} سجل`)}{d.undone ? ` · ${tx('undone', 'تم التراجع')}` : ''}</div>}
      {!d.type && keys.map((k) => {
        const a = d.old?.[k], b = d.new?.[k]
        if (d.old && d.new && fmt(a) === fmt(b)) return null
        return <div key={k}>{k}: {d.old ? <><span className="line-through">{fmt(a)}</span> → </> : null}{d.new ? fmt(b) : ''}</div>
      })}
      {d.note && <div>{tx('Note', 'ملاحظة')}: {d.note}</div>}
    </div>
  )
}
