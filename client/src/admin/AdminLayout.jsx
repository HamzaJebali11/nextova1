import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { LogOut, Menu, X } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from './useAuth'
import OrderToasts from './components/OrderToasts'
import { LiveDot } from './components/LiveNow'
import AdminNav from './components/AdminNav'
import QuickSearch from './components/QuickSearch'
import { SPRING, DUR, EASE, motionVars, useEntrances, useReducedMotion } from './lib/motion'
import AlertsBell from './components/AlertsBell'
import TestsPill from './components/TestsPill'
import { usePageMeta } from '../lib/seo'
import SoundButton from './components/SoundButton'
import ThemeSwitch from './components/ThemeSwitch'
import NewVersionBar from './components/NewVersionBar'
import { startVersionWatch } from '../lib/appVersion'
import { useAdminLang } from './lib/adminLang'
import Toasts from './components/Toasts'
import { refreshPush, setIconBadge } from './lib/push'

// the page direction (the admin is English; an Arabic page sets dir on <html>)
const rtlPage = () => typeof document !== 'undefined' && document.documentElement.dir === 'rtl'

// Round 19: the top bar's three buttons, the same group on the phone bar and in the sidebar: Tests pill, speaker, bell,
// 34px high on one centre line, 8px apart, never shrinking (the brand truncates instead). Mirrored in Arabic (RTL).
// Round 22: the night mode switch (26px high) sits between the speaker and the bell.
function TopButtons() {
  return (
    <span className="flex shrink-0 items-center gap-2" data-top-buttons>
      <TestsPill compact />
      <SoundButton />
      <ThemeSwitch />
      <AlertsBell />
    </span>
  )
}

