import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import { useMedia } from '../../lib/useMedia'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { T } from '../lib/motion'
import { useTestWeek, pillBlue, adDue, claimRoutine, useRoutineClaim } from '../lib/testWeek'
import RoutinePanel from './RoutinePanel'

// "TESTS 1/3" PILL (layout B1): in the top bar (the sidebar from 1024 px), left of the bell, on every admin page.
// Dot + "Tests 1/3"; "1/3" when compact. The dot is grey, blue from the "Blue dot starts on" day while fewer than 3
// run and while the weekly ad spend is due. A click opens the weekly routine panel (the SAME RoutinePanel as the
// Dashboard bar; only one of the two is open at a time):
//  - from 768 px: a pop-up drawn at the end of <body> (a portal: never under the sidebar or a card), fixed under the
//    pill, its end edge on the pill's end edge (right in English, left in Arabic), kept on screen (12 px margins),
//    opaque white, 20 px corners, dropdown level (60), its own scroll (max: the window height - 96 px)
//  - under 768 px: a bottom sheet (drawer level 80) with a dim backdrop, a handle, safe-area padding, max 85% of
//    the height; the page behind does not scroll while it is open
// Closes on an outside click, Escape, the close button and a page change; focus goes into it and back to the pill.
const W = 420
const GAP = 12

export default function TestsPill({ compact = false }) {
  const { data } = useTestWeek()
  const [open, setOpen] = useState(false)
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
  const close = useCallback(() => setOpen(false), [])
  // Escape and the close button: closed, and the focus is back on the pill (also when it was opened by a tap)
  const closeToPill = () => { setOpen(false); requestAnimationFrame(() => btn.current?.focus({ preventScroll: true })) }
  // the Dashboard bar opened: this one closes
  useRoutineClaim('pill', open, close)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeToPill() } }
    const onDown = (e) => {
      if (wrap.current?.contains(e.target) || panel.current?.contains(e.target)) return
      // a pop-up opened from inside the panel (confirm, catalog sheet) is drawn in <body> too: not "outside"
      if (e.target.closest?.('[role="dialog"], [data-keep-routine]')) return
      setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  // the phone sheet: the page behind does not scroll (put back exactly as it was when the sheet closes)
  useEffect(() => {
    if (!open || !phone) return undefined
    const root = document.documentElement
    const prev = root.style.overflow
    root.style.overflow = 'hidden'
    return () => { root.style.overflow = prev }
  }, [open, phone])

  // the pop-up: under the pill, end edges together, never off screen; follows a resize or a scroll
  useLayoutEffect(() => {
    if (!open || phone) return undefined
    const place = () => {
      const b = btn.current?.getBoundingClientRect()
      if (!b) return
      const vw = document.documentElement.clientWidth
      const vh = window.innerHeight
      const w = Math.min(W, vw - GAP * 2)
      const rtl = getComputedStyle(btn.current).direction === 'rtl'
      const want = rtl ? b.left : b.right - w
      const left = Math.max(GAP, Math.min(want, vw - w - GAP))
      const top = Math.min(b.bottom + 8, vh - 200)
      setPos({ top, left, width: w, maxHeight: Math.max(200, Math.min(vh - 96, vh - top - GAP)) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, phone])

  const running = data?.running ?? 0
  const blue = pillBlue(data)
  const due = adDue(data)
  const label = data ? `${running}/3` : '–/3'
  const addNew = () => { setOpen(false); navigate('/admin?newTest=1') }
  const toggle = () => {
    setOpenFor(pathname)
    if (!open) claimRoutine('pill')
    setOpen(!open)
  }

  const body = data
    ? <RoutinePanel data={data} variant="pill" idBase="nx-pill" onAddNew={addNew} onLeave={() => setOpen(false)} />
    : <p className="m-0 p-2 text-sm text-[#78716C]">Loading…</p>

  return (
    <div ref={wrap} className="relative" data-tests-pill-wrap>
      <button ref={btn} type="button" onClick={toggle} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? 'nx-tests-panel' : undefined}
        aria-label={`Weekly routine: ${running} of 3 tests with ads running${due ? ', ad spend due' : blue ? ', behind this week' : ''}`} data-tests-pill data-blue={blue ? '1' : '0'}
        className="flex min-h-10 items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]">
        {/* Round 19: 34px high like the speaker and the bell (the button around it keeps a 40px tap area) */}
        <span className="flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full border border-[#E7EAF3] bg-white px-3 text-xs font-semibold text-[#111111] shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-colors duration-150 hover:bg-[#F8FAFF]" data-pill-face>
          <span className={`h-1.5 w-1.5 rounded-full transition-colors duration-150 ${blue ? 'bg-[#2563EB]' : 'bg-[#A8A29E]'}`} aria-hidden="true" data-dot />
          {!compact && <span>Tests</span>}
          <span className="tabular-nums">{label}</span>
        </span>
      </button>

      {createPortal(<AnimatePresence>
        {open && !phone && pos && (
          <motion.div key="pop" ref={panel} id="nx-tests-panel" role="dialog" aria-modal="false" aria-label="Weekly routine" tabIndex={-1} data-tests-panel
            style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
            className="fixed z-[var(--z-dropdown)] overflow-y-auto overscroll-contain rounded-[20px] border border-[#E7EAF3] bg-white p-4 text-[#111111] shadow-[0_24px_50px_rgba(15,23,42,0.22)] outline-none"
            initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={T.press}>
            {body}
          </motion.div>
        )}
        {open && phone && (
          <div key="sheet" className="fixed inset-0 z-[var(--z-drawer)]" data-tests-sheet-layer>
            <motion.div className="absolute inset-0 bg-[rgba(15,23,42,0.4)]" aria-hidden="true" onClick={() => setOpen(false)}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={T.panel} />
            <motion.div ref={panel} id="nx-tests-panel" role="dialog" aria-modal="true" aria-label="Weekly routine" tabIndex={-1} data-tests-panel data-sheet
              className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto overscroll-contain rounded-t-[20px] bg-white px-4 pt-2 text-[#111111] shadow-[0_-10px_32px_rgba(15,23,42,0.22)] outline-none"
              style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={T.panel}>
              <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-[#E7EAF3]" aria-hidden="true" data-sheet-handle />
              <div className="flex items-center justify-between">
                <span className="text-base font-semibold">Weekly routine</span>
                <button type="button" onClick={closeToPill} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-lg text-[#57534E] hover:bg-[#F1F4FA]"><X size={18} /></button>
              </div>
              {body}
            </motion.div>
          </div>
        )}
      </AnimatePresence>, document.body)}
    </div>
  )
}
