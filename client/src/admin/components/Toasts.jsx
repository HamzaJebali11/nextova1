import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, PartyPopper } from 'lucide-react'
import { onToast } from '../lib/toast'
import { M, T } from '../lib/motion'

const MAX = 3
const rtlPage = () => typeof document !== 'undefined' && document.documentElement.dir === 'rtl'

// the confirmation toasts (lib/toast.js): bottom corner on the END side (right in English, left in Arabic), sliding
// in from that side; each stays 3 s then fades out. Above everything (toast level 110), never blocks a click
// around it, read out politely by screen readers.
function Toast({ t, onDone }) {
  // each toast keeps its own 3 s, even when others arrive and the list re-renders
  const doneRef = useRef(onDone)
  useEffect(() => { doneRef.current = onDone })
  useEffect(() => {
    const id = setTimeout(() => doneRef.current(), M.toastStay)
    return () => clearTimeout(id)
  }, [])
  const good = t.tone === 'good'
  const from = rtlPage() ? -40 : 40
  return (
    <motion.div initial={{ opacity: 0, x: from }} animate={{ opacity: 1, x: 0, transition: T.toastIn }}
      exit={{ opacity: 0, transition: T.toastOut }} data-toast={t.tone}
      className="pointer-events-auto flex max-w-[min(92vw,22rem)] items-center gap-2.5 rounded-[20px] border border-[#E7EAF3] bg-white px-4 py-3 text-sm font-semibold text-[#111111] shadow-[0_24px_50px_rgba(15,23,42,0.22)]">
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-white ${good ? 'bg-[#10B981]' : 'bg-[#2563EB]'}`} aria-hidden="true">
        {good ? <PartyPopper size={13} /> : <Check size={13} strokeWidth={3} />}
      </span>
      <span className="min-w-0">{t.text}</span>
    </motion.div>
  )
}

export default function Toasts() {
  const [list, setList] = useState([])
  useEffect(() => onToast((t) => setList((l) => [...l, t].slice(-MAX))), [])
  return (
    <div className="pointer-events-none fixed bottom-4 end-4 z-[var(--z-toast)] flex flex-col items-end gap-2 print:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      role="status" aria-live="polite" data-toasts>
      <AnimatePresence initial={false}>
        {list.map((t) => <Toast key={t.id} t={t} onDone={() => setList((l) => l.filter((x) => x.id !== t.id))} />)}
      </AnimatePresence>
    </div>
  )
}
