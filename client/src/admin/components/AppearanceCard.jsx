import { useState } from 'react'
import { MODES, setPref, usePref, useResolved } from '../lib/theme'
import { useAdminLang } from '../lib/adminLang'

// Settings › Appearance (Round 22): Light, Dark, Auto (follows the phone or computer), Scheduled (dark between two
// Qatar times). On THIS device only (each phone or computer keeps its own). Light until you choose.
const T = {
  en: {
    title: 'Appearance', sub: 'Night mode for the admin only (the shop always stays light). On this device only.',
    light: 'Light', dark: 'Dark', auto: 'Auto', scheduled: 'Scheduled',
    autoHint: 'Follows this phone or computer.', from: 'Dark from', to: 'until', qatar: 'Qatar time',
    now: (d) => `Now: ${d ? 'dark' : 'light'}`, bad: 'Use HH:MM (00:00 to 23:59).',
  },
  ar: {
    title: 'المظهر', sub: 'الوضع الليلي للوحة الإدارة فقط (المتجر يبقى فاتحاً دائماً). على هذا الجهاز فقط.',
    light: 'فاتح', dark: 'داكن', auto: 'تلقائي', scheduled: 'مُجدول',
    autoHint: 'يتبع إعداد هذا الهاتف أو الحاسوب.', from: 'داكن من', to: 'حتى', qatar: 'بتوقيت قطر',
    now: (d) => `الآن: ${d ? 'داكن' : 'فاتح'}`, bad: 'استخدم HH:MM (من 00:00 إلى 23:59).',
  },
}
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export default function AppearanceCard() {
  const lang = useAdminLang()
  const t = T[lang]
  const pref = usePref()
  const dark = useResolved() === 'dark'
  const [from, setFrom] = useState(pref.from)
  const [to, setTo] = useState(pref.to)
  const saveTime = (k, v) => { if (TIME.test(v)) setPref({ [k]: v }) }
  return (
    <section className="nx-card" aria-labelledby="nx-appearance-title" data-appearance-card dir={lang === 'ar' ? 'rtl' : undefined}>
      <h2 id="nx-appearance-title" className="text-base font-semibold">{t.title}</h2>
      <p className="mt-1 text-sm text-gray-500">{t.sub}</p>
      <div role="radiogroup" aria-labelledby="nx-appearance-title" className="nx-inset mt-3 grid grid-cols-2 gap-1 rounded-2xl p-1 sm:grid-cols-4">
        {MODES.map((m) => {
          const on = pref.mode === m
          return (
            <button key={m} type="button" role="radio" aria-checked={on} onClick={(e) => setPref({ mode: m }, e.currentTarget)} data-theme-mode={m}
              className={`min-h-11 rounded-xl px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-a-blue ${on ? 'bg-a-action text-white' : 'text-gray-600 hover:bg-a-card'}`}>
              {t[m]}
            </button>
          )
        })}
      </div>
      {pref.mode === 'auto' && <p className="mt-2 text-xs text-gray-500">{t.autoHint}</p>}
      {pref.mode === 'scheduled' && (
        <div className="mt-3 flex flex-wrap items-end gap-3" data-theme-schedule>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-gray-500">{t.from}</span>
            <input type="time" value={from} onChange={(e) => { setFrom(e.target.value); saveTime('from', e.target.value) }} required data-theme-from
              className="min-h-11 rounded-xl border border-a-line bg-a-card px-3 text-sm tabular-nums" dir="ltr" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-gray-500">{t.to}</span>
            <input type="time" value={to} onChange={(e) => { setTo(e.target.value); saveTime('to', e.target.value) }} required data-theme-to
              className="min-h-11 rounded-xl border border-a-line bg-a-card px-3 text-sm tabular-nums" dir="ltr" />
          </label>
          <span className="pb-3 text-xs text-gray-500">{t.qatar}</span>
          {(!TIME.test(from) || !TIME.test(to)) && <p className="w-full text-xs text-red-700" role="alert">{t.bad}</p>}
        </div>
      )}
      <p className="mt-2 text-xs text-gray-500" data-theme-now>{t.now(dark)}</p>
    </section>
  )
}
