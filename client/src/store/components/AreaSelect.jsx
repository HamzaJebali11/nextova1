import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { useAreas, searchAreas, findArea } from '../../lib/areas'

// AREA FIELD: one searchable list, grouped by municipality (checkout, and the same field in Register / Edit an order).
// The list comes from the server. Keyboard: arrows, Enter, Escape (combobox + listbox roles, mirrored in Arabic).
// "My area is not listed" at the bottom: a text box (and a WhatsApp link); the order is still allowed (area "other").
// value: { areaKey, areaOther }; onChange(next value).

const TEXT = {
  en: {
    choose: 'Select your area', search: 'Search your area, for example "man"', none: 'No area found',
    notListed: 'My area is not listed', type: 'Type your area', ask: 'Not sure? Ask us on WhatsApp',
    otherNote: 'We will confirm delivery to your area before sending the order.', other: 'Other', loading: 'Loading the areas…',
    failed: 'The list of areas could not load. Choose "My area is not listed" and type it.',
  },
  ar: {
    choose: 'اختر منطقتك', search: 'ابحث عن منطقتك، مثلاً "المن"', none: 'لا توجد منطقة بهذا الاسم',
    notListed: 'منطقتي غير موجودة في القائمة', type: 'اكتب منطقتك', ask: 'لست متأكدًا؟ اسألنا على واتساب',
    otherNote: 'سنؤكد التوصيل إلى منطقتك قبل إرسال الطلب.', other: 'أخرى', loading: 'جارٍ تحميل المناطق…',
    failed: 'تعذر تحميل قائمة المناطق. اختر "منطقتي غير موجودة في القائمة" واكتبها.',
  },
}
const OTHER = 'other'

