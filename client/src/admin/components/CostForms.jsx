import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { History, X } from 'lucide-react'
import { api } from '../../lib/api'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { T as TR, useReducedMotion } from '../lib/motion'
import { useAdminLang } from '../lib/adminLang'
import { tx, money, field, btnPrimary, btnGhost, btnDanger, today, r2, r3, MAX_NOTE, toWestern, UNITS_RE, COST_RE, TOTAL_RE, errText, useSubmit, describe, isAr } from '../lib/costForm'
import { CountsSwitch } from './CountsSwitch'

// COST FORMS (Round 21): the pieces every cost entry form shares (Product costs, Ads and costs, Settings):
// the dialog (a centred modal on a computer, a bottom sheet on a phone), fields, the one-at-a-time submit, the digits
// typed on an Arabic keyboard, the History popover, and THE purchase form used for "Add purchase" and for editing the
// main purchase and every added batch (one component, one server route: PUT /adspend/product/<id>/purchases/<id|main>).
// ---------------------------------------------------------------- dialog: modal (computer) / bottom sheet (phone)
// focus moves in, stays in (Tab), and goes back to the button that opened it (the row's Edit) when it closes
export function Sheet({ title, onClose, children, data }) {
  const ref = useRef(null)
  const id = useId()
  useDialogFocus(ref, true)
  const reduce = useReducedMotion()
  useEffect(() => {
    const on = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', on)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', on); document.body.style.overflow = prev }
  }, [onClose])
  return createPortal(
    <motion.div className="fixed inset-0 z-[var(--z-modal)] flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={TR.panel} onClick={onClose}>
      <motion.div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} onClick={(e) => e.stopPropagation()} dir={isAr() ? 'rtl' : undefined}
        initial={reduce ? false : { y: 32 }} animate={{ y: 0 }} exit={reduce ? undefined : { y: 32 }} transition={TR.panel} {...(data ? { [`data-${data}`]: '' } : {})}
        className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-[20px] bg-white shadow-[var(--a-modal-shadow)] sm:rounded-[20px]" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <div className="flex items-center justify-between border-b border-[#E7EAF3] px-4 py-3">
          <h2 id={id} className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tx('Close', 'إغلاق')} className="grid h-11 w-11 place-items-center rounded-xl hover:bg-[#F1F4FA]"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-4 py-4">{children}</div>
      </motion.div>
    </motion.div>,
    document.body,
  )
}
export function Field({ label, hint, children, error }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs font-medium text-[#B91C1C]" role="alert">{error}</span> : hint ? <span className="mt-1 block text-xs text-gray-500">{hint}</span> : null}
    </label>
  )
}
export const ErrorBox = ({ text, children }) => (text ? (
  <div role="alert" className="mb-3 rounded-xl bg-[#FEF2F2] p-3 text-sm font-medium text-[#B91C1C]" data-form-error>{text}{children}</div>
) : null)
// the "This entry was changed, reload" message (two tabs): a Reload button next to it
export function ConflictNote({ err, onReload }) {
  if (err?.data?.code !== 'conflict') return null
  return <button type="button" className={`${btnGhost} mt-2 w-full`} onClick={onReload} data-reload>{tx('Reload', 'إعادة التحميل')}</button>
}

