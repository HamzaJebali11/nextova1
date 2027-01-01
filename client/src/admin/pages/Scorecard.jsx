import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react'
import { api } from '../../lib/api'
import { money } from '../../lib/constants'
import { downloadFile } from '../../lib/download'
import { optimizeImg } from '../../lib/image'
import { useMedia } from '../../lib/useMedia'
import { RangeHeader } from '../components/DateRange'
import MultiSelect from '../components/MultiSelect'
import CountUp from '../components/CountUp'
import { VerdictBadge } from '../components/VerdictBadge'
import { VERDICTS, VERDICT_DOT, VERDICT_TEXT } from '../lib/verdicts'
import { useDateRange } from '../useDateRange'
import { useAdminLang } from '../lib/adminLang'
import { EASE, M, useReducedMotion } from '../lib/motion'
import { local } from '../../lib/safeStorage.js'

// PRODUCT SCORECARD (Round 18): every product in one table with a plain verdict and the reason (advice only).
// Every number and every verdict comes from the server (GET /scorecard: server/src/modules/scorecard): this page only
// shows, filters and sorts what it is given. Sorting, filtering and paging happen on the server (hundreds of products
// stay fast); the rows glide to their new place (framer-motion layout), new rows rise in with a small stagger.
const TXT = {
  en: {
    title: 'Product scorecard',
    note: 'Every product in one table, with a plain verdict and the reason. Profit and cost recovered describe the whole current batch; return rate, conversion, ad cost and days left use the chosen range.',
    all: 'All', search: 'Search a product', verdict: 'Verdict', type: 'Product type', archived: 'Include archived', columns: 'Columns', export: 'Export to Excel', exporting: 'Exporting…',
    empty: 'No products match.', error: 'The scorecard could not be loaded.', retry: 'Retry', more: (n) => `Show more (${n} more)`, na: 'n/a',
    cols: { product: 'Product', verdict: 'Verdict', ppp: 'Profit per piece', recovered: 'Cost recovered', returns: 'Return rate', conversion: 'Conversion', adPerOrder: 'Ad cost per delivered order', stock: 'Stock left',
      orders: 'Orders', pieces: 'Delivered pieces', revenue: 'Delivered revenue', adSpend: 'Ad spend', profit: 'Profit (batch)', units: 'Units purchased' },
    tips: { ppp: 'Batch profit ÷ units purchased (whole current batch)', recovered: 'Delivered revenue ÷ full cost × 100 (whole current batch)', returns: 'Failed / returned orders ÷ (delivered + failed / returned) in the range', conversion: 'Delivered orders created in the range ÷ unique visitors of the product page', adPerOrder: 'Ad spend in the range ÷ delivered orders in the range', stock: 'Stock ÷ delivered pieces per day over the last 14 days', orders: 'Delivered orders in the range', profit: 'Batch profit so far (whole current batch)' },
    types: { test: 'Test', ads: 'Hidden (ads only)', bundle: 'Bundle-only', normal: 'Normal' },
    pcs: (n) => `${n} pcs`, daysLeft: (d) => (d < 1 ? 'less than a day left' : `about ${Math.round(d)} ${Math.round(d) === 1 ? 'day' : 'days'} left`), noSales: 'no recent sales', out: 'out of stock',
    spent: (m) => `spent ${m}`, of: (a, b) => `${a} of ${b}`, visitors: (o, v) => `${o} / ${v} visitors`,
  },
  ar: {
    title: 'تقييم المنتجات',
    note: 'كل المنتجات في جدول واحد، مع حكم واضح وسببه. الربح والتكلفة المستردة يصفان الدفعة الحالية كاملة؛ نسبة الإرجاع والتحويل وتكلفة الإعلان والأيام المتبقية تتبع الفترة المختارة.',
    all: 'الكل', search: 'ابحث عن منتج', verdict: 'الحكم', type: 'نوع المنتج', archived: 'إظهار المؤرشفة', columns: 'الأعمدة', export: 'تصدير إلى Excel', exporting: 'جارٍ التصدير…',
    empty: 'لا توجد منتجات مطابقة.', error: 'تعذر تحميل التقييم.', retry: 'إعادة المحاولة', more: (n) => `عرض المزيد (${n})`, na: 'غير متاح',
    cols: { product: 'المنتج', verdict: 'الحكم', ppp: 'الربح لكل قطعة', recovered: 'التكلفة المستردة', returns: 'نسبة الإرجاع', conversion: 'التحويل', adPerOrder: 'تكلفة الإعلان لكل طلب مُسلَّم', stock: 'المخزون المتبقي',
      orders: 'الطلبات', pieces: 'القطع المسلّمة', revenue: 'إيراد المسلّم', adSpend: 'الإنفاق الإعلاني', profit: 'الربح (الدفعة)', units: 'القطع المشتراة' },
    tips: { ppp: 'ربح الدفعة ÷ القطع المشتراة (الدفعة الحالية كاملة)', recovered: 'إيراد المسلّم ÷ التكلفة الكاملة × 100 (الدفعة الحالية كاملة)', returns: 'الطلبات الفاشلة / المرتجعة ÷ (المسلّمة + الفاشلة / المرتجعة) في الفترة', conversion: 'الطلبات المسلّمة المنشأة في الفترة ÷ الزوار الفريدون لصفحة المنتج', adPerOrder: 'الإنفاق في الفترة ÷ الطلبات المسلّمة في الفترة', stock: 'المخزون ÷ القطع المسلّمة يومياً خلال آخر 14 يوماً', orders: 'الطلبات المسلّمة في الفترة', profit: 'ربح الدفعة حتى الآن (الدفعة الحالية كاملة)' },
    types: { test: 'اختبار', ads: 'مخفي (للإعلانات فقط)', bundle: 'باقات فقط', normal: 'عادي' },
    pcs: (n) => `${n} قطعة`, daysLeft: (d) => (d < 1 ? 'أقل من يوم متبقٍ' : `حوالي ${Math.round(d)} أيام متبقية`), noSales: 'لا مبيعات حديثة', out: 'نفد من المخزون',
    spent: (m) => `الإنفاق ${m}`, of: (a, b) => `${a} من ${b}`, visitors: (o, v) => `${o} / ${v} زائر`,
  },
}
const MAIN = ['product', 'verdict', 'ppp', 'recovered', 'returns', 'conversion', 'adPerOrder', 'stock']
const OPTIONAL = ['orders', 'pieces', 'revenue', 'adSpend', 'profit', 'units']
const TYPES = ['test', 'ads', 'bundle', 'normal']
// the first click on a header: smaller is better -> ascending, bigger is better -> descending
const ASC_FIRST = new Set(['product', 'verdict', 'returns', 'adPerOrder', 'stock'])
const COLS_KEY = 'nx_scorecard_cols'
const readCols = () => { try { const v = JSON.parse(local.get(COLS_KEY) || '[]'); return Array.isArray(v) ? v.filter((c) => OPTIONAL.includes(c)) : [] } catch { return [] } }
const card = 'rounded-[20px] border border-a-line bg-a-card p-4 shadow-[0_10px_28px_rgba(30,64,175,0.10)] sm:p-5'
const control = 'min-h-11 rounded-xl border border-a-line bg-a-card px-3 text-sm font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-a-blue'
const fmt1 = (n) => (Math.round(n * 10) / 10 + 0).toLocaleString('en-US', { maximumFractionDigits: 1 })
const signedMoney = (v) => `${v < 0 ? '-' : ''}${money(Math.abs(v))}`

