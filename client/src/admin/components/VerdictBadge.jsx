import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { useAdminLang } from '../lib/adminLang'
import { VERDICT_STYLE, VERDICT_TEXT } from '../lib/verdicts'

// The verdict badge (Round 18): the same look on the scorecard page, the Product costs page and the widget (lib/verdicts.js).
export function VerdictBadge({ verdict, lang = 'en', size = 'sm' }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full font-bold ${size === 'lg' ? 'px-3.5 py-1.5 text-sm' : 'px-3 py-1 text-xs'} ${VERDICT_STYLE[verdict] || VERDICT_STYLE.keep}`} data-verdict={verdict}>
      {(VERDICT_TEXT[lang] || VERDICT_TEXT.en)[verdict] || verdict}
    </span>
  )
}

// ---- the badge at the top of the Product costs page: the product's scorecard row, for the page's date range
const B = {
  en: { title: 'Scorecard verdict', profit: 'Profit so far', recovered: 'Cost recovered', base: 'Base cost (whole batch)', ads: 'Ad spend (whole batch)', open: 'Open the scorecard', na: 'n/a', advice: 'Advice only; nothing changes automatically.', err: 'The verdict could not be loaded.', retry: 'Retry' },
  ar: { title: 'تقييم المنتج', profit: 'الربح حتى الآن', recovered: 'التكلفة المستردة', base: 'التكلفة الأساسية (الدفعة كاملة)', ads: 'الإنفاق الإعلاني (الدفعة كاملة)', open: 'افتح تقييم المنتجات', na: 'غير متاح', advice: 'نصيحة فقط؛ لا يتغير شيء تلقائياً.', err: 'تعذر تحميل التقييم.', retry: 'إعادة المحاولة' },
}
const box = 'rounded-xl bg-[#F1F4FA] p-2.5 text-xs text-gray-600'
export function ScorecardBadge({ productId, query }) {
  const lang = useAdminLang()
  const t = B[lang] || B.en
  const [state, setState] = useState({ key: '', row: null, error: '' })
  const [tick, setTick] = useState(0)
  const key = `${productId}|${query}|${tick}`
  useEffect(() => {
    let off = false
    api(`/scorecard/product/${productId}${query ? `?${query}` : ''}`)
      .then((d) => { if (!off) setState({ key, row: d.row, error: '' }) })
      .catch((e) => { if (!off) setState({ key, row: null, error: e.message || t.err }) })
    return () => { off = true }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const loading = state.key !== key
  const row = state.row
  if (loading && !row) return <div className="nx-a-skel h-28 rounded-[20px]" aria-label="Loading" data-scorecard-badge-loading />
  if (state.error && !row) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-[20px] border border-[#E7EAF3] bg-white p-4 text-sm" role="alert" data-scorecard-badge-error>
        <span className="text-red-700">{t.err}</span>
        <button type="button" onClick={() => setTick((n) => n + 1)} className="min-h-11 rounded-xl border border-[#E7EAF3] px-3 font-medium">{t.retry}</button>
      </div>
    )
  }
  const pct = (v) => (v === null || v === undefined ? t.na : `${v}%`)
  return (
    <section className={`rounded-[20px] border border-[#E7EAF3] bg-white p-4 shadow-[0_10px_28px_rgba(30,64,175,0.10)] transition-opacity sm:p-5 ${loading ? 'opacity-60' : ''}`} data-scorecard-badge>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">{t.title}</h2>
          <VerdictBadge verdict={row.verdict} lang={lang} size="lg" />
          <p className="mt-1.5 text-sm text-gray-600" data-scorecard-reason>{row.reason[lang] || row.reason.en}</p>
        </div>
        <Link to={`/admin/scorecard${lang === 'ar' ? '?lang=ar' : ''}`} className="inline-flex min-h-11 items-center rounded-xl px-2 text-sm font-medium text-[#2563EB] underline-offset-2 hover:underline">{t.open}</Link>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className={box} data-badge-box="profit">{t.profit}<b className={`mt-0.5 block text-base ${row.batchProfit === null ? 'text-gray-400' : row.batchProfit < 0 ? 'text-[#DC2626]' : row.batchProfit > 0 ? 'text-[#047857]' : 'text-ink'}`}>{row.batchProfit === null ? t.na : money(row.batchProfit)}</b></div>
        <div className={box} data-badge-box="recovered">{t.recovered}<b className={`mt-0.5 block text-base ${row.recoveredPct >= 100 ? 'text-[#047857]' : 'text-ink'}`}>{pct(row.recoveredPct)}</b></div>
        <div className={box} data-badge-box="base">{t.base}<b className="mt-0.5 block text-base text-ink">{money(row.baseCost)}</b></div>
        <div className={box} data-badge-box="ads">{t.ads}<b className="mt-0.5 block text-base text-ink">{money(row.adSpendTotal)}</b></div>
      </div>
      <p className="mt-2 text-xs text-gray-500">{t.advice}</p>
    </section>
  )
}