// ---------------------------------------------------------------- History (the last changes of one entry)
// a small "History" button; the list opens under it (items, or load() the first time it opens)
export function HistoryButton({ items, load, label }) {
  const lang = useAdminLang()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(null)
  const rows = items || loaded
  const [err, setErr] = useState('')
  const box = useRef(null)
  const id = useId()
  useEffect(() => {
    if (!open) return undefined
    if (!items && load) load().then((r) => setLoaded(r)).catch((e) => setErr(errText(e)))
    const out = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc) }
  }, [open, items, load])
  return (
    <span className="relative inline-flex" ref={box} data-history>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-xs font-medium text-[#2563EB] hover:bg-[#EFF4FF]" aria-label={label || tx('History', 'السجل')}>
        <History size={14} aria-hidden="true" /> {tx('History', 'السجل')}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div id={id} role="region" aria-label={tx('Last changes', 'آخر التغييرات')} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={TR.panel}
            dir={lang === 'ar' ? 'rtl' : undefined}
            className="absolute end-0 top-full z-[var(--z-dropdown)] mt-1 w-[min(86vw,22rem)] rounded-2xl border border-[#E7EAF3] bg-white p-3 text-xs text-gray-700 shadow-[0_10px_28px_rgba(30,64,175,0.14)]" data-history-list>
            {err ? <p className="text-[#B91C1C]">{err}</p> : !rows ? <p>{tx('Loading…', 'جارٍ التحميل…')}</p> : rows.length === 0 ? <p>{tx('No changes recorded yet.', 'لا توجد تغييرات مسجلة بعد.')}</p> : (
              <ul className="space-y-1.5">{rows.slice(0, 8).map((l) => <li key={l.id} data-history-row={l.action}>{describe(l)}</li>)}</ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  )
}

// ---------------------------------------------------------------- THE purchase form (add / edit main / edit batch)
// purchase: null (add), { main: true, ... } (the main purchase) or a batch row. stock: the product's stock now.
// Only what you change is sent: a value you do not touch stays exactly as it is saved.
export function PurchaseEditor({ pid, purchase, stock = 0, onClose, onSaved, onReload }) {
  const lang = useAdminLang()
  const adding = !purchase
  const main = !!purchase?.main
  const startCost = adding ? '' : String(purchase.unitCost ?? '')
  const startUnits = adding ? '' : purchase.units ? String(purchase.units) : ''
  const startTotal = adding ? '' : purchase.units ? String(r2((Number(purchase.unitCost) || 0) * purchase.units)) : ''
  const [f, setF] = useState(() => ({
    purchasedOn: adding ? today() : purchase.purchasedOn || '',
    units: startUnits, unitCost: startCost, total: startTotal, edited: null, // 'unitCost' | 'total': the one you typed
    note: adding ? '' : purchase.note || '', counts: adding ? true : purchase.countsInCost !== false,
    addToStock: adding ? true : !!purchase.addedToStock, editNote: '', confirmZero: false,
  }))
  const [clamp, setClamp] = useState(false)
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }))
  const units = UNITS_RE.test(f.units) ? Number(f.units) : main && f.units === '' ? Number(purchase?.effectiveUnits) || 0 : NaN
  // the one you typed decides the other one
  const onUnits = (v) => {
    const u = toWestern(v)
    setF((o) => {
      const n = UNITS_RE.test(u) ? Number(u) : 0
      if (o.edited === 'total' && n > 0 && TOTAL_RE.test(o.total)) return { ...o, units: u, unitCost: String(r3(Number(o.total) / n)) }
      return { ...o, units: u, total: n > 0 && COST_RE.test(o.unitCost) ? String(r2(n * Number(o.unitCost))) : o.total }
    })
  }
  const onCost = (v) => { const c = toWestern(v); setF((o) => ({ ...o, unitCost: c, edited: 'unitCost', total: units > 0 && COST_RE.test(c) ? String(r2(units * Number(c))) : o.total })) }
  const onTotal = (v) => { const t = toWestern(v); setF((o) => ({ ...o, total: t, edited: 'total', unitCost: units > 0 && TOTAL_RE.test(t) ? String(r3(Number(t) / units)) : o.unitCost })) }

  // checks (the server checks the same)
  const errs = {}
  const t = today()
  if (!f.purchasedOn && !main) errs.purchasedOn = tx('Choose the date', 'اختر التاريخ')
  else if (f.purchasedOn && f.purchasedOn > t) errs.purchasedOn = tx('The date cannot be in the future', 'لا يمكن أن يكون التاريخ في المستقبل')
  else if (f.purchasedOn && f.purchasedOn < '2000-01-01') errs.purchasedOn = tx('Not before 2000-01-01', 'ليس قبل 2000-01-01')
  if (!(main && f.units === '')) {
    if (!UNITS_RE.test(f.units) || Number(f.units) < 1) errs.units = tx('A whole number, at least 1', 'عدد صحيح، 1 على الأقل')
    else if (Number(f.units) > 1000000) errs.units = tx('At most 1,000,000', 'الحد الأقصى 1,000,000')
  }
  if (f.edited === 'total') {
    if (!TOTAL_RE.test(f.total)) errs.total = tx('A number, at most 2 decimals', 'رقم، حتى منزلتين عشريتين')
    else if (Number(f.total) > 10000000) errs.total = tx('At most 10,000,000', 'الحد الأقصى 10,000,000')
  } else if (f.unitCost !== startCost && !COST_RE.test(f.unitCost)) errs.unitCost = tx('A number, at most 3 decimals', 'رقم، حتى 3 منازل عشرية') // an older saved value is kept as it is
  else if (f.unitCost === '' && adding) errs.unitCost = tx('Enter the unit cost or the total', 'أدخل تكلفة القطعة أو الإجمالي')
  else if (Number(f.unitCost) > 100000) errs.unitCost = tx('At most 100,000', 'الحد الأقصى 100,000')
  if (f.note.length > MAX_NOTE) errs.note = tx(`At most ${MAX_NOTE} characters`, `الحد الأقصى ${MAX_NOTE} حرفاً`)
  const cost = Number(f.edited === 'total' ? (units > 0 ? Number(f.total) / units : 0) : f.unitCost) || 0
  const zero = !errs.unitCost && !errs.total && (f.unitCost !== '' || f.total !== '') && cost === 0 && (adding || f.unitCost !== startCost || f.total !== startTotal)
  const total = units > 0 ? r2(units * (f.edited === 'total' ? r3(cost) : cost)) : 0

  // the stock preview: the DIFFERENCE only (purchaseEdit.js on the server)
  const before = adding || main ? 0 : purchase.addedToStock ? Number(purchase.units) || 0 : 0
  const after = main ? 0 : f.addToStock && units > 0 ? units : 0
  const delta = main ? 0 : after - before
  const stockNow = Math.max(0, Number(stock) || 0)
  const negative = stockNow + delta < 0

  const changed = (k, start) => (adding ? true : f[k] !== start)
  const s = useSubmit(async (dry) => {
    const body = {}
    if (changed('purchasedOn', purchase?.purchasedOn || '')) body.purchasedOn = f.purchasedOn
    if (changed('units', startUnits)) body.units = main && f.units === '' ? '' : f.units
    if (f.edited === 'total' && changed('total', startTotal)) body.total = f.total
    else if (changed('unitCost', startCost)) body.unitCost = f.unitCost
    if (changed('note', purchase?.note || '')) body.note = f.note.trim()
    if (adding || f.counts !== (purchase.countsInCost !== false)) body.countsInCost = f.counts
    if (!main && (adding || f.addToStock !== !!purchase.addedToStock)) body.addToStock = f.addToStock
    if (zero) body.confirmZero = f.confirmZero
    if (adding) return api(`/adspend/product/${pid}/purchases`, { method: 'POST', body })
    if (!Object.keys(body).length) return { nothing: true }
    if (f.editNote.trim()) body.editNote = f.editNote.trim()
    if (clamp) body.clampStock = true
    if (dry) body.dryRun = true
    return api(`/adspend/product/${pid}/purchases/${main ? 'main' : purchase.id}`, { method: 'PUT', body: { ...body, version: purchase.version } })
  }, (r) => {
    if (r?.nothing) { onSaved(tx('Nothing changed', 'لم يتغير شيء')); return }
    onSaved(adding ? tx('Purchase added', 'تمت إضافة الشراء') : tx('Purchase saved', 'تم حفظ الشراء'))
  })
  const blocked = Object.keys(errs).length > 0 || (zero && !f.confirmZero) || (negative && !clamp)
  const title = adding ? tx('Add purchase', 'إضافة شراء') : main ? tx('Edit main purchase', 'تعديل الشراء الرئيسي') : tx('Edit purchase', 'تعديل الشراء')
  return (
    <Sheet title={title} onClose={onClose} data="purchase-editor">
      <form onSubmit={(e) => s.run(e)} className="space-y-3" data-purchase-form={adding ? 'add' : main ? 'main' : 'batch'} noValidate>
        <ErrorBox text={s.error}><ConflictNote err={s.err} onReload={() => { onClose(); onReload?.() }} /></ErrorBox>
        <CountsSwitch name={`pCounts-${purchase?.id || 'new'}`} lang={lang} value={f.counts} onChange={(v) => set('counts', v)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx('Purchase date', 'تاريخ الشراء')} error={errs.purchasedOn} hint={tx('Its cost belongs to this day (Qatar time).', 'تُحسب تكلفته في هذا اليوم (توقيت قطر).')}>
            <input type="date" min="2000-01-01" max={t} className={field} value={f.purchasedOn} onChange={(e) => set('purchasedOn', e.target.value)} data-date aria-invalid={!!errs.purchasedOn} />
          </Field>
          <Field label={tx('Units', 'القطع')} error={errs.units}
            hint={main && purchase?.mainUnitsIsDefault ? tx(`Empty: stock + sold (${purchase.effectiveUnits}) is used`, `فارغ: يُستخدم المخزون + المباع (${purchase.effectiveUnits})`) : undefined}>
            <input className={field} inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={f.units} onChange={(e) => onUnits(e.target.value)} data-units aria-invalid={!!errs.units} />
          </Field>
          <Field label={tx('Unit cost (QAR)', 'تكلفة القطعة (ر.ق)')} error={errs.unitCost}
            hint={f.edited === 'total' ? tx('follows the total (÷ units, 3 decimals)', 'يتبع الإجمالي (÷ القطع، 3 منازل)') : f.edited === 'unitCost' ? tx('you edited this', 'عدّلت هذا') : tx('up to 3 decimals', 'حتى 3 منازل عشرية')}>
            <input className={`${field} ${f.edited === 'unitCost' ? 'ring-1 ring-[#2563EB]' : ''}`} inputMode="decimal" autoComplete="off" value={f.unitCost} onChange={(e) => onCost(e.target.value)} data-unit-cost aria-invalid={!!errs.unitCost} />
          </Field>
          <Field label={tx('Total (QAR)', 'الإجمالي (ر.ق)')} error={errs.total}
            hint={f.edited === 'total' ? tx('you edited this', 'عدّلت هذا') : tx('follows units × unit cost (2 decimals)', 'يتبع القطع × تكلفة القطعة (منزلتان)')}>
            <input className={`${field} ${f.edited === 'total' ? 'ring-1 ring-[#2563EB]' : ''}`} inputMode="decimal" autoComplete="off" value={f.total} onChange={(e) => onTotal(e.target.value)} data-total aria-invalid={!!errs.total} />
          </Field>
        </div>
        <p className={`rounded-xl p-3 text-sm ${f.counts ? 'bg-[#F1F4FA]' : 'bg-[#EEF1F6] text-[#5B6475]'}`} data-cost-line>
          {f.counts ? tx('Base cost', 'التكلفة الأساسية') : tx('Not counted (test)', 'غير محسوب (تجريبي)')}: <b className="tabular-nums" dir="ltr">{units > 0 ? `${units} × ${money(f.edited === 'total' ? r3(cost) : cost)} = ` : ''}{money(total)}</b>
        </p>
        {zero && (
          <label className="flex min-h-11 items-center gap-2 rounded-xl bg-[#FEF3C7] p-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[#2563EB]" checked={f.confirmZero} onChange={(e) => set('confirmZero', e.target.checked)} data-confirm-zero />
            {tx('Yes, this batch cost nothing (QAR 0)', 'نعم، هذه الدفعة لم تكلّف شيئاً (0 ر.ق)')}
          </label>
        )}
        {main ? (
          <p className="text-xs text-gray-500" data-main-stock-note>{tx('The main purchase does not change the stock (the stock is set in the product form).', 'الشراء الرئيسي لا يغيّر المخزون (يُحدَّد المخزون في نموذج المنتج).')}</p>
        ) : (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[#2563EB]" checked={f.addToStock} onChange={(e) => set('addToStock', e.target.checked)} data-add-to-stock />
            {tx('Also add these units to stock', 'أضف هذه القطع إلى المخزون أيضاً')}
          </label>
        )}
        {!main && (
          <div className={`rounded-xl p-3 text-sm ${negative ? 'bg-[#FEF2F2] text-[#B91C1C]' : delta ? 'bg-[#EFF4FF] text-[#1E3A8A]' : 'bg-[#F6F7F9] text-gray-600'}`} aria-live="polite" data-stock-preview={negative ? 'negative' : delta ? 'change' : 'none'}>
            {negative ? (
              <>
                <b>{tx(`Stock cannot go below 0: it is ${stockNow} now and this takes off ${-delta}.`, `لا يمكن أن ينزل المخزون تحت 0: هو ${stockNow} الآن وهذا ينقص ${-delta}.`)}</b>
                <span className="block text-xs">{tx('Orders already placed keep their quantities. If these units were already sold, you can still save the cost and set the stock to 0.', 'الطلبات المسجلة تحتفظ بكمياتها. إذا كانت هذه القطع قد بيعت، يمكنك حفظ التكلفة وجعل المخزون 0.')}</span>
                <label className="mt-2 flex min-h-11 items-center gap-2 text-sm font-medium">
                  <input type="checkbox" className="h-5 w-5 accent-[#DC2626]" checked={clamp} onChange={(e) => setClamp(e.target.checked)} data-clamp />
                  {tx(`Save anyway and set the stock to 0 (from ${stockNow})`, `احفظ على أي حال واجعل المخزون 0 (من ${stockNow})`)}
                </label>
              </>
            ) : delta ? tx(`Stock will change from ${stockNow} to ${stockNow + delta}`, `سيتغير المخزون من ${stockNow} إلى ${stockNow + delta}`) : tx(`Stock stays at ${stockNow}`, `يبقى المخزون ${stockNow}`)}
          </div>
        )}
        <Field label={tx('Label / note (optional)', 'الوصف / ملاحظة (اختياري)')} error={errs.note} hint={tx(`For example "2nd Batch (supplier, cargo)". ${f.note.length}/${MAX_NOTE}`, `مثلاً "الدفعة الثانية (المورّد، الشحن)". ${f.note.length}/${MAX_NOTE}`)}>
          <input className={field} maxLength={MAX_NOTE + 50} value={f.note} onChange={(e) => set('note', e.target.value)} data-note aria-invalid={!!errs.note} />
        </Field>
        {!adding && (
          <Field label={tx('Why this change (optional)', 'سبب التعديل (اختياري)')} hint={tx('Saved in the History with the old and new values.', 'يُحفظ في السجل مع القيم القديمة والجديدة.')}>
            <input className={field} maxLength={MAX_NOTE} value={f.editNote} onChange={(e) => set('editNote', e.target.value)} data-edit-note />
          </Field>
        )}
        <div className="sticky bottom-0 -mx-4 -mb-4 border-t border-[#E7EAF3] bg-white px-4 pb-4 pt-3">
          <button type="submit" disabled={s.busy || blocked} className={`${negative && clamp ? btnDanger : btnPrimary} w-full`} data-save>
            {s.busy ? tx('Saving…', 'جارٍ الحفظ…') : adding ? tx('Add purchase', 'إضافة شراء') : negative && clamp ? tx('Save and set stock to 0', 'احفظ واجعل المخزون 0') : tx('Save changes', 'حفظ التغييرات')}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
