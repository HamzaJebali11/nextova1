import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, X } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { useMedia } from '../../lib/useMedia'
import { T } from '../lib/motion'
import { useAdminLang } from '../lib/adminLang'

// THE PROFIT CARD'S "DETAILS" (Round 19), the same component on every card that shows the profit of a range
// (Dashboard, Business health, Reports). What the profit is made of comes from GET /analytics/profit-breakdown: the
// SAME server function (utils/reportData.js profitReport) and the same call as the number on the card, so the lines add
// up EXACTLY to it. Amounts are rounded only here, when shown; the server's `rounding` (what makes the rounded lines add
// up to the rounded profit) is the last line when it is not 0. "Not counted (test entries)" is listed apart, in grey,
// and is never part of any total.

const TXT = {
  en: {
    details: 'Details', title: 'What this profit is made of', close: 'Close', loading: 'Loading…',
    revenue: 'Delivered revenue', orders: (n) => `${n} delivered order${n === 1 ? '' : 's'}`,
    base: 'Base cost of stock bought in this period', baseHint: 'Whole batch, on the day it was bought',
    addons: 'Add-on costs of delivered orders', delivery: 'Delivery costs',
    deliveryHint: (d, a, f, b) => `${d} delivered × ${money(a)}${f ? ` + ${f} failed × ${money(b)}` : ''}`,
    ads: 'Ad spend', profit: 'Profit', rounding: 'Rounding', weekly: 'weekly reminder', manual: 'manual total', general: 'Not assigned to a product',
    notCounted: 'Not counted (test entries)', notCountedHint: 'Recorded as "Test only": never part of the profit.',
    testPurchase: 'Test purchase', testAd: 'Test ad spend', none: 'Nothing in this period.',
    showAll: (n) => `Show all (${n})`, showLess: 'Show less', error: 'Could not load the details.', retry: 'Try again',
    open: 'Open', estimated: 'estimated',
  },
  ar: {
    details: 'التفاصيل', title: 'مما يتكوّن هذا الربح', close: 'إغلاق', loading: 'جارٍ التحميل…',
    revenue: 'إيرادات الطلبات المسلّمة', orders: (n) => `${n} طلب مسلّم`,
    base: 'التكلفة الأساسية للمخزون المشترى في هذه الفترة', baseHint: 'الدفعة كاملة، في يوم شرائها',
    addons: 'تكلفة الإضافات للطلبات المسلّمة', delivery: 'تكاليف التوصيل',
    deliveryHint: (d, a, f, b) => `${d} مسلّم × ${money(a)}${f ? ` + ${f} فاشل × ${money(b)}` : ''}`,
    ads: 'الإنفاق الإعلاني', profit: 'الربح', rounding: 'التقريب', weekly: 'تذكير أسبوعي', manual: 'إجمالي يدوي', general: 'غير مرتبط بمنتج',
    notCounted: 'غير محسوب (إدخالات تجريبية)', notCountedHint: 'مسجّل كـ "تجريبي فقط": لا يدخل في الربح أبداً.',
    testPurchase: 'شراء تجريبي', testAd: 'إنفاق إعلاني تجريبي', none: 'لا شيء في هذه الفترة.',
    showAll: (n) => `عرض الكل (${n})`, showLess: 'عرض أقل', error: 'تعذّر تحميل التفاصيل.', retry: 'حاول مجدداً',
    open: 'فتح', estimated: 'تقديري',
  },
}

// the one line under the card's amount when nothing was delivered (the title's tooltip: lib/profitText.js)
const ZERO = {
  en: 'No delivered orders in this period. This is the cost dated in this period.',
  ar: 'لا توجد طلبات مسلّمة في هذه الفترة. هذه هي التكلفة المؤرخة في هذه الفترة.',
}
export function ProfitZeroNote({ revenue, costs }) {
  const lang = useAdminLang()
  if (!(Number(revenue) === 0 && Number(costs) > 0)) return null
  return <div className="mt-1 text-[11px] leading-snug text-gray-500" data-profit-zero>{ZERO[lang]}</div>
}

const LIMIT = 10
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
// "QAR 105.60" with the minus sign in front for a cost line
const neg = (n) => (r2(n) === 0 ? money(0) : `− ${money(Math.abs(r2(n)))}`)
const dayText = (from, to) => (to && to !== from ? `${from} → ${to}` : from || '')

// the range of a card's query (from / to / range=all; compare is left out: the details are this range only)
function rangeOf(query) {
  const q = new URLSearchParams(query || '')
  const out = new URLSearchParams()
  for (const k of ['from', 'to']) if (q.get(k)) out.set(k, q.get(k))
  if (q.get('all') === '1' || q.get('range') === 'all') out.set('all', '1')
  return out
}
// a link to another admin page with the same dates (the pages read ?from=&to= or ?range=all)
function pageRange(b) {
  const p = new URLSearchParams()
  if (b?.range?.all) p.set('range', 'all')
  else if (b?.range) { p.set('from', b.range.from); p.set('to', b.range.to) }
  return p.toString()
}

