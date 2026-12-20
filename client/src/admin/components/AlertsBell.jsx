import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Bell } from 'lucide-react'
import { api } from '../../lib/api'
import { fmtDate } from '../../lib/constants'
import { DUR, EASE } from '../motion'

// The admin alerts (Task 6c): failed-delivery rate, ads without orders, low stock / sold out.
// Each situation appears once (server side). Opening the list marks them as seen.
export default function AlertsBell({ className = '' }) {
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
    const load = () => api('/insights/alerts').then((x) => { if (!off) setD(x) }).catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { off = true; clearInterval(id) }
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
        className="relative grid h-10 w-10 place-items-center rounded-lg text-gray-600 hover:bg-gray-100">
        <span key={ring} className={ring ? 'nx-a-ring' : 'inline-flex'} aria-hidden="true"><Bell size={18} /></span>
        {d.unseen > 0 && <span key={d.unseen} className="nx-a-pulse absolute end-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">{d.unseen}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="dialog" aria-label="Alerts" data-alerts-list
            className="absolute start-0 top-full z-50 mt-1 w-80 rounded-xl border bg-white p-2 shadow-xl"
            initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: DUR.press, ease: EASE }}>
            {d.items.length === 0 && <p className="p-3 text-sm text-gray-500">No alerts.</p>}
            <ul className="max-h-80 divide-y overflow-y-auto">
              {d.items.map((a) => (
                <li key={a.id}>
                  <Link to={a.link || '/admin/insights'} onClick={() => setOpen(false)} className="block rounded-lg p-2 text-sm hover:bg-gray-50">
                    <div className={a.kind === 'failrate' || a.kind === 'stock' ? 'font-medium text-red-700' : 'font-medium'}>{a.text}</div>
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
