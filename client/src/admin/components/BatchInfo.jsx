import { Info } from 'lucide-react'
import { money } from '../../lib/constants'

// a money amount; a loss is red with a minus sign
export function Signed({ value, className = '' }) {
  const v = Number(value) || 0
  return <span className={`${v < 0 ? 'text-red-700' : ''} ${className}`}>{v < 0 ? `− ${money(Math.abs(v))}` : money(v)}</span>
}

// what each term of the batch profit means (EN + AR), the same everywhere it is shown
export default function BatchInfo({ className = '' }) {
  return (
    <details className={`rounded-xl bg-gray-50 p-3 text-xs text-gray-700 ${className}`} data-batch-info>
      <summary className="flex cursor-pointer items-center gap-1.5 font-semibold"><Info size={14} aria-hidden="true" /> How these numbers are calculated</summary>
      <ul className="mt-2 list-disc space-y-0.5 ps-5">
        <li><b>Revenue (delivered)</b>: only orders with the status Delivered (placed, confirmed, on the way, cancelled, failed or returned orders never count). Product lines and their add-ons; delivery fees are shown apart.</li>
        <li><b>Full cost</b>: base cost per unit × units purchased + all ad spend linked to the product (+ the cost of add-ons delivered). Units purchased empty = stock + sold.</li>
        <li><b>Unit cost</b>: full cost of the batch ÷ units purchased (the real cost per unit). <b>Unit profit</b>: normal price − unit cost, before shipping.</li>
        <li><b>Full profit</b>: delivered revenue − full cost. It stays negative until sales cover the whole purchase.</li>
        <li><b>Example</b>: 10 pieces bought at QAR 1 (cost 10), 3 delivered at QAR 2 (revenue 6): full profit = 6 − 10 = <span className="text-red-700">−4</span>.</li>
        <li><b>≈ estimated</b>: the product has variants with their own cost but one “units purchased” number, so the units are split over the variants by their stock + units ordered.</li>
      </ul>
      <ul dir="rtl" lang="ar" className="mt-2 list-disc space-y-0.5 pe-5 text-gray-600">
        <li><b>الإيراد (المُسلَّم)</b>: الطلبات بحالة «تم التسليم» فقط. رسوم التوصيل تُعرض منفصلة.</li>
        <li><b>التكلفة الكاملة</b>: تكلفة القطعة × عدد القطع المشتراة + كل الإعلانات المرتبطة بالمنتج (+ تكلفة الإضافات المُسلَّمة).</li>
        <li><b>تكلفة القطعة</b>: التكلفة الكاملة ÷ عدد القطع المشتراة. <b>ربح القطعة</b>: السعر العادي − تكلفة القطعة.</li>
        <li><b>الربح الكامل</b>: الإيراد المُسلَّم − التكلفة الكاملة، ويبقى سالباً حتى تغطي المبيعات كامل الشراء.</li>
        <li><b>مثال</b>: 10 قطع بسعر 1 ر.ق (التكلفة 10)، تم تسليم 3 بسعر 2 ر.ق (الإيراد 6): الربح الكامل = 6 − 10 = −4.</li>
      </ul>
    </details>
  )
}
