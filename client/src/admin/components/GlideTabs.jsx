import { useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { EASE_CSS, M, T, reduced } from '../lib/motion'

// TABS with a blue pill that glides to the active tab (ONE pill element moved with transform: translate, plus a
// scaleX from the old width while it moves; 300 ms, the admin curve; no layout measuring on every render) and a panel that crossfades / rises when the tab changes (not on the first show). ARIA tabs: Left / Right
// (mirrored in Arabic), Home, End. Used by the Weekly routine (card and "Tests" panel), the Goal card and Best periods.
// items: [{ key, label: node | (active) => node, attrs }]; ids: `${idBase}-tab-${key}`, panel `${idBase}-panel`.
export default function GlideTabs({ items, value, onChange, idBase, label, className = '', wrap = true }) {
  const refs = useRef({})
  const pill = useRef(null)
  const last = useRef(null)
  // place the pill on the active tab; when the tab changes it starts where it was (FLIP) and glides
  useLayoutEffect(() => {
    const el = pill.current
    const list = el?.parentElement
    if (!el || !list) return undefined
    const place = (animate) => {
      const b = refs.current[value]
      if (!b) { el.style.opacity = '0'; return }
      const now = { x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight }
      const p = last.current
      el.style.opacity = '1'
      el.style.width = `${now.w}px`
      el.style.height = `${now.h}px`
      if (animate && p && !reduced() && (p.x !== now.x || p.y !== now.y || p.w !== now.w)) {
        el.style.transition = 'none'
        el.style.transform = `translate(${p.x}px, ${p.y}px) scaleX(${p.w / now.w})`
        void el.offsetWidth // start from the old place
        el.style.transition = `transform ${M.tab}ms ${EASE_CSS}`
      } else el.style.transition = 'none'
      el.style.transform = `translate(${now.x}px, ${now.y}px)`
      last.current = now
    }
    // the first time and after a resize (or the web font arriving): placed by the ResizeObserver, which runs after
    // the layout (no forced layout); a tab change: placed now and glides
    // (a ResizeObserver always reports once when it starts: that first report is skipped after a tab change, or it
    // would cut the glide short)
    let skipFirst = !!last.current // one report covers every observed box
    if (last.current) place(true)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (skipFirst) { skipFirst = false; return } place(false) })
    ro?.observe(list)
    if (refs.current[value]) ro?.observe(refs.current[value]) // its label can change width (a count)
    return () => ro?.disconnect()
  }, [value, items.length])
  const keys = items.map((i) => i.key)
  const onKey = (e) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl'
    const i = keys.indexOf(value)
    let n = -1
    if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) n = (i + 1) % keys.length
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) n = (i - 1 + keys.length) % keys.length
    else if (e.key === 'Home') n = 0
    else if (e.key === 'End') n = keys.length - 1
    if (n < 0) return
    e.preventDefault()
    onChange(keys[n])
    refs.current[keys[n]]?.focus()
  }
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} data-glide-tabs
      className={`nx-inset relative isolate inline-flex max-w-full gap-1 rounded-xl p-1 ${wrap ? 'flex-wrap' : ''} ${className}`}>
      <span ref={pill} aria-hidden="true" data-glide-pill className="pointer-events-none absolute left-0 top-0 -z-10 origin-top-left rounded-lg bg-[#2563EB] opacity-0 shadow-[0_2px_8px_rgba(37,99,235,0.28)]" />
      {items.map((it) => {
        const on = it.key === value
        return (
          <button key={it.key} ref={(el) => { refs.current[it.key] = el }} type="button" role="tab" id={`${idBase}-tab-${it.key}`}
            aria-selected={on} aria-controls={`${idBase}-panel`} tabIndex={on ? 0 : -1} onClick={() => onChange(it.key)} data-no-press
            className={`relative inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-1 sm:min-h-10 ${on ? 'text-white' : 'text-[#44403C] hover:text-[#111111]'}`}
            {...it.attrs}>
            {typeof it.label === 'function' ? it.label(on) : it.label}
          </button>
        )
      })}
    </div>
  )
}

// the panel under the tabs: the new content fades in and rises (350 ms) when the tab changes, never on first show
export function TabFade({ k, children, className, ...rest }) {
  const [s, setS] = useState({ k, n: 0 })
  if (s.k !== k) setS({ k, n: s.n + 1 })
  return (
    <motion.div key={k} className={className} initial={s.n === 0 && s.k === k ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={T.content} {...rest}>
      {children}
    </motion.div>
  )
}
