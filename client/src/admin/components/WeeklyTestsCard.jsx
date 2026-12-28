import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Check, ChevronDown } from 'lucide-react'
import { useMedia } from '../../lib/useMedia'
import { DUR, EASE, useCountUp } from '../motion'
import { useTestWeek, isEmptySlot, pickerSlot, adDue, defaultTab, routineDone, firstOpen, saveChoice } from '../lib/testWeek'
import { useAdminLang } from '../lib/adminLang'
import TestRow, { EmptyRow } from './TestRow'
import CatalogPicker from './CatalogPicker'
import RoutineTabs from './RoutineTabs'
import AdSpendTab from './AdSpendTab'

// WEEKLY ROUTINE (option R1, shown as the closable bar C1): ONE card under the greeting with two tabs, "Test products
// x/3" and "Ad spend" (a blue "Due" tag and a blue border while the weekly ad spend is due). The default tab is the one
// that needs attention. Calm: no pop-ups, no sounds, no red. No separate ad spend card and no floating button.
// C1: by default a slim 52 px bar ("Weekly routine", the "Tests 1/3" pill, the blue "Ad spend due" pill, a chevron).
// A click (or Enter / Space) opens the panel downward inside the same card; the height is MEASURED (the panel grows
// with the catalog picker or a long ad spend list), 320 ms, the admin curve; reduced motion: no animation. A closed
// panel is inert (nothing inside can be focused). It opens by itself only on Sunday while ad spend is due, and from
// Thursday while fewer than 3 tests run; once closed it stays closed for the rest of that day. The last open / closed
// choice is remembered on this device (localStorage, wrapped: it may be missing or throw).

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const resultText = (r) => (r.result === 'win' ? 'Winner' : 'Not winning')

const BAR = {
  en: { title: 'Weekly routine', tests: (n) => `Tests ${n}/3`, due: 'Ad spend due', done: 'Weekly routine: tests 3/3 - ad spend saved', loading: 'Loading the weekly routine' },
  ar: { title: 'الروتين الأسبوعي', tests: (n) => `الاختبارات ${n}/3`, due: 'الإنفاق الإعلاني مستحق', done: 'الروتين الأسبوعي: الاختبارات 3/3 - تم حفظ الإنفاق الإعلاني', loading: 'جارٍ تحميل الروتين الأسبوعي' },
}
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const SLIDE = 'height 320ms cubic-bezier(0.22, 1, 0.36, 1)'

// the sliding panel: height 0 <-> the measured content height (scrollHeight), then "auto" so it can grow
function Collapse({ open, id, labelledBy, children }) {
  const outer = useRef(null)
  const inner = useRef(null)
  const first = useRef(true)
  // the DOM is changed directly (no state): 0 -> measured px -> auto (opening), auto -> px -> 0 (closing)
  useLayoutEffect(() => {
    const el = outer.current
    const content = inner.current
    if (!el || !content) return undefined
    const settle = () => {
      el.style.height = open ? 'auto' : '0px'
      el.style.overflow = open ? 'visible' : 'hidden'
      el.style.visibility = open ? 'visible' : 'hidden'
    }
    if (first.current || reducedMotion()) {
      first.current = false
      el.style.transition = 'none'
      settle()
      return undefined
    }
    el.style.transition = SLIDE
    el.style.overflow = 'hidden'
    if (open) {
      el.style.visibility = 'visible'
      el.style.height = `${content.scrollHeight}px`
    } else {
      el.style.height = `${el.getBoundingClientRect().height}px`
      void el.offsetHeight // apply the fixed height before going to 0, so it slides
      el.style.height = '0px'
    }
    const end = (e) => { if (e.target === el && e.propertyName === 'height') settle() }
    el.addEventListener('transitionend', end)
    const safety = setTimeout(settle, 500) // no transitionend (tab in the background): never stuck half open
    return () => { el.removeEventListener('transitionend', end); clearTimeout(safety) }
  }, [open])
  return (
    <div ref={outer} id={id} role="region" aria-labelledby={labelledBy} inert={!open} data-routine-panel={open ? 'open' : 'closed'}>
      <div ref={inner}>{children}</div>
    </div>
  )
}

