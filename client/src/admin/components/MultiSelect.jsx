import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Search, X } from 'lucide-react'
import { optimizeImg } from '../../lib/image'
import { useMedia } from '../../lib/useMedia'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { adminLangNow } from '../lib/adminLang'

// MULTI-SELECT FILTER (Round 16): ONE component for every dropdown filter of the admin.
//  - a button with the label and what is chosen ("Product: 2 selected"),
//  - a dropdown (z-dropdown 60) on a computer, a bottom sheet (z-drawer 80, backdrop) on a phone,
//  - a search box, checkboxes, "Select all (filtered)" and "Clear", a count per option when the server gives one,
//  - real checkboxes (keyboard: Tab / Space; screen readers read "checked"), Escape closes, focus returns to the button.
// options: [{ value, label, sub?, image?, count?, group? }]. value: array of option values. onChange(next array).
// Inside one filter the values are OR (the pages say so in the hint).
const T = {
  en: { search: 'Search', all: 'Select all (filtered)', clear: 'Clear', none: 'Nothing matches', loading: 'Loading…', selected: (n) => `${n} selected`, done: 'Done', close: 'Close' },
  ar: { search: 'بحث', all: 'تحديد الكل (المعروض)', clear: 'مسح', none: 'لا توجد نتائج', loading: 'جارٍ التحميل…', selected: (n) => `${n} محدد`, done: 'تم', close: 'إغلاق' },
}
const langOf = adminLangNow // the admin's Arabic switch: ?lang=ar

// what the button shows after the label
function summary(options, value, lang = langOf()) {
  if (!value?.length) return ''
  if (value.length === 1) return options.find((o) => o.value === value[0])?.label || value[0]
  return T[lang].selected(value.length)
}

