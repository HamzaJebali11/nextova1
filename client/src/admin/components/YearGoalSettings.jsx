import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Target } from 'lucide-react'
import { api } from '../../lib/api'
import { toast } from '../lib/toast'
import { useAdminLang } from '../lib/adminLang'
import { qar, withLang } from '../lib/yearGoalUi'

// SETTINGS > GOALS: the yearly profit goal (one per year) and the "on target" margin. Saved on its own (PUT /goal),
// not with the rest of the Settings page. The amount is a whole number of riyals (at most 10,000,000); the margin 0 to
// 1,000. Changing the amount restarts that year's goal alerts (only that year).
const MAX = 10000000
const W = {
  en: {
    title: 'Goals', hint: 'One profit goal per year, divided into 12 equal monthly targets.', year: 'Year', amount: 'Yearly profit goal (QAR)',
    margin: 'On target margin (QAR)', marginHint: 'A month within this amount of its target counts as "on target" (0 to 1,000).',
    helper: (a, m) => `${a} / 12 = ${m} per month`, save: 'Save goal', saving: 'Saving…', saved: (y) => `Yearly goal ${y} saved`,
    errAmount: 'Enter a whole number above 0.', errMax: 'At most QAR 10,000,000.', errMargin: 'A whole number from 0 to 1,000.',
    view: 'View the yearly goal', suggested: (y) => `Suggested from ${y}`, loading: 'Loading…',
  },
  ar: {
    title: 'الأهداف', hint: 'هدف ربح واحد لكل سنة، يُقسَّم إلى 12 هدفاً شهرياً متساوياً.', year: 'السنة', amount: 'هدف الربح السنوي (ر.ق)',
    margin: 'هامش «على الهدف» (ر.ق)', marginHint: 'الشهر الذي يكون ضمن هذا المبلغ من هدفه يُعدّ «على الهدف» (من 0 إلى 1,000).',
    helper: (a, m) => `${a} ÷ 12 = ${m} شهرياً`, save: 'حفظ الهدف', saving: 'جارٍ الحفظ…', saved: (y) => `تم حفظ الهدف السنوي ${y}`,
    errAmount: 'أدخل رقماً صحيحاً أكبر من 0.', errMax: 'الحد الأقصى 10,000,000 ر.ق.', errMargin: 'رقم صحيح من 0 إلى 1,000.',
    view: 'عرض الهدف السنوي', suggested: (y) => `مقترح من ${y}`, loading: 'جارٍ التحميل…',
  },
}
const digits = (s) => String(s ?? '').replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '')
const withCommas = (s) => (s ? Number(s).toLocaleString('en-US') : '')

export default function YearGoalSettings() {
  const lang = useAdminLang()
  const t = W[lang]
  const loc = useLocation()
  const box = useRef(null)
  const [now, setNow] = useState(null) // the current year (Qatar), from the server
  const [year, setYear] = useState(null)
  const [amount, setAmount] = useState('')
  const [margin, setMargin] = useState('100')
  const [from, setFrom] = useState(null) // the year a suggested amount comes from
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [tried, setTried] = useState(false)

  useEffect(() => {
    let off = false
    api(`/goal${year ? `?year=${year}` : ''}`).then((x) => {
      if (off) return
      if (!year) { setNow(x.currentYear); setYear(x.year) }
      setAmount(x.goal ? String(x.goal.amount) : x.suggestion ? String(x.suggestion.amount) : '')
      setFrom(!x.goal && x.suggestion ? x.suggestion.year : null)
      setMargin(String(x.goal ? x.goal.margin : x.margin ?? 100))
      setLoaded(true)
    }).catch((e) => { if (!off) { setLoaded(true); toast(e.message || 'Error', { tone: 'error' }) } })
    return () => { off = true }
  }, [year])
  // /admin/settings#goals: scroll here once the card is ready
  useEffect(() => {
    if (loaded && loc.hash === '#goals') box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [loaded, loc.hash])

  const a = Number(amount || 0)
  const m = margin === '' ? NaN : Number(margin)
  const amountErr = !amount || a <= 0 ? t.errAmount : a > MAX ? t.errMax : ''
  const marginErr = !Number.isInteger(m) || m < 0 || m > 1000 ? t.errMargin : ''
  const save = () => {
    setTried(true)
    if (amountErr || marginErr || busy || !year) return
    setBusy(true)
    api('/goal', { method: 'PUT', body: { year, amount: a, margin: m } })
      .then(() => { setFrom(null); toast(t.saved(year)) })
      .catch((e) => toast(e.message || 'Error', { tone: 'error' }))
      .finally(() => setBusy(false))
  }
  // inside the Settings <form>: Enter saves this card only (never the whole page)
  const onKey = (e) => { if (e.key === 'Enter') { e.preventDefault(); save() } }
  const years = now ? Array.from({ length: 7 }, (_, i) => now + 1 - i) : []
  const inputCls = 'min-h-11 w-full rounded-lg border bg-a-card px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-a-blue'

  return (
    <section ref={box} id="goals" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} className="nx-card scroll-mt-20 space-y-4" data-goal-settings>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gray-100 text-ink" aria-hidden="true"><Target size={18} /></span>
        <div><h2 className="font-semibold">{t.title}</h2><p className="text-xs text-gray-500">{t.hint}</p></div>
      </div>
      {!loaded ? <p className="text-sm text-gray-500">{t.loading}</p> : (
        <>
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr_12rem]">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">{t.year}</span>
              <select value={year ?? ''} onChange={(e) => { setTried(false); setYear(Number(e.target.value)) }} className={inputCls} data-goal-settings-year>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">{t.amount}</span>
              <input type="text" inputMode="numeric" autoComplete="off" dir="ltr" value={withCommas(amount)} onKeyDown={onKey}
                onChange={(e) => setAmount(digits(e.target.value).slice(0, 9))} className={inputCls} aria-invalid={tried && !!amountErr}
                aria-describedby="goal-amount-help" data-goal-amount />
              <span id="goal-amount-help" className="mt-1 block text-xs text-gray-600" aria-live="polite" data-goal-helper>
                {tried && amountErr ? <span className="text-a-below-text">{amountErr}</span> : a > 0 ? t.helper(qar(a, lang), qar(a / 12, lang)) : ''}
                {from && !amountErr && <span className="ms-1 text-gray-400">({t.suggested(from)})</span>}
              </span>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">{t.margin}</span>
              <input type="number" inputMode="numeric" min={0} max={1000} step={1} dir="ltr" value={margin} onKeyDown={onKey}
                onChange={(e) => setMargin(e.target.value.replace(/[^\d]/g, '').slice(0, 4))} className={inputCls} aria-invalid={tried && !!marginErr} data-goal-margin />
              <span className="mt-1 block text-xs text-gray-500">{tried && marginErr ? <span className="text-a-below-text">{marginErr}</span> : t.marginHint}</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={save} disabled={busy} className="inline-flex min-h-11 items-center rounded-xl bg-a-action px-5 text-sm font-semibold text-white hover:bg-a-action-hover disabled:opacity-60" data-goal-save>
              {busy ? t.saving : t.save}
            </button>
            <Link to={withLang(`/admin/goal${year && year !== now ? `?year=${year}` : ''}`, lang)} className="text-sm font-semibold text-a-blue hover:underline">{t.view}</Link>
          </div>
        </>
      )}
    </section>
  )
}
