import { Banknote, RotateCcw, Truck } from 'lucide-react'
import { useStore } from '../storeContext'

// Trust row: three small icons with text (no payment card icons)
const ITEMS = [
  ['trustRowCod', Banknote],
  ['trustEasyReturns', RotateCcw],
  ['trustDelivery2', Truck],
]

export default function TrustInfo() {
  const { t } = useStore()
  return (
    <ul className="nx-noscrollbar flex gap-2 overflow-x-auto text-center md:grid md:grid-cols-3 md:overflow-visible">
      {ITEMS.map(([key, Icon]) => (
        <li key={key} className="glass flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs leading-snug text-gray-600 md:shrink md:flex-col md:whitespace-normal md:rounded-2xl md:px-2 md:py-3">
          <span className="grid h-6 w-6 place-items-center rounded-full bg-quiet text-ink md:h-9 md:w-9" aria-hidden="true">
            <Icon size={14} className="md:hidden" /><Icon size={18} className="max-md:hidden" />
          </span>
          {t(key)}
        </li>
      ))}
    </ul>
  )
}