export function MultiSelectList({ options, value, onChange, loading = false, autoFocus = true, searchLabel, extra, hint, lang = langOf() }) {
  const t = T[lang]
  const [term, setTerm] = useState('')
  const id = useId()
  const chosen = useMemo(() => new Set(value), [value])
  const shown = useMemo(() => {
    const q = term.trim().toLowerCase()
    return q ? options.filter((o) => `${o.label} ${o.sub || ''} ${o.search || ''}`.toLowerCase().includes(q)) : options
  }, [options, term])
  const toggle = (v) => onChange(chosen.has(v) ? value.filter((x) => x !== v) : [...value, v])
  const allShown = shown.length > 0 && shown.every((o) => chosen.has(o.value))
  const selectAll = () => onChange([...new Set([...value, ...shown.map((o) => o.value)])])
  return (
    <div className="flex min-h-0 flex-col" dir={lang === 'ar' ? 'rtl' : undefined}>
      {options.length > 7 && (
        <label className="relative block">
          <Search size={15} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input autoFocus={autoFocus} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={searchLabel || t.search} aria-label={searchLabel || t.search}
            className="h-11 w-full rounded-lg border border-[#E7EAF3] ps-8 pe-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]" data-ms-search />
          {term && (
            <button type="button" onClick={() => setTerm('')} aria-label={t.clear}
              className="absolute end-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md hover:bg-[#F1F4FA]"><X size={14} /></button>
          )}
        </label>
      )}
      <div className="mt-1 flex items-center justify-between gap-2 px-1">
        <button type="button" onClick={selectAll} disabled={allShown || !shown.length} className="min-h-11 text-sm font-semibold text-[#2563EB] disabled:text-gray-400" data-ms-all>{t.all}</button>
        <button type="button" onClick={() => onChange([])} disabled={!value.length} className="min-h-11 text-sm font-semibold text-gray-600 disabled:text-gray-300" data-ms-clear>{t.clear}</button>
      </div>
      <ul className="max-h-72 min-h-0 overflow-y-auto overscroll-contain" aria-label={searchLabel} data-ms-list>
        {shown.map((o, i) => {
          const head = o.group && o.group !== shown[i - 1]?.group ? o.group : null // a group heading before its first option
          const cid = `${id}-${o.value}`
          return (
            <li key={o.value}>
              {head && <div className="px-2 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wide text-gray-500">{head}</div>}
              <label htmlFor={cid} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-sm hover:bg-[#F1F4FA]">
                <input id={cid} type="checkbox" checked={chosen.has(o.value)} onChange={() => toggle(o.value)} className="h-4 w-4 shrink-0 accent-[#2563EB]" data-ms-option={o.value} />
                {o.image !== undefined && (o.image
                  ? <img src={optimizeImg(o.image, 80)} alt="" width={32} height={32} loading="lazy" className="h-8 w-8 shrink-0 rounded-md bg-gray-100 object-cover" />
                  : <span className="h-8 w-8 shrink-0 rounded-md bg-gray-100" aria-hidden="true" />)}
                <span className="min-w-0 flex-1">
                  <span className={`block truncate ${chosen.has(o.value) ? 'font-semibold' : ''}`}>{o.label}</span>
                  {o.sub && <span className="block truncate text-[11px] text-gray-500">{o.sub}</span>}
                </span>
                {o.count !== undefined && <span className={`shrink-0 text-xs tabular-nums ${o.count ? 'font-semibold text-ink' : 'text-gray-400'}`}>{loading ? '…' : o.count}</span>}
              </label>
            </li>
          )
        })}
        {!shown.length && <li className="px-2 py-3 text-sm text-gray-500">{loading ? t.loading : t.none}</li>}
      </ul>
      {extra && <div className="mt-2 border-t border-[#E7EAF3] pt-2">{extra}</div>}
      {hint && <p className="mt-1 px-1 text-[11px] text-gray-500">{hint}</p>}
    </div>
  )
}

export default function MultiSelect({ label, options, value, onChange, loading, onOpen, badge, width = 'w-80', align = 'start', searchLabel, extra, hint, lang = langOf() }) {
  const t = T[lang]
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const btn = useRef(null)
  const sheet = useRef(null)
  const phone = !useMedia('(min-width: 768px)')
  useDialogFocus(sheet, open && phone)
  const close = () => { setOpen(false); requestAnimationFrame(() => btn.current?.focus({ preventScroll: true })) }
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (!phone && wrap.current && !wrap.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    let before
    if (phone) { before = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden' }
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      if (phone) document.documentElement.style.overflow = before
    }
  }, [open, phone])
  const shownValue = summary(options, value, lang)
  const active = value.length > 0
  const body = <MultiSelectList options={options} value={value} onChange={onChange} loading={loading} searchLabel={searchLabel} extra={extra} hint={hint} lang={lang} autoFocus={!phone} />
  return (
    <div ref={wrap} className="relative" data-multiselect={label}>
      <button ref={btn} type="button" onClick={() => { if (!open) onOpen?.(); setOpen(!open) }} aria-haspopup="dialog" aria-expanded={open}
        className={`inline-flex min-h-11 max-w-[16rem] items-center gap-1.5 rounded-lg border px-3 text-sm transition md:min-h-10 ${active ? 'border-[#2563EB] bg-[#2563EB] text-white' : 'border-[#E7EAF3] bg-white text-ink hover:bg-[#F1F4FA]'}`}
        data-ms-button>
        <span className={active ? 'opacity-80' : 'text-gray-500'}>{label}{shownValue ? ':' : ''}</span>
        {shownValue && <span className="truncate font-semibold">{shownValue}</span>}
        {badge > 0 && <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">{badge > 99 ? '99+' : badge}</span>}
        <ChevronDown size={15} aria-hidden="true" className={`shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && !phone && (
        <div role="dialog" aria-label={label} className={`absolute top-full z-[var(--z-dropdown)] mt-2 rounded-[20px] border border-[#E7EAF3] bg-white p-3 text-ink shadow-[0_24px_50px_rgba(15,23,42,0.22)] ${width} max-w-[calc(100vw-24px)] ${align === 'end' ? 'end-0' : 'start-0'}`} data-ms-panel>
          {body}
        </div>
      )}
      {open && phone && createPortal(
        <div className="fixed inset-0 z-[var(--z-drawer)]" data-ms-sheet>
          <div className="absolute inset-0 bg-[rgba(15,23,42,0.4)]" onClick={close} aria-hidden="true" />
          <div ref={sheet} role="dialog" aria-modal="true" aria-label={label} dir={lang === 'ar' ? 'rtl' : undefined}
            className="absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-[20px] bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-12px_40px_rgba(15,23,42,0.22)]">
            <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-gray-300" aria-hidden="true" />
            <div className="mb-1 flex items-center justify-between">
              <h2 className="font-semibold">{label}</h2>
              <button type="button" onClick={close} aria-label={t.close} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-[#F1F4FA]"><X size={18} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
            <button type="button" onClick={close} className="mt-3 min-h-11 rounded-xl bg-[#2563EB] text-sm font-semibold text-white">{t.done}</button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}

