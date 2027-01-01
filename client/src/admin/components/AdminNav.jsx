import { useEffect, useId, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown } from 'lucide-react'
import { LiveDot } from './LiveNow'
import { DUR, EASE } from '../lib/motion'
import { GROUPS, activeItem } from '../navGroups'
import { local } from '../../lib/safeStorage.js'

const STORE_KEY = 'nx_admin_nav'
const readOpen = () => {
  try { return JSON.parse(local.get(STORE_KEY) || '{}') || {} } catch { return {} }
}

function Badge({ n, className = '', pulse = 0 }) {
  if (!n) return null
  return (
    <span key={pulse} className={`grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[11px] font-bold leading-none text-white ${pulse ? 'nx-a-pulse' : ''} ${className}`}>
      {n > 99 ? '99+' : n}
    </span>
  )
}

// one nav (sidebar or drawer); highlight: a unique layoutId per nav so both can exist at once
export default function AdminNav({ counts = {}, onNavigate, highlightId = 'nx-admin-active' }) {
  const { pathname, search } = useLocation()
  const active = activeItem(pathname, search)
  const activeGroup = GROUPS.find((g) => g.items.some((it) => it.to === active))?.key
  const [open, setOpen] = useState(() => ({ ...readOpen(), ...(activeGroup ? { [activeGroup]: true } : {}) }))
  const baseId = useId()
  // a new order: the Orders badge gives a short pulse (reduced motion: none, see index.css)
  const [pulse, setPulse] = useState(0)
  useEffect(() => {
    const on = () => setPulse((p) => p + 1)
    window.addEventListener('nx:new-order', on)
    return () => window.removeEventListener('nx:new-order', on)
  }, [])

  // the group of the page on screen opens by itself (and is remembered)
  const [lastGroup, setLastGroup] = useState(activeGroup)
  if (activeGroup && activeGroup !== lastGroup) {
    setLastGroup(activeGroup)
    if (!open[activeGroup]) setOpen((o) => ({ ...o, [activeGroup]: true }))
  }
  useEffect(() => {
    try { local.set(STORE_KEY, JSON.stringify(open)) } catch { /* works without storage */ }
  }, [open])

  // arrow keys move between the group buttons and the visible links; Home / End jump to the first / last
  function onKeyDown(e) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const list = [...e.currentTarget.querySelectorAll('[data-nav-item]')]
    const i = list.indexOf(document.activeElement)
    if (i < 0) return
    e.preventDefault()
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length
    list[next].focus()
  }

  return (
    <nav aria-label="Admin" onKeyDown={onKeyDown} className="flex flex-col gap-1" data-admin-nav>
      {GROUPS.map((g) => {
        const isOpen = !!open[g.key]
        const panelId = `${baseId}-${g.key}`
        const badgeSum = g.items.reduce((s, it) => s + (it.badge ? counts[it.badge] || 0 : 0), 0)
        const GroupIcon = g.icon
        return (
          <div key={g.key} data-nav-group={g.key}>
            <button type="button" data-nav-item aria-expanded={isOpen} aria-controls={panelId}
              onClick={() => setOpen((o) => ({ ...o, [g.key]: !isOpen }))}
              className="nx-nav-title flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 transition-colors duration-150 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
              <GroupIcon size={14} aria-hidden="true" className="shrink-0" />
              <span className="flex-1 text-start">{g.title}</span>
              {/* closed group: one small number for the badges inside (or the live dot) */}
              {!isOpen && badgeSum > 0 && <Badge n={badgeSum} pulse={g.key === 'orders' ? pulse : 0} />}
              {!isOpen && g.key === 'overview' && <LiveDot />}
              <ChevronDown size={14} aria-hidden="true" className={`transition-transform duration-200 ${isOpen ? 'rotate-0' : '-rotate-90 rtl:rotate-90'}`} />
            </button>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.ul id={panelId} key="panel" className="overflow-hidden"
                  initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: DUR.enter, ease: EASE }}>
                  {g.items.map((it) => {
                    const Icon = it.icon
                    const on = it.to === active
                    return (
                      <li key={it.to}>
                        <Link to={it.to} data-nav-item aria-current={on ? 'page' : undefined} onClick={onNavigate}
                          className={`nx-nav-link relative flex min-h-9 items-center gap-3 rounded-lg px-3 py-1.5 font-medium transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${on ? '' : 'hover:bg-gray-100'}`}>
                          {/* the sliding highlight pill */}
                          {on && <motion.span layoutId={highlightId} className="nx-nav-pill absolute inset-0 -z-0 rounded-lg" transition={{ duration: DUR.enter, ease: EASE }} />}
                          <Icon size={17} className="relative" aria-hidden="true" />
                          <span className="relative flex-1 truncate">{it.label}</span>
                          {it.badge && <Badge n={counts[it.badge]} className="relative" pulse={it.badge === 'orders' ? pulse : 0} />}
                          {it.live && <LiveDot className="relative" />}
                        </Link>
                      </li>
                    )
                  })}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
        )
      })}
    </nav>
  )
}
