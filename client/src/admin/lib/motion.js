// ADMIN MOTION: the ONE place for every admin animation (tokens, the "Reduce animations" switch, count-up, the
// entrance of cards and charts). The CSS side (keyframes in index.css, block "ADMIN MOTION") reads the same tokens
// as CSS variables, written on <html> by AdminLayout (motionVars below), so changing STRENGTH changes both.
// Rules: one curve; only transform and opacity move (plus clip-path / stroke-dashoffset for the two chart effects,
// the bar colour and the routine bar's grid rows); every entrance plays once per page open; polling never replays it;
// "reduce motion" (the system setting OR the admin switch) turns everything off.
import { startTransition, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

// ---- strength: 'calm' (default) or 'lively' ----
export const STRENGTH = 'calm'
const LEVELS = {
  calm: { dist: 10, dur: 1, stagger: 1 },
  lively: { dist: 22, dur: 1.5, stagger: 1.8 },
}
const L = LEVELS[STRENGTH] || LEVELS.calm
const d = (ms) => Math.round(ms * L.dur)
const s = (ms) => Math.round(ms * L.stagger)

export const EASE = [0.22, 1, 0.36, 1]
export const EASE_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)'
// all in milliseconds
export const M = {
  dist: L.dist,
  rise: d(500), stagger: s(45), staggerMax: 12,
  bars: d(500), barStagger: s(22),
  goalWipe: d(900), goalWipeDelay: d(300),
  lineDraw: d(1100), count: d(900),
  hover: d(200), press: d(120),
  tab: d(300), tabContent: d(350),
  routine: d(320),
  toastIn: d(350), toastStay: 3000, toastOut: d(250),
  rowIn: d(500), flash: 1600,
  bell: d(800), badge: d(500), ring: d(900),
  ping: 1800, shimmer: 1200,
  fadeIn: d(400), barColor: 400,
}
// framer-motion transitions built from the tokens (seconds)
export const T = {
  press: { duration: M.press / 1000, ease: EASE },
  panel: { duration: M.routine / 1000, ease: EASE },
  tab: { duration: M.tab / 1000, ease: EASE },
  content: { duration: M.tabContent / 1000, ease: EASE },
  toastIn: { duration: M.toastIn / 1000, ease: EASE },
  toastOut: { duration: M.toastOut / 1000, ease: EASE },
}
// older names kept for the components that used admin/motion.js
export const DUR = { press: M.press / 1000, enter: M.tabContent / 1000, count: M.count / 1000, draw: M.bars }
export const SPRING = T.panel

// the CSS variables (AdminLayout puts them on .nx-admin)
export const motionVars = {
  '--m-ease': EASE_CSS,
  '--m-dist': `${M.dist}px`,
  '--m-rise': `${M.rise}ms`,
  '--m-stagger': `${M.stagger}ms`,
  '--m-bars': `${M.bars}ms`,
  '--m-bar-stagger': `${M.barStagger}ms`,
  '--m-goal-wipe': `${M.goalWipe}ms`,
  '--m-goal-delay': `${M.goalWipeDelay}ms`,
  '--m-line': `${M.lineDraw}ms`,
  '--m-hover': `${M.hover}ms`,
  '--m-press': `${M.press}ms`,
  '--m-row-in': `${M.rowIn}ms`,
  '--m-flash': `${M.flash}ms`,
  '--m-bell': `${M.bell}ms`,
  '--m-badge': `${M.badge}ms`,
  '--m-ring': `${M.ring}ms`,
  '--m-ping': `${M.ping}ms`,
  '--m-shimmer': `${M.shimmer}ms`,
  '--m-fade': `${M.fadeIn}ms`,
  '--m-bar-color': `${M.barColor}ms`,
  '--m-routine': `${M.routine}ms`,
  '--m-tab': `${M.tab}ms`,
}

// ---- reduce motion: the system setting OR the admin "Reduce animations" switch (this device) ----
const KEY = 'nx_reduce_motion'
const listeners = new Set()
let switchOn = (() => { try { return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1' } catch { return false } })()
const mq = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null)
const notify = () => listeners.forEach((f) => f())
export const reduceSwitch = () => switchOn
export function setReduceSwitch(on) {
  switchOn = !!on
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY) } catch { /* private mode: this visit only */ }
  notify()
}
export const reduced = () => switchOn || !!mq()?.matches
function subscribe(cb) {
  listeners.add(cb)
  const m = mq()
  m?.addEventListener?.('change', cb)
  const onStorage = (e) => { if (e.key === KEY) { switchOn = e.newValue === '1'; notify() } }
  window.addEventListener('storage', onStorage)
  return () => { listeners.delete(cb); m?.removeEventListener?.('change', cb); window.removeEventListener('storage', onStorage) }
}
export const useReducedMotion = () => useSyncExternalStore(subscribe, reduced, () => false)
export const useReduceSwitch = () => useSyncExternalStore(subscribe, reduceSwitch, () => false)

