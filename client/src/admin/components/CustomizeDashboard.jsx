import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Lock, Pin, PinOff, RotateCcw, X } from 'lucide-react'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { useMedia } from '../../lib/useMedia'
import { T } from '../lib/motion'
import { WIDGETS, checkGoalSet, resetWidgets, setWidget, useWidgets } from '../lib/widgets'
import { useAdminLang } from '../lib/adminLang'

// CUSTOMIZE DASHBOARD (Round 16): every widget with an on / off switch, its name and a short description. Changes
// show at once on the Dashboard (with the calm animation) and are saved for this admin on the server.
// A side drawer on a computer (end side), a bottom sheet on a phone; z-drawer (80), backdrop, Escape, focus kept inside,
// page scroll locked while open.
const TXT = {
  en: { title: 'Customize dashboard', reset: 'Reset to default', close: 'Close', locked: 'Always on the Dashboard', goalLocked: 'Shown while a goal is set. Remove the goal to hide it.', saving: 'Saving…', saved: 'Saved for your account', intro: 'Choose what the Dashboard shows. Everything stays on the Analytics page.' },
  ar: { title: 'تخصيص لوحة التحكم', reset: 'إعادة الافتراضي', close: 'إغلاق', locked: 'يظهر دائماً في لوحة التحكم', goalLocked: 'يظهر ما دام هناك هدف. احذف الهدف لإخفائه.', saving: 'جارٍ الحفظ…', saved: 'محفوظ لحسابك', intro: 'اختر ما تعرضه لوحة التحكم. كل شيء يبقى في صفحة التحليلات.' },
}

export function Switch({ on, onChange, label, disabled, id }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} id={id}
      className="grid h-11 w-14 shrink-0 place-items-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:cursor-not-allowed disabled:opacity-60" data-widget-switch>
      <span aria-hidden="true" className={`relative h-6 w-11 rounded-full transition-colors duration-200 ${on ? 'bg-[#2563EB]' : 'bg-gray-300'}`}>
        <span className={`absolute start-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${on ? 'translate-x-5 rtl:-translate-x-5' : ''}`} />
      </span>
    </button>
  )
}

export default function CustomizeDashboard({ open, onClose }) {
  const lang = useAdminLang()
  const t = TXT[lang] || TXT.en
  const w = useWidgets()
  const phone = !useMedia('(min-width: 768px)')
  const panel = useRef(null)
  useDialogFocus(panel, open)
  useEffect(() => {
    if (!open) return undefined
    if (w.goalSet === null) checkGoalSet()
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    const html = document.documentElement
    const before = html.style.overflow
    html.style.overflow = 'hidden'
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); html.style.overflow = before }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl'
  const from = phone ? { y: '100%' } : { x: rtl ? '-100%' : '100%' }
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[var(--z-drawer)]" data-customize>
          <motion.div className="absolute inset-0 bg-[rgba(15,23,42,0.4)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={T.panel} onClick={onClose} aria-hidden="true" />
          <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="nx-customize-title" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang}
            initial={from} animate={{ x: 0, y: 0 }} exit={from} transition={T.panel}
            className={phone
              ? 'absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-[20px] bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_40px_rgba(15,23,42,0.22)]'
              : 'absolute inset-y-0 end-0 flex w-[min(420px,100vw)] flex-col bg-white shadow-[0_24px_50px_rgba(15,23,42,0.22)]'}>
            {phone && <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-gray-300" aria-hidden="true" />}
            <div className="flex items-center justify-between gap-2 border-b border-[#E7EAF3] px-4 py-3">
              <h2 id="nx-customize-title" className="text-lg font-bold">{t.title}</h2>
              <button type="button" onClick={onClose} aria-label={t.close} className="grid h-11 w-11 place-items-center rounded-lg text-[#57534E] hover:bg-[#F1F4FA]"><X size={18} /></button>
            </div>
            <p className="px-4 pt-3 text-sm text-gray-500">{t.intro}</p>
            <ul className="min-h-0 flex-1 divide-y divide-[#E7EAF3] overflow-y-auto overscroll-contain px-4" data-customize-list>
              {WIDGETS.map((x) => {
                const on = w.isOn(x.id)
                const can = w.canToggle(x.id)
                const sid = `nx-cw-${x.id}`
                return (
                  <li key={x.id} className="flex items-center gap-3 py-2" data-widget-row={x.id}>
                    <label htmlFor={sid} className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                        {x[lang] || x.en}
                        {!can && (
                          <span title={x.locked === 'goal' ? t.goalLocked : t.locked} className="inline-flex text-gray-400" data-widget-lock>
                            <Lock size={13} aria-hidden="true" /><span className="sr-only">{x.locked === 'goal' ? t.goalLocked : t.locked}</span>
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-gray-500">{x.desc[lang] || x.desc.en}</span>
                    </label>
                    <Switch id={sid} on={on} disabled={!can} onChange={(v) => setWidget(x.id, v)} label={x[lang] || x.en} />
                  </li>
                )
              })}
            </ul>
            <div className="flex items-center justify-between gap-2 border-t border-[#E7EAF3] px-4 py-3">
              <span className="text-xs text-gray-500" role="status" data-prefs-state>{w.error ? <span className="text-red-700">{w.error}</span> : w.saving ? t.saving : t.saved}</span>
              <button type="button" onClick={resetWidgets} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#E7EAF3] px-3 text-sm font-semibold hover:bg-[#F1F4FA]" data-widgets-reset>
                <RotateCcw size={15} aria-hidden="true" /> {t.reset}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

// ANALYTICS › "Show on Dashboard" pin of one widget (the same choice as the switch above)
export function WidgetPin({ id }) {
  const lang = useAdminLang()
  const w = useWidgets()
  const on = w.isOn(id)
  const can = w.canToggle(id)
  const label = lang === 'ar' ? 'إظهار في لوحة التحكم' : 'Show on Dashboard'
  if (!can) {
    return (
      <span className="inline-flex min-h-11 items-center gap-1 text-xs text-gray-400" title={TXT[lang]?.locked || TXT.en.locked} data-widget-pin-locked>
        <Lock size={13} aria-hidden="true" /> {lang === 'ar' ? 'دائماً في لوحة التحكم' : 'Always on Dashboard'}
      </span>
    )
  }
  return (
    <button type="button" aria-pressed={on} onClick={() => setWidget(id, !on)} data-widget-pin={id}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${on ? 'bg-[#DBEAFE] text-[#2563EB]' : 'text-gray-500 hover:bg-[#F1F4FA]'}`}>
      {on ? <Pin size={14} aria-hidden="true" /> : <PinOff size={14} aria-hidden="true" />}
      {label}
    </button>
  )
}