function Sub({ items, render, t }) {
  const [all, setAll] = useState(false)
  if (!items.length) return null
  const shown = all ? items : items.slice(0, LIMIT)
  return (
    <>
      <ul className="mt-1 space-y-1 border-s-2 border-[#E7EAF3] ps-3">{shown.map(render)}</ul>
      {items.length > LIMIT && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-1 min-h-8 text-xs font-semibold text-[#2563EB] underline" data-show-all>
          {all ? t.showLess : t.showAll(items.length)}
        </button>
      )}
    </>
  )
}

function Line({ label, hint, value, to, strong, tone, data }) {
  const text = <span className={`min-w-0 ${strong ? 'font-semibold' : ''}`}>{label}{hint && <span className="block text-xs font-normal text-gray-500">{hint}</span>}</span>
  return (
    <div className={`flex items-start justify-between gap-3 py-2 ${strong ? 'border-t border-[#E7EAF3] text-base' : 'text-sm'}`} data-line={data}>
      {to ? <Link to={to} className="min-w-0 hover:underline">{text}</Link> : text}
      <span className={`shrink-0 tabular-nums ${strong ? 'font-extrabold' : 'font-semibold'} ${tone === 'bad' ? 'text-red-700' : tone === 'good' ? 'text-[#047857]' : ''}`} dir="ltr">{value}</span>
    </div>
  )
}

function Body({ d, t }) {
  const b = d.breakdown
  const q = pageRange(d)
  const costsPage = (pid) => (pid ? `/admin/ads-costs/${pid}${q ? `?${q}` : ''}` : `/admin/ads${q ? `?${q}` : ''}`)
  const tag = (x) => (x.tag === 'weekly' ? t.weekly : x.tag === 'manual-total' ? t.manual : '')
  const ex = b.excluded || { total: 0, purchases: [], ads: [] }
  const exItems = [...ex.purchases.map((x) => ({ k: `p${x.product}${x.day}${x.units}${x.total}`, kind: 'p', ...x })), ...ex.ads.map((x) => ({ k: `a${x.id}`, kind: 'a', ...x }))]
  return (
    <div data-profit-breakdown>
      <Line data="revenue" label={t.revenue} hint={t.orders(b.deliveredOrders)} value={money(r2(b.revenue))} to={`/admin/reports${q ? `?${q}` : ''}`} />

      <Line data="base" label={t.base} hint={t.baseHint} value={neg(b.baseCost)} to={`/admin/ads${q ? `?${q}` : ''}`} />
      <Sub t={t} items={b.purchases} render={(x) => (
        <li key={`${x.product}${x.day}${x.units}${x.unitCost}${x.main}`} className="flex justify-between gap-3 text-xs" data-purchase>
          <Link to={costsPage(x.product)} className="min-w-0 break-words hover:underline">{x.name} · {x.day}</Link>
          <span className="shrink-0 tabular-nums text-gray-700" dir="ltr">{x.units} × {money(r2(x.unitCost))}{x.estimated ? ` (${t.estimated})` : ''} = {money(r2(x.total))}</span>
        </li>
      )} />
      {r2(b.addonCost) !== 0 && <div className="flex justify-between gap-3 ps-3 text-xs text-gray-700" data-addons><span>{t.addons}</span><span className="tabular-nums" dir="ltr">{money(r2(b.addonCost))}</span></div>}

      <Line data="delivery" label={t.delivery} hint={b.delivered || b.failed ? t.deliveryHint(b.delivered, b.perDelivery, b.failed, b.perFailed) : ''} value={neg(b.deliveryCost)} to={`/admin/reports${q ? `?${q}` : ''}`} />

      <Line data="ads" label={t.ads} value={neg(b.adSpend)} to={`/admin/ads${q ? `?${q}` : ''}`} />
      <Sub t={t} items={b.ads} render={(x) => (
        <li key={x.id} className="flex justify-between gap-3 text-xs" data-ad>
          <Link to={costsPage(x.product)} className="min-w-0 break-words hover:underline">
            {x.name || t.general} · {dayText(x.from, x.to)}
            {tag(x) && <span className="ms-1 rounded-full bg-[#F1F4FA] px-1.5 py-px text-[10px] font-semibold text-gray-600" data-tag={x.tag}>{tag(x)}</span>}
          </Link>
          <span className="shrink-0 tabular-nums text-gray-700" dir="ltr">{money(r2(x.amount))}</span>
        </li>
      )} />

      {r2(b.rounding) !== 0 && <Line data="rounding" label={t.rounding} value={`${b.rounding > 0 ? '+' : '−'} ${money(Math.abs(r2(b.rounding)))}`} />}
      <Line data="profit" strong label={`= ${t.profit}`} value={money(r2(b.net))} tone={r2(b.net) < 0 ? 'bad' : r2(b.net) > 0 ? 'good' : undefined} />

      {/* never part of a total: grey, below the profit */}
      <div className="mt-3 rounded-xl bg-[#F6F7F9] p-3 text-gray-500" data-not-counted>
        <div className="flex justify-between gap-3 text-sm"><span>{t.notCounted}</span><span className="tabular-nums" dir="ltr">{money(r2(ex.total))}</span></div>
        <div className="text-xs">{exItems.length ? t.notCountedHint : t.none}</div>
        <Sub t={t} items={exItems} render={(x) => (
          <li key={x.k} className="flex justify-between gap-3 text-xs" data-excluded={x.kind}>
            <Link to={costsPage(x.product)} className="min-w-0 break-words hover:underline">
              {x.kind === 'p' ? t.testPurchase : t.testAd}: {x.name || t.general} · {x.kind === 'p' ? x.day : dayText(x.from, x.to)}
            </Link>
            <span className="shrink-0 tabular-nums" dir="ltr">{x.kind === 'p' ? `${x.units} × ${money(r2(x.unitCost))} = ` : ''}{money(r2(x.kind === 'p' ? x.total : x.amount))}</span>
          </li>
        )} />
      </div>
    </div>
  )
}