// one cell's content (n/a always grey)
function Cell({ k, r, t, rules }) {
  const na = <span className="text-a-faint">{t.na}</span>
  const sub = (s, cls = 'text-a-muted') => <span className={`block text-[11px] font-normal ${cls}`}>{s}</span>
  switch (k) {
    case 'ppp': return r.profitPerPiece === null ? na : <b className={r.profitPerPiece > 0 ? 'text-a-mint-text' : r.profitPerPiece < 0 ? 'text-a-bad-text' : 'text-ink'}>{signedMoney(r.profitPerPiece)}</b>
    case 'recovered': return r.recoveredPct === null ? na : <b className={r.recoveredPct >= 100 ? 'text-a-mint-text' : 'text-ink'}>{fmt1(r.recoveredPct)}%</b>
    case 'returns': return r.returnRate === null ? na : <><b className={r.returnRate > rules.returnRateStop ? 'text-a-bad-text' : 'text-ink'}>{fmt1(r.returnRate)}%</b>{sub(t.of(r.returnedOrders, r.closedOrders))}</>
    case 'conversion': return r.conversion === null ? na : <><b className="text-ink" title={r.conversion >= 100 ? `${fmt1(r.conversion)}%` : undefined}>{r.conversion >= 100 ? '100%+' : `${fmt1(r.conversion)}%`}</b>{sub(t.visitors(r.convOrders, r.visitors))}</>
    case 'adPerOrder': return <>{r.adPerOrder === null ? na : <b className="text-ink">{money(r.adPerOrder)}</b>}{sub(t.spent(money(r.adSpend)))}</>
    case 'stock': {
      const low = r.stock <= 0 || (r.daysLeft !== null && r.daysLeft <= rules.restockDays)
      return <><b className="text-ink">{t.pcs(r.stock)}</b>{sub(r.stock <= 0 ? t.out : r.daysLeft === null ? t.noSales : t.daysLeft(r.daysLeft), low ? 'font-bold text-a-bad-text' : 'text-a-muted')}</>
    }
    case 'orders': return <b className="text-ink">{r.deliveredOrders}</b>
    case 'pieces': return <b className="text-ink">{r.pieces}</b>
    case 'revenue': return <b className="text-ink">{money(r.revenue)}</b>
    case 'adSpend': return <b className="text-ink">{money(r.adSpend)}</b>
    case 'profit': return r.batchProfit === null ? na : <b className={r.batchProfit < 0 ? 'text-a-bad-text' : r.batchProfit > 0 ? 'text-a-mint-text' : 'text-ink'}>{signedMoney(r.batchProfit)}</b>
    case 'units': return <b className="text-ink">{r.unitsPurchased}</b>
    default: return null
  }
}

