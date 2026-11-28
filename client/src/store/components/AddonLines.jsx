import { X } from 'lucide-react'
import { useStore } from '../storeContext'
import { optimizeImg } from '../../lib/image'

// the add-on choice of one cart / order line, each on its own sub-line: "With Electric pump  + QAR 30" or
// "Without Electric pump"; a remove button on "With" when onRemove is given (cart; a must-choose add-on then
// becomes "Without"). Lines without add-ons render nothing.
export default function AddonLines({ line, onRemove, className = '' }) {
  const { t, pick, money } = useStore()
  const list = line?.addons || []
  const declined = line?.declined || []
  if (!list.length && !declined.length) return null
  return (
    <ul className={`space-y-1 text-xs ${className}`} data-addon-lines>
      {list.map((a) => {
        const name = pick(a.name)
        return (
          <li key={a.id} className="flex items-center gap-2">
            {a.image && <img src={optimizeImg(a.image, 80)} alt="" width={28} height={28} loading="lazy" className="h-7 w-7 shrink-0 rounded-md bg-quiet object-cover" data-addon-thumb />}
            <span className="min-w-0 flex-1 truncate">
              {t('addonWith').replace('{name}', `${a.qty > 1 ? `${a.qty} × ` : ''}${name}`)} <span className="text-gray-500">· {t('addonTag')}</span>
            </span>
            <span className="shrink-0 font-semibold" dir="ltr">+ {money(Math.round(a.price * a.qty * 100) / 100)}</span>
            {onRemove && (
              <button type="button" onClick={() => onRemove(a.id)} aria-label={t('removeAddon').replace('{name}', name)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-red-600 hover:bg-red-50">
                <X size={14} />
              </button>
            )}
          </li>
        )
      })}
      {declined.map((d) => (
        <li key={`no-${d.id}`} className="flex min-h-6 items-center gap-2" data-addon-declined>
          <span className="min-w-0 flex-1 truncate">{t('addonWithout').replace('{name}', pick(d.name))}</span>
        </li>
      ))}
    </ul>
  )
}
