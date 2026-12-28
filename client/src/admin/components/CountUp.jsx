import { useRef } from 'react'
import { useCountUpText } from '../lib/motion'

// a number that counts up from 0 the first time, then moves from the old value to the new one (lib/motion.js).
// The moving digits are written straight into the text (no React render per frame); screen readers get only the
// final value (the moving copy is hidden from them). format: how to write it (the final value is always exact).
const plain = (v) => Math.round(v).toLocaleString('en-US')
export default function CountUp({ value, format = plain, className = 'tabular-nums' }) {
  const ref = useRef(null)
  useCountUpText(ref, value, format)
  return (
    <span className={className} data-count={Number(value) || 0}>
      <span ref={ref} aria-hidden="true" />
      <span className="sr-only">{format(Number(value) || 0)}</span>
    </span>
  )
}
