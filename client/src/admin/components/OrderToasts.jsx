import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ShoppingBag, X } from 'lucide-react'
import { api } from '../../lib/api'
import { T } from '../lib/motion'
import { FlagChips } from './OrderFlags'
import { announceOrders } from '../lib/orderSound'
import { pushOnHere } from '../lib/push'

const POLL_MS = 15000
const SHOW_MS = 6000
const MAX = 3

function Toast({ t, onClose, onOpen }) {
  // each toast keeps its own 6 s, even when other toasts arrive and the list re-renders
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    const id = setTimeout(() => closeRef.current(), SHOW_MS)
    return () => clearTimeout(id)
  }, [])
  return (
    <motion.div layout="position" initial={{ opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0, transition: T.toastIn }} exit={{ opacity: 0, transition: T.toastOut }}
      className="pointer-events-auto flex w-[min(92vw,26rem)] items-start gap-3 rounded-[20px] bg-ink p-3 pe-2 text-white shadow-[var(--a-modal-shadow)]">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3 text-start">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10" aria-hidden="true"><ShoppingBag size={18} /></span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold">
            {t.firstName || 'Someone'} ordered {t.units} x {t.product}{t.more > 0 ? ` + ${t.more} more` : ''}
          </span>
          <span className="block text-xs text-white/70">
            {t.orderNumber}{t.zone ? ` · Zone ${t.zone}` : ''}{t.area ? ` · ${t.area}` : ''}
          </span>
          {(t.flags || t.held) && <span className="mt-1 block"><FlagChips flags={t.flags} held={t.held} /></span>}
        </span>
      </button>
      <button type="button" onClick={onClose} aria-label="Close notification" className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white">
        <X size={16} />
      </button>
    </motion.div>
  )
}

// New website orders while the admin is open: a toast at the top (up to 3), the order sound (lib/orderSound.js),
// and onNew(n) so the layout can show "(n) New order" in the tab title.
export default function OrderToasts({ onNew }) {
  const navigate = useNavigate()
  const [toasts, setToasts] = useState([])
  const cursor = useRef(null)
  const onNewRef = useRef(onNew)
  useEffect(() => { onNewRef.current = onNew })

  useEffect(() => {
    let stopped = false
    // start from the server's "now": orders that already exist never show a toast
    api('/orders/new-since').then((d) => { cursor.current = d.now }).catch(() => {})

    const poll = async () => {
      if (!cursor.current) return
      try {
        const d = await api(`/orders/new-since?after=${encodeURIComponent(cursor.current)}`)
        if (stopped) return
        cursor.current = d.now
        if (d.items.length > 0) {
          setToasts((list) => [...list, ...d.items.map((x) => ({ ...x, key: `${x.id}` }))].slice(-MAX))
          onNewRef.current?.(d.items.length)
          // the "money" sound (Settings › New order sound): once per order id, once for several orders, one tab only;
          // quiet while the page is hidden when this device gets push notifications (the push makes its own sound)
          announceOrders(d.items.map((x) => x.id), { quietWhenHidden: await pushOnHere() })
          // the bell and the Orders badge give a short pulse
          // (ids: the Orders page slides the new rows in, once per order id)
          try { window.dispatchEvent(new CustomEvent('nx:new-order', { detail: { n: d.items.length, ids: d.items.map((x) => String(x.id)) } })) } catch { /* old browser */ }
        }
      } catch {
        // try again at the next tick
      }
    }
    const id = setInterval(poll, POLL_MS)
    return () => {
      stopped = true
      clearInterval(id)
    }
  }, [])

  const close = (key) => setToasts((list) => list.filter((x) => x.key !== key))

  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[var(--z-toast)] flex flex-col items-center gap-2 print:hidden" role="status" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <Toast key={t.key} t={t} onClose={() => close(t.key)}
            onOpen={() => { close(t.key); navigate(`/admin/orders?open=${t.id}`) }} />
        ))}
      </AnimatePresence>
    </div>
  )
}
