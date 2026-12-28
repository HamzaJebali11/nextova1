import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { useAdminLang } from '../lib/adminLang'

// BATCHES TO BREAK EVEN (Round 16, Analytics widget, off on the Dashboard by default): the products whose batch has not
// paid for itself yet, the closest to break-even first. Every number comes from the server's batch tracker
// (server/src/utils/batch.js trackerOf), the same one as the Product costs page: nothing is calculated here.
const TXT = {
  en: { title: 'Batches to break even', hint: 'Whole batch (all time): pieces still to sell at the average price to cover the full cost.', none: 'Every batch has paid for itself.', more: (n) => `Sell ${n} more`, recovered: 'recovered', left: 'still to recover', basedOnPrice: 'based on current price' },
  ar: { title: 'دفعات لم تسترد تكلفتها', hint: 'الدفعة كاملة (كل الوقت): القطع المتبقية للبيع بمتوسط السعر لتغطية التكلفة الكاملة.', none: 'كل الدفعات استردت تكلفتها.', more: (n) => `بِع ${n} قطعة أخرى`, recovered: 'مسترد', left: 'متبقٍ للاسترداد', basedOnPrice: 'حسب السعر الحالي' },
}

export default function BreakEvenWidget() {
  const lang = useAdminLang()
  const t = TXT[lang] || TXT.en
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let off = false
    api('/analytics/batch')
      .then((d) => {
        if (off) return
        const list = (d.rows || []).filter((r) => r.tracker && r.tracker.status === 'recovering')
          .sort((a, b) => (a.tracker.piecesToBreakEven - b.tracker.piecesToBreakEven) || (a.tracker.stillToRecover - b.tracker.stillToRecover))
        setRows(list.slice(0, 8))
      })
      .catch((e) => { if (!off) setErr(e.message) })
    return () => { off = true }
  }, [])
  return (
    <section className="nx-card" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-break-even>
      <h2 className="font-semibold">{t.title}</h2>
      <p className="mb-3 text-xs text-gray-500">{t.hint}</p>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {rows === null && !err && <div className="nx-a-skel h-32 rounded-xl" aria-label="Loading" />}
      {rows?.length === 0 && <p className="text-sm text-gray-500">{t.none}</p>}
      <ul className="divide-y divide-[#E7EAF3]">
        {(rows || []).map((r) => (
          <li key={r.id}>
            <Link to={`/admin/ads-costs/${r.id}`} className="flex min-h-11 items-center gap-3 py-2 hover:bg-[#F1F4FA]" data-break-even-row>
              {r.image ? <img src={r.image} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" loading="lazy" /> : <span className="h-9 w-9 shrink-0 rounded-lg bg-[#F1F4FA]" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{r.name}</span>
                <span className="block text-xs text-gray-500">
                  {r.tracker.recoveredPct === null ? 'n/a' : `${r.tracker.recoveredPct}%`} {t.recovered} · {money(r.tracker.stillToRecover)} {t.left}
                  {r.tracker.priceIsCurrent ? ` · ${t.basedOnPrice}` : ''}
                </span>
              </span>
              <span className="shrink-0 text-sm font-bold text-[#2563EB]">{t.more(r.tracker.piecesToBreakEven)}</span>
              <ChevronRight size={16} className="shrink-0 text-gray-400 rtl:rotate-180" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
