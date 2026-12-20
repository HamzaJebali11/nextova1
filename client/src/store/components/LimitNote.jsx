import { useStore } from '../storeContext'

// The polite note under a + button stopped by the anti-spam quantity rule (lib/pricing.js): "Maximum N pieces per order.
// For bigger orders contact us on WhatsApp" (a wa.me link when a WhatsApp number is set). kind: 'pieces' | 'bundles' | 'stock'.
export default function LimitNote({ kind, n, name, className = '' }) {
  const { t, settings } = useStore()
  if (!kind || !(n > 0)) return null
  if (kind === 'stock') return <p className={`text-xs font-medium text-gray-700 ${className}`} aria-live="polite">{t('maxStock').replace('{n}', n)}</p>
  const wa = String(settings.whatsappNumber || '').replace(/\D/g, '')
  const href = wa ? `https://wa.me/${wa}?text=${encodeURIComponent(`${t('limitWaText')} ${name || ''}`.trim())}` : null
  return (
    <p className={`text-xs font-medium text-gray-700 ${className}`} aria-live="polite" data-limit-note={kind}>
      {(kind === 'bundles' ? t('maxBundle') : t('maxOrder')).replace('{n}', n)}{' '}
      {href
        ? <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-700 underline underline-offset-2">{t('limitMore')}</a>
        : t('limitMore')}
    </p>
  )
}
