import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Bell, CircleCheck } from 'lucide-react'
import { api } from '../../lib/api'
import { fmtDate } from '../../lib/constants'
import { DUR, EASE } from '../lib/motion'
import { announceGoal } from '../lib/orderSound'
import { useAdminLang } from '../lib/adminLang'

// a goal alert (50 / 80 / 100 %) of the last 6 hours, not looked at yet: the sound plays once (lib/orderSound.js)
const GOAL_SOUND_WINDOW = 6 * 3600 * 1000
const freshGoals = (items) => items.filter((a) => a.kind === 'goal' && !a.seen && Date.now() - new Date(a.at).getTime() < GOAL_SOUND_WINDOW).map((a) => a.id)

// The admin alerts (Task 6c): failed-delivery rate, ads without orders, low stock / sold out.
// Each situation appears once (server side). Opening the list marks them as seen.
export default function AlertsBell({ className = '' }) {
  const lang = useAdminLang() // Round 20: a goal alert with an Arabic text shows it in the Arabic view
  const [d, setD] = useState({ unseen: 0, items: [] })
  const [open, setOpen] = useState(false)
  const [ring, setRing] = useState(0) // a short ring on a new order (reduced motion: none)
  const wrap = useRef(null)
  useEffect(() => {
    const on = () => setRing((r) => r + 1)
    window.addEventListener('nx:new-order', on)
    return () => window.removeEventListener('nx:new-order', on)
  }, [])
  useEffect(() => {
    let off = false
    const load = () => api('/insights/alerts').then((x) => {
      if (off) return
      setD(x)
      const goals = freshGoals(x.items || [])
      if (goals.length) announceGoal(goals)
    }).catch(() => {})
    load()
    const id = setInterval(load, 60000)
    // the Dashboard goal card (or a delivered order) may have just raised a goal alert
    window.addEventListener('nx:alerts-refresh', load)
    return () => { off = true; clearInterval(id); window.removeEventListener('nx:alerts-refresh', load) }
  }, [])
  useEffect(() => {
    if (!open) return undefined
    const onDoc = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open])
  function toggle() {
    setOpen((o) => !o)
    if (!open && d.unseen) {
      api('/insights/alerts/seen', { method: 'PATCH', body: {} }).catch(() => {})
      setD((x) => ({ unseen: 0, items: x.items.map((a) => ({ ...a, seen: true })) }))
    }
  }
  return (
    <div ref={wrap} className={`relative ${className}`}>
      <button type="button" onClick={toggle} aria-expanded={open} aria-label={`Alerts${d.unseen ? `: ${d.unseen} new` : ''}`} data-alerts-bell
        data-bell-face
        className="relative grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full border border-[#E7EAF3] bg-white text-gray-600 shadow-[0_1px_2px_rgba(16,24,40,0.05)] outline-none before:absolute before:-inset-[4px] before:rounded-full before:content-[''] hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2">
        <span key={ring} className={ring ? 'nx-a-ring' : 'inline-flex'} aria-hidden="true"><Bell size={17} /></span>
        {/* Round 19: on the circle's edge, never cut off; more than 99: "99+" */}
        {d.unseen > 0 && <span key={d.unseen} className="nx-a-pulse pointer-events-none absolute -end-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white" dir="ltr" data-bell-badge>{d.unseen > 99 ? '99+' : d.unseen}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="dialog" aria-label="Alerts" data-alerts-list
            className="nx-pop z-[var(--z-dropdown)] p-2 max-lg:fixed max-lg:inset-x-3 max-lg:top-14 lg:absolute lg:start-0 lg:top-full lg:mt-1 lg:w-80"
            initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: DUR.press, ease: EASE }}>
            {d.items.length === 0 && <p className="p-3 text-sm text-gray-500">No alerts.</p>}
            <ul className="max-h-80 divide-y overflow-y-auto">
              {d.items.map((a) => (
                <li key={a.id}>
                  <Link to={a.link || '/admin/insights'} onClick={() => setOpen(false)} className="block rounded-lg p-2 text-sm hover:bg-gray-50">
                    <div className={a.kind === 'failrate' || a.kind === 'stock' ? 'font-medium text-red-700' : a.kind === 'goal' ? 'flex items-start gap-1.5 font-medium text-[#047857]' : 'font-medium'} data-alert-kind={a.kind}>
                      {a.kind === 'goal' && <CircleCheck size={16} className="mt-0.5 shrink-0 text-[#10B981]" aria-hidden="true" />}{lang === 'ar' && a.ar ? a.ar : a.text}
                    </div>
                    <div className="text-[11px] text-gray-500">{fmtDate(a.at)}</div>
                  </Link>
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