export default function WeeklyTestsCard({ onAddNew }) {
  const { data, error } = useTestWeek()
  const [params] = useSearchParams()
  const lang = useAdminLang()
  const b = BAR[lang]
  const ids = useId()
  const [chosenTab, setChosenTab] = useState(() => (params.get('tab') === 'adspend' ? 'adspend' : null))
  // null until the week is loaded; ?tab=adspend (the "Tests" pill's ad spend link) opens it
  const [open, setOpen] = useState(null)
  if (open === null && data) setOpen(params.get('tab') === 'adspend' ? true : firstOpen(data))
  const toggle = () => { const next = !open; setOpen(next); saveChoice(next) }
  const [picking, setPicking] = useState(-1) // the slot whose catalog panel is open
  const [notice, setNotice] = useState('') // a refused choice ("already in one of this week's slots")
  const phone = useMedia('(max-width: 767px)')
  const added = useCountUp(data?.added ?? 0)
  const running = useCountUp(data?.running ?? 0)

  if (!data) {
    return error
      ? <section className="nx-card text-sm text-[#57534E]" dir={lang === 'ar' ? 'rtl' : undefined} data-weekly-card>{error}</section>
      : <section className="nx-card flex min-h-[52px] items-center p-0 px-4" aria-label={b.loading} data-weekly-card><span className="nx-a-skel h-4 w-40 rounded" /></section>
  }
  const due = adDue(data)
  const tab = chosenTab || defaultTab(data)
  const done = routineDone(data)

  const pct = Math.round(((data.added + data.running) / 6) * 100)
  const at = pickerSlot(data.slots, picking)
  if (picking !== -1 && at === -1) setPicking(-1) // every slot is full now: the panel closes (the notice stays)
  const openPicker = (i) => { setNotice(''); setPicking(picking === i ? -1 : i) }
  const closePicker = () => { setPicking(-1); setNotice('') }

  return (
    <section className={`nx-card p-0 transition-colors duration-200 ${due ? 'border-[#2563EB]' : ''}`}
      data-weekly-card data-due={due ? '1' : '0'} data-open={open ? '1' : '0'} data-done={done ? '1' : '0'}>
      <h2 className="m-0">
        <button type="button" id={`${ids}-bar`} onClick={toggle} aria-expanded={!!open} aria-controls={`${ids}-panel`} dir={lang === 'ar' ? 'rtl' : undefined} lang={lang}
          className="flex min-h-[52px] w-full items-center gap-2.5 rounded-[inherit] px-4 text-start text-sm text-[#111111] outline-none hover:bg-[#F8FAFF] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2563EB] sm:px-5" data-routine-bar>
          {done ? (
            <>
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#10B981] text-white" aria-hidden="true" data-routine-tick><Check size={12} strokeWidth={3} /></span>
              <span className="min-w-0 flex-1 truncate font-semibold" data-routine-done>{b.done}</span>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 truncate text-base font-semibold">{b.title}</span>
              <span className="shrink-0 rounded-full bg-[#F1F4FA] px-2.5 py-1 text-xs font-semibold tabular-nums text-[#44403C]" data-routine-tests>{b.tests(data.running)}</span>
              {due && <span className="shrink-0 rounded-full bg-[#2563EB] px-2.5 py-1 text-xs font-semibold text-white" data-routine-due>{b.due}</span>}
            </>
          )}
          <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-[#78716C] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      </h2>
      <Collapse open={!!open} id={`${ids}-panel`} labelledBy={`${ids}-bar`}>
      <div className="flex flex-col gap-3.5 px-4 pb-4 sm:px-5 sm:pb-5">
      <RoutineTabs tab={tab} onTab={setChosenTab} running={data.running} due={due} idBase="nx-weekly" />

      <div id="nx-weekly-panel" role="tabpanel" aria-labelledby={`nx-weekly-tab-${tab}`} className="flex flex-col gap-3.5" data-panel={tab}>
        {tab === 'adspend' ? <AdSpendTab state={data.adSpend} /> : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="text-sm font-semibold text-[#111111]">Add and test 3 new products this week</div>
                <div className="text-[13px] text-[#78716C]" data-week-label>{data.week.label}</div>
              </div>
              <div className="flex flex-col items-end gap-0.5 text-xs text-[#57534E]" data-counters>
                <div>Added <span className="font-bold tabular-nums text-[#111111]" data-added>{Math.round(added)}/3</span></div>
                <div>Ads running <span className="font-bold tabular-nums text-[#2563EB]" data-running>{Math.round(running)}/3</span></div>
              </div>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-[#E7E5E4]" role="progressbar" aria-label="This week's progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <motion.div className="h-full origin-left rounded-full bg-[#2563EB] rtl:origin-right" initial={{ scaleX: 0 }} animate={{ scaleX: pct / 100 }}
                transition={{ duration: DUR.count, ease: EASE }} />
            </div>

            {data.allRunning && (
              <div className="flex items-center gap-3.5 nx-inset rounded-2xl p-4" data-week-done role="status">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#2563EB] text-white" aria-hidden="true"><Check size={15} strokeWidth={3} /></span>
                <div className="flex flex-col gap-0.5">
                  <div className="text-[15px] font-semibold text-[#111111]">This week is done: 3 new products with ads running.</div>
                  <div className="text-[13px] text-[#57534E]">Mark each one Winner or Not winning when the ads have run. Next 3 slots appear on {DAYS[data.settings.weekStartsOn]}.</div>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2" data-slots>
              {data.slots.map((row, i) => (!isEmptySlot(row)
                ? <TestRow key={row.id} row={row} n={i + 1} data={data} />
                : (
                  <div key={`empty-${i}`} className="flex flex-col gap-2">
                    <EmptyRow n={i + 1} removed={row?.removed ? row : null} onAdd={() => { closePicker(); onAddNew() }}
                      choosing={at === i} onChoose={() => openPicker(i)} />
                    {at === i && <CatalogPicker sheet={phone} initialError={notice} onNotice={setNotice} onClose={closePicker} />}
                  </div>
                )))}
              {at === -1 && notice && <p className="rounded-lg bg-[#F5F5F4] px-3 py-2 text-xs text-[#111111]" role="status" data-catalog-notice>{notice}</p>}
            </div>

            {data.extras.length > 0 && (
              <div className="flex flex-col gap-2" data-extras>
                <div className="text-xs font-semibold text-[#57534E]">+{data.extras.length} extra</div>
                {data.extras.map((row) => <TestRow key={row.id} row={row} n={0} data={data} />)}
              </div>
            )}

            <div className="text-xs text-[#78716C]">Missed slots do not carry over. Next week is again 3.</div>

            {data.waiting.total > 0 && (
              <div className="flex flex-col gap-2 border-t border-[#E7E5E4] pt-3" data-waiting>
                <div className="text-sm font-semibold text-[#111111]">Waiting for a result</div>
                <p className="-mt-1 text-xs text-[#78716C]">Test products of earlier weeks with ads running for more than {data.settings.reminderDays} days and no result yet.</p>
                {data.waiting.items.map((row) => <TestRow key={row.id} row={row} n={0} data={data} waiting />)}
                {data.waiting.total > data.waiting.items.length && (
                  <div className="text-xs text-[#78716C]" data-waiting-more>and {data.waiting.total - data.waiting.items.length} more</div>
                )}
              </div>
            )}

            <div className="flex min-w-0 flex-col gap-0.5 text-xs text-[#78716C]" data-history>
              <div>Weeks with 3 products running: {data.history.full} of the last {data.history.of}</div>
              {data.results?.length > 0 && (
                <div className="truncate" data-last-results>
                  Last results: {data.results.map((r) => `${r.name} (${resultText(r)})`).join(' · ')}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      </div>
      </Collapse>
    </section>
  )
}
