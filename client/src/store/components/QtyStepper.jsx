import { Minus, Plus } from 'lucide-react'
import { useStore } from '../storeContext'

// − value +. step(value, dir) (optional) gives the next allowed quantity (lib/pricing.js stepQty: the anti-spam rule);
// without it: one by one between min and max, as before. A button that cannot move is disabled, except + when
// onBlocked is given (stopped by the anti-spam rule): pressing it then calls onBlocked (the page shows the polite note).
// compact: the narrower cart dropdown version
export default function QtyStepper({ value, onChange, min = 1, max = 20, step, onBlocked, compact }) {
  const { t } = useStore()
  const down = step ? step(value, -1) : Math.max(min, value - 1)
  const up = step ? Math.min(max, step(value, 1)) : Math.min(max, value + 1)
  return (
    <div className="glass-btn gap-0">
      <button type="button" onClick={() => onChange(down)} disabled={down >= value || value <= min} aria-label={`${t('quantity')} −`}
        className="grid h-11 w-11 place-items-center rounded-full hover:bg-quiet disabled:opacity-40">
        <Minus size={compact ? 14 : 16} />
      </button>
      <span className={`${compact ? 'w-6' : 'w-8'} text-center text-sm font-semibold`} aria-live="polite">{value}</span>
      <button type="button" onClick={() => (up > value ? onChange(up) : onBlocked?.())} disabled={up <= value && !onBlocked}
        aria-label={`${t('quantity')} +`} data-qty-blocked={up <= value && onBlocked ? 'true' : undefined}
        className="grid h-11 w-11 place-items-center rounded-full hover:bg-quiet disabled:opacity-40 data-[qty-blocked=true]:opacity-40">
        <Plus size={compact ? 14 : 16} />
      </button>
    </div>
  )
}