function ProductCell({ r, t, lang }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {r.image
        ? <img src={optimizeImg(r.image, 88)} alt="" width={44} height={44} loading="lazy" className="h-11 w-11 shrink-0 rounded-xl object-cover" />
        : <span className="h-11 w-11 shrink-0 rounded-xl bg-a-track" aria-hidden="true" />}
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-ink">{lang === 'ar' && r.nameAr ? r.nameAr : r.name}{r.archived ? (lang === 'ar' ? ' (مؤرشف)' : ' (archived)') : ''}</span>
        <span className="block text-[11px] font-semibold text-a-text-2" data-type={r.type}>{t.types[r.type]}</span>
      </span>
    </span>
  )
}

export default function Scorecard() {
  const lang = useAdminLang()
  const t = TXT[lang] || TXT.en
  const navigate = useNavigate()
  const wide = useMedia('(min-width: 768px)')
  const reduce = useReducedMotion()
  const r = useDateRange('scorecard', { defaultPreset: 'last30', since: ['orders', 'ads', 'purchases'] })
  const [params, setParams] = useSearchParams()
  // the verdict filter lives in the URL (?verdict=stop): the Dashboard "Next actions" links open it filtered
  const verdicts = useMemo(() => (params.get('verdict') || '').split(',').filter((v) => VERDICTS.includes(v)), [params])
  const setVerdicts = (list) => setParams((p) => { const q = new URLSearchParams(p); if (list.length) q.set('verdict', list.join(',')); else q.delete('verdict'); return q }, { replace: true })
  const [types, setTypes] = useState([])
  const [qInput, setQInput] = useState('')
  const [q, setQ] = useState('')
  const [archived, setArchived] = useState(false)
  const [sort, setSort] = useState({ key: 'verdict', dir: 'asc' })
  const [cols, setColsState] = useState(readCols)
  const setCols = (c) => { setColsState(c); try { local.set(COLS_KEY, JSON.stringify(c)) } catch { /* private mode: this visit only */ } }
  const [page, setPage] = useState(1)
  const [tick, setTick] = useState(0)
  const [busyExport, setBusyExport] = useState(false)
  const [exportErr, setExportErr] = useState('')
  useEffect(() => { const id = setTimeout(() => setQ(qInput.trim()), 250); return () => clearTimeout(id) }, [qInput])

  // the view (without the page): any change starts again at page 1
  const viewQs = useMemo(() => {
    const s = new URLSearchParams(r.query)
    if (verdicts.length) s.set('verdict', verdicts.join(','))
    if (types.length) s.set('type', types.join(','))
    if (q) s.set('q', q)
    if (archived) s.set('archived', '1')
    s.set('sort', sort.key)
    s.set('dir', sort.dir)
    return s.toString()
  }, [r.query, verdicts, types, q, archived, sort])
  const [res, setRes] = useState({ key: '', data: null, rows: [], error: '' })
  const [seenView, setSeenView] = useState(viewQs)
  if (seenView !== viewQs) { setSeenView(viewQs); setPage(1) } // adjusted while rendering (no extra effect)
  const key = `${viewQs}|${page}|${tick}`
  useEffect(() => {
    let off = false
    api(`/scorecard?${viewQs}&page=${page}&limit=50`)
      .then((d) => { if (!off) setRes((old) => ({ key, data: d, rows: page > 1 && old.data ? [...old.rows, ...d.rows] : d.rows, error: '' })) })
      .catch((e) => { if (!off) setRes((old) => ({ ...old, key, error: e.message || t.error })) })
    return () => { off = true }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const loading = res.key !== key
  const d = res.data
  const rules = d?.rules || { returnRateStop: 35, restockDays: 7 }
  const shownCols = [...MAIN, ...OPTIONAL.filter((c) => cols.includes(c))]

  const onSort = (k) => setSort((s) => (s.key === k ? { key: k, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: ASC_FIRST.has(k) ? 'asc' : 'desc' }))
  const open = (id) => navigate(`/admin/ads-costs/${id}${lang === 'ar' ? '?lang=ar' : ''}`)
  async function exportXlsx() {
    setBusyExport(true); setExportErr('')
    try { await downloadFile(`/scorecard/export.xlsx?${viewQs}`, `product-scorecard-${r.from}-to-${r.to}.xlsx`) } catch (e) { setExportErr(e.message) } finally { setBusyExport(false) }
  }
  const rise = (i) => (reduce ? {} : {
    initial: { opacity: 0, y: M.dist || 10 },
    animate: { opacity: 1, y: 0, transition: { duration: M.rowIn / 1000, ease: EASE, delay: (Math.min(i, M.staggerMax) * M.stagger) / 1000 } },
    exit: { opacity: 0, transition: { duration: 0.15 } },
  })
  const layout = reduce ? false : 'position'
  const counts = d?.counts || {}
  const total = d?.total ?? 0

  return (
    <div className="space-y-4 pb-10" dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-scorecard>
      <RangeHeader title={t.title} subtitle={t.note} r={r} quick={['today', 'last7', 'last30', 'month']} compareOff
        basis="batch numbers: whole current batch; return rate, conversion and ad cost: the range; days left: last 14 days" />

      {/* verdict chips (only verdicts that have products); a chip filters the table */}
      <div className="flex flex-wrap gap-2" role="group" aria-label={t.verdict} data-chips>
        {d && [['all', total], ...VERDICTS.filter((v) => counts[v] > 0).map((v) => [v, counts[v]])].map(([v, n]) => {
          const on = v === 'all' ? verdicts.length === 0 : verdicts.length === 1 && verdicts[0] === v
          return (
            <button key={v} type="button" aria-pressed={on} onClick={() => setVerdicts(v === 'all' || on ? [] : [v])} data-chip={v}
              className={`inline-flex min-h-11 items-center gap-2 rounded-2xl border bg-a-card px-4 text-sm font-semibold text-ink shadow-[0_6px_18px_rgba(30,64,175,0.08)] transition-[translate,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${on ? 'border-a-blue ring-3 ring-a-blue-soft-3' : 'border-a-line'}`}>
              {v !== 'all' && <span className="h-2.5 w-2.5 rounded-full" style={{ background: VERDICT_DOT[v] }} aria-hidden="true" />}
              {v === 'all' ? t.all : VERDICT_TEXT[lang][v]}
              <b className="text-lg"><CountUp value={n} /></b>
            </button>
          )
        })}
        {!d && !res.error && [0, 1, 2, 3].map((i) => <span key={i} className="nx-a-skel h-11 w-28 rounded-2xl" aria-hidden="true" />)}
      </div>

      <section className={card}>
        {/* search, filters, columns, export */}
        <div className="mb-3 flex flex-wrap items-center gap-2" data-toolbar>
          <label className="relative min-w-0 flex-1 basis-56">
            <span className="sr-only">{t.search}</span>
            <Search size={16} className="pointer-events-none absolute top-1/2 -translate-y-1/2 text-gray-400 start-3" aria-hidden="true" />
            <input type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder={t.search} maxLength={100}
              className={`${control} w-full ps-9 font-normal`} data-search />
          </label>
          <MultiSelect label={t.verdict} lang={lang} value={verdicts} onChange={setVerdicts}
            options={VERDICTS.map((v) => ({ value: v, label: VERDICT_TEXT[lang][v], count: counts[v] ?? undefined }))} />
          <MultiSelect label={t.type} lang={lang} value={types} onChange={setTypes} options={TYPES.map((v) => ({ value: v, label: t.types[v] }))} />
          <button type="button" role="switch" aria-checked={archived} onClick={() => setArchived((a) => !a)} className={`${control} inline-flex items-center gap-2 font-medium`} data-archived>
            <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${archived ? 'bg-a-action' : 'bg-a-line-strong'}`} aria-hidden="true">
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 start-0.5 ${archived ? 'translate-x-5 rtl:-translate-x-5' : ''}`} />
            </span>
            {t.archived}
          </button>
          <MultiSelect label={t.columns} lang={lang} value={cols} onChange={setCols} align="end" options={OPTIONAL.map((c) => ({ value: c, label: t.cols[c] }))} />
          <button type="button" onClick={exportXlsx} disabled={busyExport || !d} className={`${control} inline-flex items-center gap-2 disabled:opacity-60`} data-export>
            <Download size={16} aria-hidden="true" /> {busyExport ? t.exporting : t.export}
          </button>
        </div>
        {exportErr && <p className="mb-2 text-sm text-a-bad-text" role="alert">{exportErr}</p>}

        {res.error && !loading && (
          <div className="flex flex-wrap items-center gap-3 py-6 text-sm" role="alert" data-error>
            <span className="text-a-bad-text">{t.error} {res.error !== t.error ? `(${res.error})` : ''}</span>
            <button type="button" className={control} onClick={() => setTick((n) => n + 1)}>{t.retry}</button>
          </div>
        )}
        {!d && !res.error && (
          <div className="space-y-2" aria-label="Loading" data-loading>
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="nx-a-skel h-16 rounded-2xl" />)}
          </div>
        )}
        {d && res.rows.length === 0 && !res.error && <p className="py-8 text-center text-sm text-gray-500" data-empty>{t.empty}</p>}

        {d && res.rows.length > 0 && wide && (
          <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[880px] border-separate border-spacing-0 text-sm" data-table>
              <thead>
                <tr>
                  {shownCols.map((k) => {
                    const on = sort.key === k
                    return (
                      <th key={k} scope="col" aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="border-b border-a-line px-2 pb-2 text-start align-bottom text-xs font-bold text-a-text-2">
                        <button type="button" onClick={() => onSort(k)} title={t.tips[k]} data-sort={k}
                          className={`inline-flex min-h-11 items-center gap-1 text-start ${on ? 'text-a-blue' : ''} hover:text-a-blue focus:outline-none focus-visible:ring-2 focus-visible:ring-a-blue`}>
                          {t.cols[k]}
                          {on && (sort.dir === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />)}
                        </button>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {res.rows.map((row, i) => (
                    <motion.tr key={row.id} layout={layout} {...rise(i)} onClick={() => open(row.id)} data-row={row.id} data-row-verdict={row.verdict}
                      className="cursor-pointer transition-colors duration-150 hover:bg-a-row-hover">
                      {shownCols.map((k) => (
                        <td key={k} className={`border-b border-a-row-border px-2 py-3 align-middle ${k === 'verdict' ? 'min-w-52' : k === 'product' ? 'max-w-[220px]' : '[&_b]:whitespace-nowrap'}`} data-cell={k}>
                          {k === 'product'
                            ? <Link to={`/admin/ads-costs/${row.id}${lang === 'ar' ? '?lang=ar' : ''}`} onClick={(e) => e.stopPropagation()} className="block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-a-blue"><ProductCell r={row} t={t} lang={lang} /></Link>
                            : k === 'verdict'
                              ? <><VerdictBadge verdict={row.verdict} lang={lang} /><span className="mt-1 block text-xs leading-snug text-a-text-2" data-reason>{row.reason[lang] || row.reason.en}</span></>
                              : <Cell k={k} r={row} t={t} rules={rules} />}
                        </td>
                      ))}
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        )}

        {/* phone: stacked cards, no sideways scrolling */}
        {d && res.rows.length > 0 && !wide && (
          <div className={`space-y-2.5 transition-opacity ${loading ? 'opacity-60' : ''}`} data-cards>
            <label className="flex items-center gap-2 text-xs text-gray-500">
              <span>{lang === 'ar' ? 'ترتيب حسب' : 'Sort by'}</span>
              <select value={`${sort.key}:${sort.dir}`} onChange={(e) => { const [key, dir] = e.target.value.split(':'); setSort({ key, dir }) }} className={`${control} min-w-0 flex-1 font-medium`} data-sort-select>
                {shownCols.flatMap((k) => ['asc', 'desc'].map((dir) => <option key={`${k}:${dir}`} value={`${k}:${dir}`}>{t.cols[k]} {dir === 'asc' ? '↑' : '↓'}</option>))}
              </select>
            </label>
            <AnimatePresence initial={false}>
              {res.rows.map((row, i) => (
                <motion.div key={row.id} layout={layout} {...rise(i)} data-row={row.id} data-row-verdict={row.verdict}>
                  <Link to={`/admin/ads-costs/${row.id}${lang === 'ar' ? '?lang=ar' : ''}`} className="block rounded-2xl border border-a-line bg-a-card p-3 shadow-[0_6px_18px_rgba(30,64,175,0.08)] active:bg-a-row-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-a-blue">
                    <ProductCell r={row} t={t} lang={lang} />
                    <div className="mt-2"><VerdictBadge verdict={row.verdict} lang={lang} /><span className="mt-1 block text-xs leading-snug text-a-text-2" data-reason>{row.reason[lang] || row.reason.en}</span></div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-a-row-border pt-2 text-sm">
                      {shownCols.filter((k) => k !== 'product' && k !== 'verdict').map((k) => (
                        <div key={k} className="min-w-0" data-cell={k}>
                          <dt className="text-[11px] text-a-muted">{t.cols[k]}</dt>
                          <dd className="min-w-0 break-words"><Cell k={k} r={row} t={t} rules={rules} /></dd>
                        </div>
                      ))}
                    </dl>
                  </Link>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}

        {d && d.page < d.pages && (
          <div className="mt-3 text-center">
            <button type="button" className={control} disabled={loading} onClick={() => setPage(d.page + 1)} data-more>{t.more(d.filtered - res.rows.length)}</button>
          </div>
        )}
      </section>
    </div>
  )
}
