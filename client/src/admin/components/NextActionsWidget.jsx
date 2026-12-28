import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { api } from '../../lib/api'
import { useAdminLang } from '../lib/adminLang'
import CountUp from './CountUp'
import { VERDICT_DOT } from '../lib/verdicts'

// NEXT ACTIONS (Round 18, Dashboard widget, off by default; always on the Analytics page): how many products the
// Product scorecard says to stop, restock, scale or keep testing (last 30 days). Each line opens the scorecard filtered
// by that verdict. The counts come from the server (GET /scorecard/summary, the same verdicts as the page).
const TXT = {
  en: { title: 'Next actions', hint: 'Product scorecard, last 30 days. Advice only.', err: 'Could not load the scorecard.', retry: 'Retry',
    lines: { stop: 'to stop', restock: 'to restock', scale: 'to scale', keep: 'still testing', add_cost: 'without a purchase cost' } },
  ar: { title: 'الخطوات التالية', hint: 'تقييم المنتجات، آخر 30 يوماً. نصيحة فقط.', err: 'تعذر تحميل التقييم.', retry: 'إعادة المحاولة',
    lines: { stop: 'لإيقافها', restock: 'لإعادة تخزينها', scale: 'لتوسيعها', keep: 'قيد الاختبار', add_cost: 'بدون تكلفة شراء' } },
}
const LINES = ['stop', 'restock', 'scale', 'keep', 'add_cost']

export default function NextActionsWidget() {
  const lang = useAdminLang()
  const t = TXT[lang] || TXT.en
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let off = false
    api('/scorecard/summary').then((x) => { if (!off) { setD(x); setErr('') } }).catch((e) => { if (!off) setErr(e.message || t.err) })
    return () => { off = true }
  }, [tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = d ? LINES.filter((k) => k !== 'add_cost' || d.counts.add_cost > 0) : []
  return (
    <section className="nx-card" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-next-actions>
      <h2 className="font-semibold">{t.title}</h2>
      <p className="mb-2 text-xs text-gray-500">{t.hint}</p>
      {err && !d && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-red-700" role="alert">{t.err}
          <button type="button" className="min-h-11 rounded-xl border border-[#E7EAF3] px-3 font-medium text-ink" onClick={() => setTick((n) => n + 1)}>{t.retry}</button>
        </p>
      )}
      {!d && !err && <div className="nx-a-skel h-40 rounded-xl" aria-label="Loading" />}
      <ul className="divide-y divide-[#E7EAF3]">
        {shown.map((k) => (
          <li key={k}>
            <Link to={`/admin/scorecard?verdict=${k}&preset=last30${lang === 'ar' ? '&lang=ar' : ''}`} className="flex min-h-11 items-center gap-3 py-2 hover:bg-[#F1F4FA]" data-next-action={k}>
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: VERDICT_DOT[k] }} aria-hidden="true" />
              <span className="flex-1 text-sm font-semibold"><CountUp value={d.counts[k]} /> {t.lines[k]}</span>
              <ChevronRight size={16} className="shrink-0 text-gray-400 rtl:rotate-180" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
