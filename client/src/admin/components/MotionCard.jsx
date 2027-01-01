import { useMedia } from '../../lib/useMedia'
import { setReduceSwitch, useReduceSwitch } from '../lib/motion'

// Settings › "Reduce animations" (this device only): the same as the system "reduce motion" setting for the
// admin: nothing slides, counts, grows or loops; everything shows at once. Stored in this browser (lib/motion.js).
export default function MotionCard() {
  const on = useReduceSwitch()
  const system = useMedia('(prefers-reduced-motion: reduce)')
  return (
    <section className="nx-card" aria-labelledby="nx-motion-title" data-motion-card>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="nx-motion-title" className="text-base font-semibold">Reduce animations</h2>
          <p className="mt-1 text-sm text-gray-500">On this device only. Boxes, numbers, charts and panels show at once, with no movement.</p>
          {system && <p className="mt-1 text-xs text-gray-500" data-motion-system>This device already asks for less motion, so animations are off anyway.</p>}
        </div>
        <button type="button" role="switch" aria-checked={on} aria-labelledby="nx-motion-title" onClick={() => setReduceSwitch(!on)} data-reduce-switch data-no-press
          className="grid h-11 w-14 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-a-blue">
          <span className={`relative h-6 w-11 rounded-full transition-colors duration-200 ${on ? 'bg-a-action' : 'bg-a-line-strong'}`} aria-hidden="true">
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] start-0.5 ${on ? 'translate-x-5 rtl:-translate-x-5' : ''}`} />
          </span>
        </button>
      </div>
    </section>
  )
}
