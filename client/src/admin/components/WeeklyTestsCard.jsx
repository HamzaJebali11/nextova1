import { useCallback, useEffect, useId, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, ChevronDown } from 'lucide-react'
import { useTestWeek, adDue, routineDone, firstOpen, saveChoice, claimRoutine, useRoutineClaim } from '../lib/testWeek'
import { useAdminLang } from '../lib/adminLang'
import RoutinePanel from './RoutinePanel'

// WEEKLY ROUTINE (option R1, shown as the closable bar C1): ONE card under the greeting. Closed: a slim 52 px bar
// ("Weekly routine", the grey "Tests 1/3" pill, the blue "Ad spend due" pill while due, a chevron). A click (or
// Enter / Space) opens the panel DOWNWARD inside the same card, in normal flow: grid rows 0fr -> 1fr (320 ms, the
// admin curve; no measuring, no fixed height, so it grows with the catalog picker). The chevron turns 180 deg.
// Closed, the panel content is not in the page at all (after the closing slide); while closing it is inert.
// Opens by itself only on Sunday while ad spend is due, and from Thursday while fewer than 3 tests run; once closed it
// stays closed for the rest of that day. The last choice is remembered on this device (lib/testWeek.js).
// Only one routine panel at a time: opening this one closes the top-bar "Tests" panel and the other way round.

const BAR = {
  en: { title: 'Weekly routine', tests: (n) => `Tests ${n}/3`, testsShort: (n) => `${n}/3`, due: 'Ad spend due', dueShort: 'Ad spend', done: 'Weekly routine: tests 3/3 - ad spend saved', loading: 'Loading the weekly routine' },
  ar: { title: 'الروتين الأسبوعي', tests: (n) => `الاختبارات ${n}/3`, testsShort: (n) => `${n}/3`, due: 'الإنفاق الإعلاني مستحق', dueShort: 'الإنفاق', done: 'الروتين الأسبوعي: الاختبارات 3/3 - تم حفظ الإنفاق الإعلاني', loading: 'جارٍ تحميل الروتين الأسبوعي' },
}

// the sliding panel: grid rows 0fr <-> 1fr (index.css .nx-collapse). The content is mounted when it opens and taken
// away when the closing slide ends; "settled" lets pop-ups inside overflow once it is fully open.
function Collapse({ open, id, labelledBy, children }) {
  const [mounted, setMounted] = useState(open)
  const [settled, setSettled] = useState(open)
  if (open && !mounted) setMounted(true)
  if (!open && settled) setSettled(false)
  const onEnd = (e) => {
    if (e.target !== e.currentTarget || e.propertyName !== 'grid-template-rows') return
    if (open) setSettled(true)
    else setMounted(false)
  }
  // no transitionend (tab in the background, reduced motion): never stuck half way
  useEffect(() => {
    if (open ? settled : !mounted) return undefined
    const id = setTimeout(() => (open ? setSettled(true) : setMounted(false)), 700)
    return () => clearTimeout(id)
  }, [open, settled, mounted])
  return (
    <div id={id} role="region" aria-labelledby={labelledBy} className="nx-collapse" data-open={open ? 'true' : 'false'} data-settled={settled ? 'true' : 'false'}
      onTransitionEnd={onEnd} inert={!open} data-routine-panel={open ? 'open' : 'closed'}>
      <div>{mounted && children}</div>
    </div>
  )
}

export default function WeeklyTestsCard({ onAddNew }) {
  const { data, error } = useTestWeek()
  const [params] = useSearchParams()
  const lang = useAdminLang()
  const b = BAR[lang]
  const ids = useId()
  // null until the week is loaded; ?tab=adspend (the "Tests" pill's ad spend link) opens it
  const [open, setOpen] = useState(null)
  if (open === null && data) setOpen(params.get('tab') === 'adspend' ? true : firstOpen(data))
  const toggle = () => {
    const next = !open
    setOpen(next)
    saveChoice(next)
    if (next) claimRoutine('card')
  }
  // the top-bar panel opened: this one closes (not saved as a choice: it was not closed by hand)
  useRoutineClaim('card', !!open, useCallback(() => setOpen(false), []))

  if (!data) {
    return error
      ? <section className="nx-card text-sm text-[#57534E]" dir={lang === 'ar' ? 'rtl' : undefined} data-weekly-card>{error}</section>
      : <section className="nx-card flex min-h-[52px] items-center p-0 px-4" aria-label={b.loading} aria-busy="true" data-weekly-card><span className="nx-a-skel h-4 w-40 rounded" /></section>
  }
  const due = adDue(data)
  const done = routineDone(data)

  return (
    <section className={`nx-card min-w-0 p-0 transition-colors duration-200 ${due ? 'border-[#2563EB]' : ''}`}
      data-weekly-card data-due={due ? '1' : '0'} data-open={open ? '1' : '0'} data-done={done ? '1' : '0'}>
      <h2 className="m-0">
        <button type="button" id={`${ids}-bar`} onClick={toggle} aria-expanded={!!open} aria-controls={`${ids}-panel`} dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-no-press
          className="flex min-h-[52px] w-full items-center gap-2.5 rounded-[inherit] px-4 text-start text-sm text-[#111111] outline-none hover:bg-[#F8FAFF] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2563EB] sm:px-5" data-routine-bar>
          {done ? (
            <>
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#10B981] text-white" aria-hidden="true" data-routine-tick><Check size={12} strokeWidth={3} /></span>
              <span className="min-w-0 flex-1 truncate font-semibold" data-routine-done>{b.done}</span>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 truncate text-base font-semibold">{b.title}</span>
              <span className="shrink-0 rounded-full bg-[#F1F4FA] px-2.5 py-1 text-xs font-semibold tabular-nums text-[#44403C]" data-routine-tests><span className="max-[419px]:hidden">{b.tests(data.running)}</span><span className="min-[420px]:hidden">{b.testsShort(data.running)}</span></span>
              {due && <span className="shrink-0 rounded-full bg-[#2563EB] px-2.5 py-1 text-xs font-semibold text-white" data-routine-due><span className="max-[419px]:hidden">{b.due}</span><span className="min-[420px]:hidden">{b.dueShort}</span></span>}
            </>
          )}
          <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-[#78716C] transition-transform duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${open ? 'rotate-180' : ''}`} />
        </button>
      </h2>
      <Collapse open={!!open} id={`${ids}-panel`} labelledBy={`${ids}-bar`}>
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          <RoutinePanel data={data} variant="card" idBase="nx-weekly" initialTab={params.get('tab') === 'adspend' ? 'adspend' : null} onAddNew={onAddNew} />
        </div>
      </Collapse>
    </section>
  )
}