export default function AdminLayout() {
  const { admin, logout } = useAuth()
  // the bar follows the Arabic switch (?lang=ar) or a right-to-left page; otherwise it inherits the page direction
  const barDir = useAdminLang() === 'ar' ? 'rtl' : undefined
  usePageMeta({ robots: 'noindex, nofollow' })
  const { pathname } = useLocation()
  const [counts, setCounts] = useState({})
  const [drawer, setDrawer] = useState(false)
  const main = useRef(null)
  const reduce = useReducedMotion()
  // the motion tokens (lib/motion.js) as CSS variables, "reduce motion" and "tab hidden" as classes on <html>, so the
  // pop-ups drawn in document.body follow them too; all taken away when the admin closes (the store is not touched)
  useLayoutEffect(() => {
    const root = document.documentElement
    for (const [k, v] of Object.entries(motionVars)) root.style.setProperty(k, v)
    const hidden = () => root.classList.toggle('nx-hidden', document.visibilityState === 'hidden')
    hidden()
    document.addEventListener('visibilitychange', hidden)
    return () => {
      for (const k of Object.keys(motionVars)) root.style.removeProperty(k)
      root.classList.remove('nx-hidden')
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('nx-reduce', reduce)
    return () => document.documentElement.classList.remove('nx-reduce')
  }, [reduce])
  // cards rise in and charts draw once per page open (never again on a refresh)
  useEntrances(main, pathname)

  // the red circles; the Home Screen icon badge shows the SAME number as "Orders" (one server count)
  const loadCounts = useCallback(() => {
    api('/counts').then((c) => { setCounts(c); setIconBadge(c?.orders ?? 0) }).catch(() => {})
  }, [])

  // a push subscription the browser renewed by itself is sent to the server again (nothing is asked here)
  useEffect(() => { refreshPush() }, [])
  // a deploy while the admin is open: the slim "New version" bar (checked every 5 minutes and when the tab is shown)
  useEffect(() => { startVersionWatch() }, [])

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
    <MotionConfig reducedMotion={reduce ? 'always' : 'never'} transition={SPRING}>
      <div className="nx-admin min-h-screen lg:flex print:bg-white">
        <NewVersionBar />
        <OrderToasts onNew={onNewOrders} />
        <QuickSearch />
        <Toasts />
        {/* Desktop sidebar (from 1024 px): the menu in groups. Narrower: the same menu in a drawer (never beside the page) */}
        <aside className="sticky top-0 z-[2] hidden h-screen w-60 shrink-0 flex-col border-e border-a-line bg-a-card p-3 shadow-[6px_0_24px_rgba(30,64,175,0.06)] lg:flex print:hidden rtl:shadow-[-6px_0_24px_rgba(30,64,175,0.06)]">
          {/* Round 19: the sidebar is 240px: the brand on its own line (min-width 0, ellipsis if ever too long), the three
              buttons on the line under it, so neither is cut off */}
          <div className="mb-4 min-w-0 ps-3 pe-2 pt-1" dir={barDir} data-topbar>
            <div className="min-w-0 truncate text-xl font-bold tracking-tight" data-brand>Nextova <span className="text-xs font-normal text-gray-400">admin</span></div>
            {/* B1: the weekly tests pill, then the order sound speaker (Round 17), then the bell: 34px each, 8px apart */}
            <div className="mt-2 flex"><TopButtons /></div>
          </div>
          <div className="nx-noscrollbar flex-1 overflow-y-auto pe-1">
            <AdminNav counts={counts} />
          </div>
          <div className="border-t border-a-line pt-3 text-sm">
            <div className="truncate px-3 text-gray-500">{admin?.email}</div>
            <button onClick={logout}
              className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-gray-600 hover:bg-gray-100">
              <LogOut size={18} /> Log out
            </button>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {/* Under 1024 px: top bar with the menu button (the same grouped menu in a drawer) */}
          <header dir={barDir} className="sticky top-0 z-[var(--z-header)] flex min-w-0 items-center gap-1 border-b border-a-line bg-a-card py-1.5 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] shadow-[0_4px_16px_rgba(30,64,175,0.06)] sm:gap-2 lg:hidden print:hidden">
            <button ref={burger} type="button" onClick={() => { setDrawerFor(pathname); setDrawer(true) }} aria-label="Open the menu" aria-expanded={drawer} aria-controls="nx-admin-drawer"
              className="relative grid h-11 w-10 shrink-0 place-items-center rounded-lg hover:bg-gray-100">
              <Menu size={20} />
              {total > 0 && <span className="absolute end-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-a-card" aria-hidden="true" />}
            </button>
            <span className="flex min-w-0 flex-1 items-center gap-2 font-bold" data-brand><span className="min-w-0 truncate" dir="ltr">Nextova</span> <LiveDot /></span>
            {/* B1: the weekly tests pill ("1/3" on the phone), the order sound speaker, the bell (34px, 8px apart), then logout */}
            <TopButtons />
            <button onClick={logout} aria-label="Log out" className="grid h-11 w-10 shrink-0 place-items-center rounded-lg text-gray-600 hover:bg-gray-100">
              <LogOut size={18} />
            </button>
          </header>

          <AnimatePresence>
            {drawer && (
              <div className="fixed inset-0 z-[var(--z-drawer)] lg:hidden">
                <motion.div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={() => setDrawer(false)}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.enter, ease: EASE }} />
                <motion.div ref={panel} id="nx-admin-drawer" role="dialog" aria-modal="true" aria-label="Admin menu"
                  className="absolute inset-y-0 start-0 flex w-[min(19rem,85vw)] flex-col bg-a-card p-3 shadow-[var(--a-modal-shadow)]"
                  initial={{ x: rtlPage() ? '100%' : '-100%' }} animate={{ x: 0 }} exit={{ x: rtlPage() ? '100%' : '-100%' }} transition={SPRING}>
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

          {/* the page padding as a variable: the sticky date bar (DateRange) bleeds to the edges with the same value */}
          <main ref={main} className="min-w-0 p-[var(--nx-main-pad)] [--nx-main-pad:12px] sm:[--nx-main-pad:16px] md:[--nx-main-pad:24px] xl:[--nx-main-pad:32px] print:p-0">
            <div key={pathname} className="min-w-0">
              <Suspense fallback={<div className="space-y-4" aria-busy="true"><div className="nx-a-skel h-8 w-48 rounded-lg" /><div className="nx-card h-64 p-0"><div className="nx-a-skel h-full w-full rounded-[inherit]" /></div></div>}>
                <Outlet />
              </Suspense>
            </div>
          </main>
        </div>
      </div>
    </MotionConfig>
  )
}
