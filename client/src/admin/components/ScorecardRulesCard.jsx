import { useEffect, useId, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { api } from '../../lib/api'
import { toast } from '../lib/toast'
import { useAdminLang } from '../lib/adminLang'

// Settings › "Scorecard rules" (Round 18): the thresholds of the Product scorecard verdicts. Saved apart from the other
// settings (its own button, PUT /settings/scorecard-rules); the server checks every number (utils/scorecard.js) and gives
// the defaults and limits, so they are written in one place only. Advice only: nothing changes automatically.
const FIELDS = [
  ['stopSpendMultiple', { en: 'Stop if ad spend is at least this many times the price with 0 delivered orders', ar: 'أوقف إذا بلغ الإنفاق الإعلاني هذا العدد من أضعاف السعر دون أي طلب مُسلَّم' }, 'x', 0.5],
  ['returnRateStop', { en: 'Stop if the return rate is above (with enough orders)', ar: 'أوقف إذا تجاوزت نسبة الإرجاع (مع عدد كافٍ من الطلبات)' }, '%', 1],
  ['minOrders', { en: 'Minimum orders for a judgement', ar: 'الحد الأدنى من الطلبات للحكم' }, '', 1],
  ['restockDays', { en: 'Restock when days of stock left is at most', ar: 'أعد التخزين عندما تكون أيام المخزون المتبقية على الأكثر' }, { en: 'days', ar: 'أيام' }, 1],
  ['returnRateOk', { en: 'Scale needs a return rate of at most', ar: 'التوسيع يتطلب نسبة إرجاع لا تزيد عن' }, '%', 1],
  ['adCostShare', { en: 'Scale needs ad cost per order of at most this share of the price', ar: 'التوسيع يتطلب ألا تزيد تكلفة الإعلان لكل طلب عن هذه النسبة من السعر' }, '%', 1],
]
const TXT = {
  en: { title: 'Scorecard rules', hint: 'The thresholds of the Product scorecard verdicts (Stop, Restock, Scale, Keep testing).', note: 'Verdicts are advice only; nothing changes automatically.', save: 'Save rules', reset: 'Reset to defaults', saved: 'Scorecard rules saved', between: (a, b) => `${a} to ${b}`, whole: 'whole number', loadErr: 'The rules could not be loaded.', retry: 'Retry', def: 'default' },
  ar: { title: 'قواعد التقييم', hint: 'حدود أحكام تقييم المنتجات (أوقف، أعد التخزين، وسّع، تابع الاختبار).', note: 'الأحكام نصيحة فقط؛ لا يتغير شيء تلقائياً.', save: 'حفظ القواعد', reset: 'إعادة الافتراضي', saved: 'تم حفظ قواعد التقييم', between: (a, b) => `من ${a} إلى ${b}`, whole: 'عدد صحيح', loadErr: 'تعذر تحميل القواعد.', retry: 'إعادة المحاولة', def: 'الافتراضي' },
}
// the same checks as the server, so a mistake is shown at once (the server still decides)
function problemOf(v, lim, t) {
  if (v === '' || !/^\d+(\.\d+)?$/.test(String(v).trim())) return t.between(lim.min, lim.max)
  const n = Number(v)
  if (n < lim.min || n > lim.max) return t.between(lim.min, lim.max)
  if (lim.int && !Number.isInteger(n)) return t.whole
  return ''
}

export default function ScorecardRulesCard() {
  const lang = useAdminLang()
  const t = TXT[lang] || TXT.en
  const id = useId()
  const [d, setD] = useState(null) // { rules, defaults, limits }
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let off = false
    api('/settings/scorecard-rules')
      .then((x) => { if (!off) { setD(x); setF(Object.fromEntries(Object.entries(x.rules).map(([k, v]) => [k, String(v)]))); setErr('') } })
      .catch((e) => { if (!off) setErr(e.message || t.loadErr) })
    return () => { off = true }
  }, [tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const problems = d && f ? Object.fromEntries(FIELDS.map(([k]) => [k, problemOf(f[k], d.limits[k], t)])) : {}
  const pair = d && f && !problems.returnRateOk && !problems.returnRateStop && Number(f.returnRateOk) > Number(f.returnRateStop)
    ? (lang === 'ar' ? 'لا يمكن أن تكون نسبة إرجاع التوسيع أعلى من نسبة إرجاع الإيقاف' : 'The Scale return rate cannot be above the Stop return rate') : ''
  const invalid = Object.values(problems).some(Boolean) || !!pair
  const changed = d && f && FIELDS.some(([k]) => Number(f[k]) !== d.rules[k])
  async function save(next = f) {
    if (busy) return
    setBusy(true)
    try {
      const x = await api('/settings/scorecard-rules', { method: 'PUT', body: Object.fromEntries(FIELDS.map(([k]) => [k, Number(next[k])])) })
      setD(x)
      setF(Object.fromEntries(Object.entries(x.rules).map(([k, v]) => [k, String(v)])))
      setErr('')
      toast(t.saved)
    } catch (e) {
      setErr(e.message || 'Could not save')
    } finally {
      setBusy(false)
    }
  }
  const reset = () => { const next = Object.fromEntries(Object.entries(d.defaults).map(([k, v]) => [k, String(v)])); setF(next); save(next) }
  return (
    <section className="nx-card space-y-4" aria-labelledby={`${id}-t`} dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-scorecard-rules>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gray-100 text-ink" aria-hidden="true"><ClipboardCheck size={18} /></span>
        <div>
          <h2 id={`${id}-t`} className="font-semibold">{t.title}</h2>
          <p className="text-xs text-gray-500">{t.hint}</p>
        </div>
      </div>
      {!d && !err && <div className="nx-a-skel h-48 rounded-xl" aria-label="Loading" />}
      {!d && err && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-red-700" role="alert">{t.loadErr}
          <button type="button" className="min-h-11 rounded-xl border border-[#E7EAF3] px-3 font-medium text-ink" onClick={() => setTick((n) => n + 1)}>{t.retry}</button>
        </p>
      )}
      {d && f && (
        <>
          <div className="divide-y divide-[#E7EAF3]">
            {FIELDS.map(([k, label, unit, step]) => {
              const lim = d.limits[k]
              const p = problems[k]
              return (
                <div key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <label htmlFor={`${id}-${k}`} className="min-w-0 flex-1 text-sm text-[#334155]">{label[lang] || label.en}
                    <span className="block text-xs text-gray-500">{t.def} {d.defaults[k]}{typeof unit === 'string' ? unit : ` ${unit[lang] || unit.en}`}</span>
                  </label>
                  <span className="flex items-center gap-1.5 text-sm text-gray-600">
                    <input id={`${id}-${k}`} type="number" inputMode="decimal" min={lim.min} max={lim.max} step={lim.int ? 1 : step} value={f[k]}
                      onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!invalid && changed) save() } }} // never submits the Settings form
                      aria-invalid={!!p} aria-describedby={p ? `${id}-${k}-e` : undefined}
                      className={`min-h-11 w-24 rounded-xl border bg-white px-2 text-end text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${p ? 'border-[#DC2626]' : 'border-[#E7EAF3]'}`} data-rule={k} />
                    <span className="w-9">{typeof unit === 'string' ? unit : unit[lang] || unit.en}</span>
                  </span>
                  {p && <span id={`${id}-${k}-e`} className="w-full text-xs text-[#DC2626]" data-rule-error={k}>{p}</span>}
                </div>
              )
            })}
          </div>
          {pair && <p className="text-xs text-[#DC2626]" role="alert" data-rule-error="pair">{pair}</p>}
          {err && <p className="text-sm text-[#DC2626]" role="alert">{err}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => save()} disabled={busy || invalid || !changed} className="min-h-11 rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white disabled:opacity-50" data-rules-save>{t.save}</button>
            <button type="button" onClick={reset} disabled={busy} className="min-h-11 rounded-xl border border-[#E7EAF3] bg-white px-4 text-sm font-medium text-ink disabled:opacity-50" data-rules-reset>{t.reset}</button>
          </div>
          <p className="text-xs text-gray-500" data-rules-note>{t.note}</p>
        </>
      )}
    </section>
  )
}
