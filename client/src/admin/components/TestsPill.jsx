import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import { useMedia } from '../../lib/useMedia'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { DUR, EASE, SPRING } from '../motion'
import { useTestWeek, isEmptySlot, pickerSlot, pillBlue, adDue, defaultTab } from '../lib/testWeek'
import TestRow, { EmptyRow } from './TestRow'
import CatalogPicker from './CatalogPicker'
import RoutineTabs from './RoutineTabs'
import AdSpendTab from './AdSpendTab'

// "TESTS 1/3" PILL (layout B1): in the top bar, left of the bell, on every admin page. Dot + "Tests 1/3" (the products
// of this week with ads running, out of 3); on the phone the dot and "1/3". The dot is grey, and blue from the
// "Blue dot starts on" day while fewer than 3 run and while the weekly ad spend is due. The panel has the same two
// tabs as the Dashboard "Weekly routine" card (Test products / Ad spend). No badge, no red, nothing floating. A click opens the 3 rows with
// their quick actions: a small panel under the pill (desktop) or a bottom sheet (phone). Escape, an outside click or
// the close button close it; focus stays inside and goes back to the pill. Same data as the Dashboard card.
export default function TestsPill({ compact = false, align = 'start' }) {
  const { data } = useTestWeek()
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState(-1)
  const [notice, setNotice] = useState('')
  const [chosenTab, setChosenTab] = useState(null)
  const phone = useMedia('(max-width: 767px)')
  const wrap = useRef(null)
  const panel = useRef(null)
  const btn = useRef(null)
  const [pos, setPos] = useState(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useDialogFocus(panel, open)

  // a page change closes it
  const [openFor, setOpenFor] = useState(pathname)
  if (open && openFor !== pathname) { setOpen(false); setOpenFor(pathname) }
  if (!open && (picking !== -1 || notice || chosenTab)) { setPicking(-1); setNotice(''); setChosenTab(null) }
  const at = data ? pickerSlot(data.slots, picking) : -1
  if (picking !== -1 && at === -1) setPicking(-1)
  const closePicker = () => { setPicking(-1); setNotice('') }

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    const onDown = (e) => {
      if (wrap.current?.contains(e.target) || panel.current?.contains(e.target)) return
      setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  // the desktop panel is drawn in document.body (the sticky sidebar is its own stacking layer: the page would cover it),
  // fixed just under the pill; kept in place when the window is resized
  useLayoutEffect(() => {
    if (!open || phone) return undefined
    const place = () => {
      const b = btn.current?.getBoundingClientRect()
      if (!b) return
      const w = Math.min(384, window.innerWidth - 16)
      const left = align === 'end' ? b.right - w : b.left
      setPos({ top: b.bottom + 4, left: Math.max(8, Math.min(left, window.innerWidth - w - 8)), width: w })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open, phone, align])

  const running = data?.running ?? 0
  const blue = pillBlue(data)
  const due = adDue(data)
  const tab = chosenTab || (data ? defaultTab(data) : 'tests')
  const label = data ? `${running}/3` : '–/3'
  const addNew = () => { setOpen(false); navigate('/admin?newTest=1') }
  // Escape and the close button give the focus back to the pill
  function close() { setOpen(false); requestAnimationFrame(() => btn.current?.focus({ preventScroll: true })) }

  const tests = data && (
    <>
      <div>
        <div className="text-sm font-semibold text-[#111111]">Add and test 3 new products this week</div>
        <div className="text-xs text-[#78716C]">{data.week.label} · Added {data.added}/3 · Ads running {running}/3</div>
      </div>
      {data.slots.map((row, i) => (!isEmptySlot(row)
        ? <TestRow key={row.id} row={row} n={i + 1} data={data} compact />
        : (
          <div key={`e${i}`} className="flex flex-col gap-2">
            <EmptyRow n={i + 1} removed={row?.removed ? row : null} onAdd={addNew} compact
              choosing={at === i} onChoose={() => { setNotice(''); setPicking(picking === i ? -1 : i) }} />
            {/* inside the panel / sheet itself (never a second sheet) */}
            {at === i && <CatalogPicker initialError={notice} onNotice={setNotice} onClose={closePicker} />}
          </div>
        )))}
      {at === -1 && notice && <p className="rounded-lg bg-[#F5F5F4] px-3 py-2 text-xs text-[#111111]" role="status" data-catalog-notice>{notice}</p>}
      {data.extras.length > 0 && <div className="text-xs text-[#78716C]">+{data.extras.length} extra on the Dashboard</div>}
    </>
  )
  const body = data && (
    <div className="flex flex-col gap-2">
      <RoutineTabs tab={tab} onTab={setChosenTab} running={running} due={due} idBase="nx-pill" />
      <div id="nx-pill-panel" role="tabpanel" aria-labelledby={`nx-pill-tab-${tab}`} className="flex flex-col gap-2" data-panel={tab}>
        {tab === 'adspend' ? <AdSpendTab state={data.adSpend} compact /> : tests}
      </div>
      <Link to="/admin" onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center text-sm font-semibold text-[#2563EB] hover:underline" data-open-dashboard>
        Open on Dashboard
      </Link>
    </div>
  )

  return (
    <div ref={wrap} className="relative" data-tests-pill-wrap>
      <button ref={btn} type="button" onClick={() => { setOpenFor(pathname); setOpen((o) => !o) }} aria-expanded={open} aria-haspopup="dialog"
        aria-label={`Weekly routine: ${running} of 3 tests with ads running${due ? ', ad spend due' : blue ? ', behind this week' : ''}`} data-tests-pill data-blue={blue ? '1' : '0'}
        className="flex min-h-11 items-center md:min-h-10">
        <span className="flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#E7E5E4] bg-white px-2.5 text-xs font-semibold text-[#111111] transition-colors duration-150 hover:bg-[#F5F5F4]">
          <span className={`h-1.5 w-1.5 rounded-full transition-colors duration-150 ${blue ? 'bg-[#2563EB]' : 'bg-[#A8A29E]'}`} aria-hidden="true" data-dot />
          {!compact && <span>Tests</span>}
          <span className="tabular-nums">{label}</span>
        </span>
      </button>

      {createPortal(<AnimatePresence>
        {open && !phone && pos && (
          <motion.div ref={panel} role="dialog" aria-modal="false" aria-label="Weekly routine" tabIndex={-1} data-tests-panel
            style={{ top: pos.top, left: pos.left, width: pos.width }}
            className="fixed z-[var(--z-dropdown)] max-h-[calc(100vh-5rem)] overflow-y-auto rounded-xl border border-[#E7E5E4] bg-white p-3 shadow-[0_10px_28px_rgba(17,17,17,0.12)]"
            initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: DUR.press, ease: EASE }}>
            {body || <p className="p-2 text-sm text-[#78716C]">Loading…</p>}
          </motion.div>
        )}
        {open && phone && (
          <div className="fixed inset-0 z-[var(--z-modal)]" data-tests-sheet-layer>
            <motion.div className="absolute inset-0 bg-black/30" aria-hidden="true" onClick={() => setOpen(false)}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.enter, ease: EASE }} />
            <motion.div ref={panel} role="dialog" aria-modal="true" aria-label="Weekly routine" tabIndex={-1} data-tests-panel data-sheet
              className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-white px-4 pt-2 shadow-[0_-10px_28px_rgba(17,17,17,0.12)]"
              style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={SPRING}>
              <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-[#E7E5E4]" aria-hidden="true" />
              <div className="flex justify-end">
                <button type="button" onClick={close} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-lg text-[#57534E] hover:bg-[#F5F5F4]"><X size={18} /></button>
              </div>
              {body || <p className="p-2 text-sm text-[#78716C]">Loading…</p>}
            </motion.div>
          </div>
        )}
      </AnimatePresence>, document.body)}
    </div>
  )
}
