import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { LogOut, Menu, X } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from './useAuth'
import OrderToasts from './components/OrderToasts'
import { LiveDot } from './components/LiveNow'
import AdminNav from './components/AdminNav'
import QuickSearch from './components/QuickSearch'
import { pageIn, SPRING, DUR, EASE } from './motion'
import AlertsBell from './components/AlertsBell'
import TestsPill from './components/TestsPill'
import { usePageMeta } from '../lib/seo'
import SoundBanner from './components/SoundBanner'
import { refreshPush, setIconBadge } from './lib/push'

export default function AdminLayout() {
  const { admin, logout } = useAuth()
  usePageMeta({ robots: 'noindex, nofollow' })
  const { pathname } = useLocation()
  const [counts, setCounts] = useState({})
  const [drawer, setDrawer] = useState(false)

  // the red circles; the Home Screen icon badge shows the SAME number as "Orders" (one server count)
  const loadCounts = useCallback(() => {
    api('/counts').then((c) => { setCounts(c); setIconBadge(c?.orders ?? 0) }).catch(() => {})
  }, [])

  // a push subscription the browser renewed by itself is sent to the server again (nothing is asked here)
  useEffect(() => { refreshPush() }, [])

  // refresh every 30 seconds, when you come back to the tab, and when you change page
  useEffect(() => {
    const id = setInterval(loadCounts, 30000)
    window.addEventListener('focus', loadCounts)
    return () => {
      clearInterval(id)
      window.removeEventListener('focus', loadCounts)
    }
  }, [loadCounts])

  useEffect(() => {
    loadCounts()
  }, [pathname, loadCounts])

  const total = ['orders', 'leads', 'reviews', 'waitlist'].reduce((s, k) => s + (counts[k] || 0), 0)

  // new orders not looked at yet: "(n) New order" in the tab title until you look at the admin
  const [unseen, setUnseen] = useState(0)
  const onNewOrders = useCallback((n) => {
    setUnseen((u) => u + n)
    loadCounts() // red circles update straight away
  }, [loadCounts])
  useEffect(() => {
    if (!unseen) return
    const seen = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) setUnseen(0)
    }
    const events = ['pointermove', 'pointerdown', 'keydown', 'focus']
    // give the toast a moment to be noticed before a mouse move counts as "seen"
    const start = setTimeout(() => events.forEach((e) => window.addEventListener(e, seen)), 1500)
    document.addEventListener('visibilitychange', seen)
    return () => {
      clearTimeout(start)
      events.forEach((e) => window.removeEventListener(e, seen))
      document.removeEventListener('visibilitychange', seen)
    }
  }, [unseen])

  useEffect(() => {
    document.title = unseen
      ? `(${unseen}) New order${unseen > 1 ? 's' : ''} · Nextova admin`
      : total ? `(${total}) Nextova admin` : 'Nextova admin'
    return () => { document.title = 'Nextova' }
  }, [total, unseen])

  // phone drawer: closes on a page change and with Esc; focus goes into it when it opens
  const [drawerFor, setDrawerFor] = useState(pathname)
  if (drawer && drawerFor !== pathname) { setDrawer(false); setDrawerFor(pathname) }
  const panel = useRef(null)
  const burger = useRef(null)
  useEffect(() => {
    if (!drawer) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setDrawer(false) }
    document.addEventListener('keydown', onKey)
    requestAnimationFrame(() => panel.current?.querySelector('[data-nav-item]')?.focus())
    const prev = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    const btn = burger.current
    return () => {
      document.removeEventListener('keydown', onKey)
      document.documentElement.style.overflow = prev
      btn?.focus()
    }
  }, [drawer])

  return (
    <MotionConfig reducedMotion="user">
      <div className="nx-admin min-h-screen md:flex print:bg-white">
        <OrderToasts onNew={onNewOrders} />
        <QuickSearch />
        {/* Desktop sidebar: the menu in groups */}
        <aside className="sticky top-0 z-[2] hidden h-screen w-60 shrink-0 flex-col border-e border-[#E7EAF3] bg-white p-3 shadow-[6px_0_24px_rgba(30,64,175,0.06)] md:flex print:hidden rtl:shadow-[-6px_0_24px_rgba(30,64,175,0.06)]">
          <div className="mb-4 flex items-center justify-between gap-2 ps-3 pt-1">
            <span className="text-xl font-bold tracking-tight">Nextova <span className="text-xs font-normal text-gray-400">admin</span></span>
            {/* B1: the weekly tests pill, left of the bell */}
            <span className="ms-auto flex items-center gap-1">
              <TestsPill />
              <AlertsBell />
            </span>
          </div>
          <div className="nx-noscrollbar flex-1 overflow-y-auto pe-1">
            <AdminNav counts={counts} />
          </div>
          <div className="border-t border-[#E7EAF3] pt-3 text-sm">
            <div className="truncate px-3 text-gray-500">{admin?.email}</div>
            <button onClick={logout}
              className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-gray-600 hover:bg-gray-100">
              <LogOut size={18} /> Log out
            </button>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <SoundBanner />
          {/* Phones: top bar with the menu button (the same grouped menu in a drawer) */}
          <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[#E7EAF3] bg-white px-3 py-2 shadow-[0_4px_16px_rgba(30,64,175,0.06)] md:hidden print:hidden">
            <button ref={burger} type="button" onClick={() => { setDrawerFor(pathname); setDrawer(true) }} aria-label="Open the menu" aria-expanded={drawer} aria-controls="nx-admin-drawer"
              className="relative grid h-11 w-11 place-items-center rounded-lg hover:bg-gray-100">
              <Menu size={20} />
              {total > 0 && <span className="absolute end-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white" aria-hidden="true" />}
            </button>
            <span className="flex items-center gap-2 font-bold">Nextova <LiveDot /></span>
            {/* B1: the weekly tests pill ("1/3" on the phone), left of the bell and logout */}
            <span className="ms-auto"><TestsPill compact align="end" /></span>
            <AlertsBell />
            <button onClick={logout} aria-label="Log out" className="grid h-11 w-11 place-items-center rounded-lg text-gray-600 hover:bg-gray-100">
              <LogOut size={18} />
            </button>
          </header>

          <AnimatePresence>
            {drawer && (
              <div className="fixed inset-0 z-50 md:hidden">
                <motion.div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={() => setDrawer(false)}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.enter, ease: EASE }} />
                <motion.div ref={panel} id="nx-admin-drawer" role="dialog" aria-modal="true" aria-label="Admin menu"
                  className="absolute inset-y-0 start-0 flex w-[min(19rem,85vw)] flex-col bg-white p-3 shadow-[var(--a-modal-shadow)]"
                  initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={SPRING}>
                  <div className="mb-3 flex items-center justify-between px-2">
                    <span className="text-lg font-bold">Nextova <span className="text-xs font-normal text-gray-400">admin</span></span>
                    <button type="button" onClick={() => setDrawer(false)} aria-label="Close the menu" className="grid h-11 w-11 place-items-center rounded-lg hover:bg-gray-100"><X size={20} /></button>
                  </div>
                  <div className="nx-noscrollbar flex-1 overflow-y-auto">
                    <AdminNav counts={counts} highlightId="nx-admin-active-drawer" onNavigate={() => setDrawer(false)} />
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          <main className="p-4 md:p-8 print:p-0">
            <motion.div key={pathname} {...pageIn}>
              <Suspense fallback={<div className="animate-pulse space-y-4"><div className="h-8 w-48 rounded bg-gray-200" /><div className="nx-card h-64" /></div>}>
                <Outlet />
              </Suspense>
            </motion.div>
          </main>
        </div>
      </div>
    </MotionConfig>
  )
}
