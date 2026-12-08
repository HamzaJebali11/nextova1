// ADMIN MOTION TOKENS (one place). Only transform and opacity move. "Reduce motion" is respected by framer-motion
// (MotionConfig reducedMotion="user" in AdminLayout), by the CSS in index.css (.nx-admin) and by useCountUp below.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export const EASE = [0.22, 1, 0.36, 1] // cubic-bezier(0.22, 1, 0.36, 1)
export const DUR = { press: 0.15, enter: 0.3, count: 0.6, draw: 600 } // seconds (draw: ms, for recharts)
export const SPRING = { type: 'spring', stiffness: 420, damping: 36, mass: 0.9 } // modals, drawers: soft, no bounce
export const pageIn = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: DUR.enter, ease: EASE } }

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// a number that counts up ONCE (about 600 ms) when it first appears with a value; later changes (background refresh,
// polling) show the new value at once and never animate again
export function useCountUp(value) {
  const target = Number(value) || 0
  // the value while counting (null = the real value); a value known at the first paint starts at 0 (no flash)
  const [anim, setAnim] = useState(() => (Number(value) && !reduced() ? 0 : null))
  const started = useRef(false)
  useLayoutEffect(() => {
    if (started.current || !target) return undefined
    started.current = true
    if (reduced()) return undefined
    let frame = 0
    const t0 = performance.now()
    const step = (t) => {
      const k = Math.min(1, (t - t0) / (DUR.count * 1000))
      setAnim(k < 1 ? target * (1 - (1 - k) ** 3) : null)
      if (k < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => { cancelAnimationFrame(frame); setAnim(null) }
  }, [target])
  return anim === null ? target : anim
}

// recharts: draw in once (about 600 ms) the first time a chart gets data, never again on refresh
export function useFirstDraw(hasData) {
  const drawn = useRef(false)
  const [on, setOn] = useState(true)
  useEffect(() => {
    if (!hasData || drawn.current) return undefined
    drawn.current = true
    const id = setTimeout(() => setOn(false), DUR.draw + 100)
    return () => clearTimeout(id)
  }, [hasData])
  return { isAnimationActive: on && !reduced(), animationDuration: DUR.draw, animationEasing: 'ease-out' }
}
