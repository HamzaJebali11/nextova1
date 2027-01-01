import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { money } from '../../lib/constants'
import { adminLangNow } from '../lib/adminLang'

// The two batch tracker columns (Round 16) of the product tables. t = the product's tracker (lib/useBatch.js).
// Money 2 decimals, % 1 decimal; "No purchase recorded" when no units were purchased; "n/a" when the cost is 0.
const ar = () => adminLangNow() === 'ar' // the admin's Arabic switch: ?lang=ar
const L = {
  none: ['No purchase recorded', 'لا يوجد شراء مسجّل'],
  na: ['n/a', 'غير متاح'],
  recovered: ['Recovered %', 'نسبة الاسترداد'],
  perPiece: ['Profit / piece purchased', 'الربح لكل قطعة مشتراة'],
  recoveredTip: ['Delivered revenue ÷ full cost of the batch (base cost × units purchased + ad spend). 100% = break-even.', 'إيراد الطلبات المسلّمة ÷ التكلفة الكاملة للدفعة. 100% = نقطة التعادل.'],
  perPieceTip: ['Batch profit so far (delivered revenue − full cost) ÷ units purchased.', 'ربح الدفعة حتى الآن ÷ القطع المشتراة.'],
}
const t = (k) => L[k][ar() ? 1 : 0]
const pct = (v) => `${v.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`

export function RecoveredCell({ tr, className = 'text-end' }) {
  if (!tr) return <td className={`${className} text-gray-400`}>…</td>
  if (tr.status === 'no-purchase') return <td className={`${className} text-xs text-gray-500`}>{t('none')}</td>
  if (tr.recoveredPct === null) return <td className={`${className} text-gray-500`}>{t('na')}</td>
  return (
    <td className={`${className} tabular-nums ${tr.recoveredPct >= 100 ? 'font-semibold text-a-mint-text' : 'text-ink'}`} data-recovered>
      {pct(tr.recoveredPct)}
    </td>
  )
}
export function PerPieceCell({ tr, className = 'text-end' }) {
  if (!tr) return <td className={`${className} text-gray-400`}>…</td>
  if (tr.status === 'no-purchase') return <td className={`${className} text-xs text-gray-500`}>{t('none')}</td>
  const v = tr.profitPerPiece
  return <td className={`${className} tabular-nums ${v < 0 ? 'text-red-600' : v > 0 ? 'text-a-mint-text' : 'text-ink'}`} data-per-piece>{money(v)}</td>
}

// a sortable header: click = sort (high to low first), again = the other way; aria-sort for screen readers
export function SortTh({ k, sort, setSort, className = 'text-end' }) {
  const on = sort?.key === k
  const Icon = !on ? ArrowUpDown : sort.dir < 0 ? ArrowDown : ArrowUp
  return (
    <th className={className} aria-sort={on ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'} title={t(`${k}Tip`)}>
      <button type="button" onClick={() => setSort(on ? { k, key: k, dir: -sort.dir } : { k, key: k, dir: -1 })}
        className="inline-flex min-h-8 items-center gap-1 rounded px-1 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-a-blue" data-sort={k}>
        {t(k)} <Icon size={12} aria-hidden="true" />
      </button>
    </th>
  )
}