export default function AreaSelect({ value, onChange, lang = 'en', error, whatsapp = '', label, inputCls = '', id: idProp, compact = false, savedName = '' }) {
  const L = TEXT[lang === 'ar' ? 'ar' : 'en']
  const pickName = (x) => (lang === 'ar' ? x?.nameAr || x?.nameEn : x?.nameEn) || ''
  const { data, error: loadError } = useAreas()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const auto = useId().replace(/:/g, '')
  const id = idProp || `nx-area-${auto}`
  const wrap = useRef(null)
  const trigger = useRef(null)
  const input = useRef(null)
  const list = useRef(null)
  const otherInput = useRef(null)

  const groups = useMemo(() => searchAreas(data?.municipalities || [], q), [data, q])
  // the options in screen order (+ "My area is not listed" last)
  const flat = useMemo(() => [...groups.flatMap((g) => g.areas.map((a) => ({ key: a.key, area: a, muni: g }))), { key: OTHER }], [groups])
  const at = Math.min(active, flat.length - 1)
  const indexOf = useMemo(() => new Map(flat.map((o, i) => [o.key, i])), [flat])
  const chosen = value?.areaKey && value.areaKey !== OTHER ? findArea(data, value.areaKey) : null

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])
  // keep the active option in view
  useEffect(() => {
    if (!open) return
    list.current?.querySelector(`[data-index="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at, open])

  function openList() {
    setQ('')
    const i = flat.findIndex((o) => o.key === (value?.areaKey || ''))
    setActive(i >= 0 ? i : 0)
    setOpen(true)
  }
  function choose(o) {
    setOpen(false)
    if (o.key === OTHER) {
      onChange({ areaKey: OTHER, areaOther: value?.areaKey === OTHER ? value.areaOther || '' : '' })
      requestAnimationFrame(() => otherInput.current?.focus())
    } else {
      onChange({ areaKey: o.key, areaOther: '' })
      requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
    }
  }
  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(flat.length - 1, at + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(0, at - 1)) }
    else if (e.key === 'Home' && !q) { e.preventDefault(); setActive(0) }
    else if (e.key === 'End' && !q) { e.preventDefault(); setActive(flat.length - 1) }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[at]) choose(flat[at]) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus({ preventScroll: true }) }
    else if (e.key === 'Tab') setOpen(false)
  }

  // an area switched off since the order was placed is not in the list: its saved name is shown (Edit order)
  const shown = value?.areaKey === OTHER ? `${L.other}: ${value.areaOther || '…'}` : chosen ? pickName(chosen) : value?.areaKey ? savedName || value.areaKey : ''
  const wa = String(whatsapp || '').replace(/\D/g, '')
  return (
    <div ref={wrap} className="relative" data-area-select>
      {label && <span id={`${id}-label`} className="mb-1 block text-sm font-medium">{label}</span>}
      <button ref={trigger} type="button" id={id} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`}
        aria-labelledby={label ? `${id}-label ${id}` : undefined} aria-invalid={error ? 'true' : undefined}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key) && !open) { e.preventDefault(); openList() } }}
        className={`${inputCls} flex min-h-11 w-full items-center justify-between gap-2 text-start`} data-area-trigger>
        <span className={`min-w-0 truncate ${shown ? '' : 'text-gray-500'}`}>
          {shown || L.choose}
          {chosen && !compact && <span className="ms-1.5 text-xs text-gray-500">· {pickName(chosen.municipality)}</span>}
        </span>
        <ChevronDown size={16} className={`shrink-0 text-gray-500 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute inset-x-0 top-full z-[var(--z-dropdown)] mt-1 overflow-hidden rounded-xl border border-[#E7E5E4] bg-white shadow-[0_10px_28px_rgba(17,17,17,0.12)]" data-area-dropdown>
          <div className="flex items-center gap-2 border-b border-[#E7E5E4] px-3">
            <Search size={16} className="shrink-0 text-[#A8A29E]" aria-hidden="true" />
            <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }} onKeyDown={onKey}
              role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
              aria-activedescendant={flat[at] ? `${id}-opt-${flat[at].key}` : undefined} aria-label={L.search}
              placeholder={L.search} maxLength={60} autoComplete="off" spellCheck={false}
              className="h-12 w-full min-w-0 bg-transparent text-base text-[#111111] outline-none placeholder:text-[#A8A29E] sm:text-sm" data-area-search />
          </div>
          <ul ref={list} id={`${id}-list`} role="listbox" aria-label={L.choose} className="max-h-72 overflow-y-auto overscroll-contain py-1">
            {!data && !loadError && <li className="px-3 py-3 text-sm text-[#78716C]">{L.loading}</li>}
            {loadError && !data && <li className="px-3 py-3 text-sm text-[#78716C]">{L.failed}</li>}
            {data && groups.length === 0 && <li className="px-3 py-3 text-sm text-[#78716C]" data-area-none>{L.none}</li>}
            {groups.map((g) => (
              <li key={g.key} role="presentation">
                <div id={`${id}-g-${g.key}`} className="bg-[#F5F5F4] px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#78716C]" aria-hidden="true">{pickName(g)}</div>
                <ul role="group" aria-labelledby={`${id}-g-${g.key}`}>
                  {g.areas.map((a) => {
                    const i = indexOf.get(a.key)
                    const sel = value?.areaKey === a.key
                    return (
                      <li key={a.key} id={`${id}-opt-${a.key}`} role="option" aria-selected={sel} data-index={i} data-area-option={a.key}
                        onMouseEnter={() => setActive(i)} onClick={() => choose({ key: a.key })}
                        className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-sm text-[#111111] ${i === at ? 'bg-[#F5F5F4]' : ''}`}>
                        <span className="truncate">{pickName(a)}</span>
                        {sel && <Check size={16} className="shrink-0 text-[#2563EB]" aria-hidden="true" />}
                      </li>
                    )
                  })}
                </ul>
              </li>
            ))}
            <li id={`${id}-opt-${OTHER}`} role="option" aria-selected={value?.areaKey === OTHER} data-index={flat.length - 1} data-area-option={OTHER}
              onMouseEnter={() => setActive(flat.length - 1)} onClick={() => choose({ key: OTHER })}
              className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 border-t border-[#E7E5E4] px-3 text-sm font-semibold text-[#2563EB] ${at === flat.length - 1 ? 'bg-[#F5F5F4]' : ''}`}>
              {L.notListed}
              {value?.areaKey === OTHER && <Check size={16} className="shrink-0" aria-hidden="true" />}
            </li>
          </ul>
        </div>
      )}

      {value?.areaKey === OTHER && (
        <div className="mt-2 flex flex-col gap-1.5" data-area-other>
          <input ref={otherInput} value={value.areaOther || ''} maxLength={80} placeholder={L.type} aria-label={L.type} autoComplete="address-level3"
            onChange={(e) => onChange({ areaKey: OTHER, areaOther: e.target.value.replace(/[<>]/g, '') })} className={`${inputCls} min-h-11`} data-area-other-input />
          <p className="text-xs text-gray-500">
            {L.otherNote}
            {wa && <> <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#2563EB] underline" data-area-whatsapp>{L.ask}</a></>}
          </p>
        </div>
      )}
      {error && <span role="alert" className="mt-1 block text-xs text-red-600" data-area-error>{error}</span>}
    </div>
  )
}