// ---- numbers: from 0 the first time, then from the old value to the new one (never from 0 again) ----
const easeOut = (k) => 1 - (1 - k) ** 3
function tween(from, to, onStep) {
  let frame = 0
  let t0 = null
  // whole numbers move in whole steps (no cents flickering while it counts)
  const whole = Number.isInteger(from) && Number.isInteger(to)
  const step = (t) => {
    if (t0 === null) t0 = t // the first frame's own time (a frame time can be a little before performance.now())
    const k = Math.max(0, Math.min(1, (t - t0) / M.count))
    const v = from + (to - from) * easeOut(k)
    onStep(k < 1 ? (whole ? Math.round(v) : v) : to, k >= 1)
    if (k < 1) frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
  return () => cancelAnimationFrame(frame)
}
// a number value for small counters (re-renders while it moves; the final value is exact)
export function useCountUp(value) {
  const target = Number(value) || 0
  const [shown, setShown] = useState(() => (target && !reduced() ? 0 : target))
  const cur = useRef(shown)
  useLayoutEffect(() => {
    if (reduced() || cur.current === target) { cur.current = target; setShown(target); return undefined }
    const stop = tween(cur.current, target, (v, done) => { cur.current = v; setShown(done ? target : v) })
    return stop
  }, [target])
  return shown
}
// the same for a text node written directly (no React render per frame): used by <CountUp>
export function useCountUpText(ref, value, format) {
  const target = Number(value) || 0
  const cur = useRef(null)
  const fmt = useRef(format)
  useLayoutEffect(() => { fmt.current = format }) // the latest formatter (before the effect below runs)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const write = (v) => { el.textContent = fmt.current(v) }
    const from = cur.current ?? 0
    if (reduced() || from === target) { cur.current = target; write(target); return undefined }
    write(from)
    const stop = tween(from, target, (v, done) => { cur.current = done ? target : v; write(done ? target : v) })
    return () => { stop(); write(cur.current ?? target) }
  }, [ref, target])
}

// ---- recharts: their own animation is OFF for the first draw (the CSS entrance below draws it), then ON, so a
// later data change (refresh, date range) moves the bars / lines from the old values to the new ones ----
export function useFirstDraw(hasData) {
  const [ready, setReady] = useState(false)
  const reduce = useReducedMotion()
  useLayoutEffect(() => {
    if (!hasData || ready) return undefined
    // a transition: React may split the re-render of the charts over several frames (no long frame)
    const id = setTimeout(() => startTransition(() => setReady(true)), Math.max(M.lineDraw, M.bars + M.barStagger * M.staggerMax) + 100)
    return () => clearTimeout(id)
  }, [hasData, ready])
  return { isAnimationActive: ready && !reduce, animationDuration: M.bars, animationEasing: 'ease-out' }
}

