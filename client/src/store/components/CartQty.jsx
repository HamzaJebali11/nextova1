import { MAX_LINE } from '../../lib/pricing'
import { lineStep } from '../../cart/cartLines'
import { useStore } from '../storeContext'
import { useCart } from '../../cart/cartContext'
import QtyStepper from './QtyStepper'
import LimitNote from './LimitNote'

// The quantity of one cart line (cart drawer, cart dropdown, checkout): + adds one piece (or one bundle) only when the
// anti-spam rule allows it for the whole cart (cart/cartLines.js, the same rule as the server); − goes to the nearest
// allowed quantity. A + stopped by the rule calls onLimit({ key, qty, kind, n }) so the line shows the polite note.
export default function CartQty({ item, onLimit, compact }) {
  const { settings } = useStore()
  const { items, setQty } = useCart()
  const { step, why } = lineStep(items, item.key, settings)
  return (
    <QtyStepper value={item.qty} onChange={(q) => setQty(item.key, q)} max={MAX_LINE} step={step} compact={compact}
      onBlocked={why ? () => onLimit({ key: item.key, qty: item.qty, kind: why.code, n: why.code === 'bundles' ? why.cap : why.limit }) : undefined} />
  )
}

// the note under a line whose + was stopped (only while that line still has the same quantity)
export function CartLimitNote({ limitAt, item, className }) {
  const { pick } = useStore()
  if (!limitAt || limitAt.key !== item.key || limitAt.qty !== item.qty) return null
  return <LimitNote kind={limitAt.kind} n={limitAt.n} name={pick(item.name)} className={className} />
}
