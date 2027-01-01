import { useEffect, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { onNewVersion } from '../../lib/appVersion'
import { useAdminLang } from '../lib/adminLang'

// Round 22 (B4): a deploy happened while the admin was open. A slim blue bar, never blocking, closable; nothing reloads
// by itself (a form may be half typed). The Refresh button loads the new version.
const T = {
  en: { text: 'A new version is available.', refresh: 'Refresh', close: 'Close' },
  ar: { text: 'يتوفر إصدار جديد.', refresh: 'تحديث', close: 'إغلاق' },
}

export default function NewVersionBar() {
  const [show, setShow] = useState(false)
  const [closed, setClosed] = useState(false)
  const t = T[useAdminLang()]
  useEffect(() => onNewVersion(() => setShow(true)), [])
  if (!show || closed) return null
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-[var(--z-toast)] flex justify-center px-2 pt-[max(0.5rem,env(safe-area-inset-top))] print:hidden" data-new-version>
      <div className="flex min-h-11 max-w-[calc(100vw-1rem)] items-center gap-2 rounded-full bg-a-action ps-4 pe-1 text-sm font-medium text-white shadow-[var(--a-pop-shadow)]">
        <span className="min-w-0 truncate">{t.text}</span>
        <button type="button" onClick={() => window.location.reload()} data-new-version-refresh
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 font-semibold underline-offset-2 hover:underline">
          <RefreshCw size={15} aria-hidden="true" /> {t.refresh}
        </button>
        <button type="button" onClick={() => setClosed(true)} aria-label={t.close} data-new-version-close
          className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/15"><X size={16} aria-hidden="true" /></button>
      </div>
    </div>
  )
}