// ---- entrances of a page (AdminLayout calls it on <main>, once per page open) ----
//  cards: the top-level cards seen in the first 150 ms rise one by one (max 12; the rest just appear); cards that
//         replace a skeleton within 1.5 s fade in; later cards (polling, refresh) do not animate
//  charts: the first time a chart has bars / lines: bars grow, lines draw, the area fades in after, the goal line
//          wipes in; once per chart element (a refresh re-uses it, so it never plays again)
const CARD = '.nx-card, .nx-card-hero'
const done = (el, cls, extra) => {
  const end = (e) => {
    if (e.target !== el) return
    el.classList.remove(cls)
    extra?.()
    el.removeEventListener('animationend', end)
  }
  el.addEventListener('animationend', end)
}
// a chart's entrance in two steps: READ everything first (one layout), then WRITE the classes (no layout thrash)
function chartPlan(w) {
  const groups = [...w.querySelectorAll('.recharts-bar-rectangles')].map((g) => {
    const bars = [...g.querySelectorAll(':scope .recharts-bar-rectangle')]
    const xs = new Set(bars.map((b) => Math.round(b.getBBox?.().x ?? 0)))
    return { bars, across: bars.length > 1 && xs.size === 1 } // a horizontal bar chart: grow from the start side
  })
  return () => {
    for (const { bars, across } of groups) {
      const cls = across ? 'nx-bar-in-x' : 'nx-bar-in'
      bars.forEach((b, i) => {
        b.style.setProperty('--m-i', String(Math.min(i, M.staggerMax)))
        b.classList.add(cls)
        done(b, cls)
      })
    }
    for (const p of w.querySelectorAll('.recharts-line-curve, .recharts-area-curve')) {
      p.setAttribute('pathLength', '1')
      p.classList.add('nx-line-in')
      done(p, 'nx-line-in', () => p.removeAttribute('pathLength'))
    }
    for (const a of w.querySelectorAll('.recharts-area-area')) { a.classList.add('nx-area-in'); done(a, 'nx-area-in') }
    for (const g of w.querySelectorAll('.nx-goal-line')) { g.classList.add('nx-wipe'); done(g, 'nx-wipe') }
  }
}
const chartIn = (w) => chartPlan(w)()
const hasMarks = (w) => !!w.querySelector('.recharts-bar-rectangle, .recharts-line-curve, .recharts-area-curve')

export function useEntrances(ref, key) {
  useLayoutEffect(() => {
    const root = ref.current
    if (!root || typeof MutationObserver === 'undefined') return undefined
    const seen = new WeakSet()
    const charts = new WeakSet()
    // a chart below the screen draws itself the first time a third of it scrolls into view (once)
    const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        io.unobserve(e.target)
        e.target.classList.remove('nx-await') // shown again whatever happens next
        if (!reduced() && e.target.isConnected) chartIn(e.target)
      }
    }, { threshold: 0.33 })
    let first = null
    let n = 0
    let pending = 0
    const scan = () => {
      pending = 0
      if (reduced()) return
      const now = performance.now()
      // 1. READ: the new top-level cards and charts and where they are (one layout for all of them)
      const cards = []
      for (const el of root.querySelectorAll(CARD)) {
        if (seen.has(el)) continue
        seen.add(el)
        if (el.parentElement?.closest(CARD)) continue // a card inside a card moves with its parent
        cards.push(el)
      }
      if (cards.length && first === null) first = now
      const age = first === null ? 0 : now - first
      const cardTops = age > 1500 ? [] : cards.map((el) => { const r = el.getBoundingClientRect(); return { el, show: r.height > 0 && r.top <= window.innerHeight + 40 } })
      const newCharts = []
      for (const w of root.querySelectorAll('.recharts-wrapper')) {
        if (charts.has(w) || !hasMarks(w)) continue
        charts.add(w)
        newCharts.push(w)
      }
      const plans = newCharts.map((w) => (w.getBoundingClientRect().top > window.innerHeight - 40 ? { later: w } : { now: chartPlan(w) }))
      // 2. WRITE: classes only
      for (const { el, show } of cardTops) {
        if (!show) continue // not seen: nothing to animate
        if (age < 150) {
          if (n >= M.staggerMax) continue // the rest appear together (at once)
          el.style.setProperty('--m-i', String(n++))
          el.classList.add('nx-rise')
          done(el, 'nx-rise')
        } else {
          el.classList.add('nx-fade-in')
          done(el, 'nx-fade-in')
        }
      }
      // below the screen: hidden marks, played when a third of it comes into view
      for (const p of plans) { if (p.later) { if (io) { p.later.classList.add('nx-await'); io.observe(p.later) } } else p.now() }
    }
    // one scan per frame at most, whatever the number of DOM changes
    const queue = () => { if (!pending) pending = requestAnimationFrame(scan) }
    const mo = new MutationObserver(queue)
    mo.observe(root, { childList: true, subtree: true })
    scan()
    return () => {
      mo.disconnect(); io?.disconnect(); if (pending) cancelAnimationFrame(pending)
      for (const w of root.querySelectorAll('.nx-await')) w.classList.remove('nx-await') // never left hidden
    }
  }, [ref, key])
}

// ---- new orders: each order id animates once in this tab, whatever page shows it ----
const animated = new Set()
export function claimNew(ids) {
  const out = []
  for (const id of ids || []) if (id && !animated.has(String(id))) { animated.add(String(id)); out.push(String(id)) }
  return out
}