// the "Details" link of a card (query: the card's range query, as sent to its own request)
export default function ProfitDetails({ query, light = false }) {
  const lang = useAdminLang()
  const t = TXT[lang]
  const phone = useMedia('(max-width: 639px)')
  const [open, setOpen] = useState(false)
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const btn = useRef(null)
  const panel = useRef(null)
  const range = rangeOf(query).toString()

  useEffect(() => {
    if (!open) return undefined
    let off = false
    api(`/analytics/profit-breakdown?${range}`)
      .then((x) => { if (!off) { setD({ ...x, _q: range }); setErr('') } })
      .catch((e) => { if (!off) setErr(e.message || t.error) })
    return () => { off = true }
  }, [open, range, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => { setOpen(false); requestAnimationFrame(() => btn.current?.focus({ preventScroll: true })) }
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    document.addEventListener('keydown', onKey)
    const root = document.documentElement
    const prev = root.style.overflow
    root.style.overflow = 'hidden' // the page behind does not scroll (put back as it was)
    requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }))
    return () => { document.removeEventListener('keydown', onKey); root.style.overflow = prev }
  }, [open])

  const ready = d && d._q === range
  const head = (
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-base font-semibold" id="nx-profit-title">{t.title}</h2>
      <button type="button" onClick={close} aria-label={t.close} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[#57534E] hover:bg-[#F1F4FA]"><X size={18} /></button>
    </div>
  )
  const content = err
    ? <div className="py-4 text-sm text-red-700">{err} <button type="button" className="ms-2 font-semibold underline" onClick={() => { setErr(''); setTick((n) => n + 1) }}>{t.retry}</button></div>
    : ready ? <Body d={d} t={t} /> : <div className="space-y-2 py-2" aria-busy="true" aria-label={t.loading}>{[0, 1, 2, 3, 4].map((i) => <div key={i} className="nx-a-skel h-8 rounded-lg" />)}</div>

  return (
    <>
      <button ref={btn} type="button" onClick={() => { setErr(''); setOpen(true) }} aria-haspopup="dialog" aria-expanded={open}
        className={`mt-1 inline-flex min-h-8 items-center gap-1 text-xs font-semibold underline-offset-2 hover:underline ${light ? 'text-white' : 'text-[#2563EB]'}`} data-profit-details>
        {t.details}<ChevronDown size={14} aria-hidden="true" />
      </button>
      {createPortal(<AnimatePresence>
        {open && (
          <div key="layer" className={`fixed inset-0 z-[var(--z-modal)] ${phone ? '' : 'grid place-items-center p-4'}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} data-profit-layer>
            <motion.div className="absolute inset-0 bg-[rgba(15,23,42,0.4)]" aria-hidden="true" onClick={close}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={T.panel} />
            <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="nx-profit-title" tabIndex={-1} data-profit-sheet={phone || undefined}
              className={phone
                ? 'absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto overscroll-contain rounded-t-[20px] bg-white px-4 pt-2 text-[#111111] shadow-[0_-10px_32px_rgba(15,23,42,0.22)] outline-none'
                : 'relative max-h-[85vh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-[20px] border border-[#E7EAF3] bg-white p-5 text-[#111111] shadow-[0_24px_50px_rgba(15,23,42,0.22)] outline-none'}
              style={phone ? { paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' } : undefined}
              initial={phone ? { y: '100%' } : { opacity: 0, y: 8 }} animate={phone ? { y: 0 } : { opacity: 1, y: 0 }} exit={phone ? { y: '100%' } : { opacity: 0, y: 8 }} transition={T.panel}>
              {phone && <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-[#E7EAF3]" aria-hidden="true" />}
              {head}
              {content}
            </motion.div>
          </div>
        )}
      </AnimatePresence>, document.body)}
    </>
  )
}
