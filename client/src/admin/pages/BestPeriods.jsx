import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Download, Info, Minus, RotateCcw } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../lib/api'
import { downloadFile } from '../../lib/download'
import { btn } from '../components/listStyles'
import { ChartSkeleton } from '../components/ChartKit'
import { C, axisProps, compact } from '../chartStyle'
import { MONTHS, WEEKDAYS, shortMonth as short, fmtMoney } from '../lib/periodText'
import { useFirstDraw } from '../lib/motion'
import GlideTabs, { TabFade } from '../components/GlideTabs'

// BEST PERIODS: in which month / quarter / week / day did I sell the most and make the most profit?
// The server does all the counting (GET /reports/best-periods, one aggregation by Qatar day; delivered orders by
// delivered date). This page only shows it: tabs Year / Month / All time, metric switch, "hide periods in progress".
// Everything chosen is kept in the URL (view, year, month, metric, hide, lang). English and Arabic (RTL).

const BLUE = 'var(--a-chart-blue)'
const LIGHT = 'var(--a-bar)' // the other bars: light blue (box style B2, chartStyle C.bar)
const METRICS = ['profit', 'revenue', 'orders', 'pieces']
const qToday = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)
// bars grow in once, within the admin motion range (350 ms)

const T = {
  en: {
    title: 'Best periods', sub: 'In which month, quarter, week and day you sold the most and made the most profit.',
    how: 'How this is calculated', views: { year: 'Year', month: 'Month', all: 'All time' },
    metrics: { profit: 'Profit', revenue: 'Revenue', orders: 'Orders', pieces: 'Pieces sold' },
    unit: { profit: 'profit', revenue: 'revenue', orders: 'orders', pieces: 'pieces' },
    one: { orders: 'order', pieces: 'piece' },
    hide: 'Hide periods in progress from "Best"', export: 'Export to Excel', retry: 'Retry', loading: 'Loading…',
    empty: 'No delivered orders in this period yet', emptyHint: 'Delivered orders count on the day they were delivered (Qatar time).',
    prevYear: 'Previous year', nextYear: 'Next year', prevMonth: 'Previous month', nextMonth: 'Next month', year: 'Year', month: 'Month',
    cards: {
      bestMonth: 'Best month', bestQuarter: 'Best quarter', weakestMonth: 'Weakest month', averageMonth: 'Average month',
      bestWeek: 'Best week', bestDay: 'Best day', weakestWeek: 'Weakest week', bestWeekday: 'Best weekday', bestYear: 'Best year',
      bestMonthEver: 'Best month ever', bestQuarterEver: 'Best quarter ever', bestWeekEver: 'Best week ever', bestDayEver: 'Best day ever',
    },
    notEnough: 'Not enough finished periods yet', tie: (x, n) => `tie with ${x}${n > 1 ? ` and ${n - 1} more` : ''}`,
    vs: (x) => `vs ${x}`, na: 'n/a', partial: 'partial', inProgress: 'in progress', months: (n) => `over ${n} month${n === 1 ? '' : 's'}`,
    days: (n) => `${n} day${n === 1 ? '' : 's'} in the month`, avgPrev: (y) => `the average month of ${y}`,
    charts: { months: 'By month', quarters: 'By quarter', weeks: 'By week (Sunday to Saturday)', days: 'By day of the month', weekdays: 'By weekday', line: 'Monthly', years: 'By year' },
    table: { rank: 'Rank', month: 'Month', week: 'Week', best: 'Best' },
    best: 'Best', sortBy: 'Sort by', lang: 'Language',
    formula: 'Profit = delivered revenue − base cost of stock bought in the period (unit cost × units purchased, on the purchase date) − delivery costs (Settings) − ad spend dated in the period. The same profit as Reports, cut by day. Orders count on their delivered date (Qatar time); returned, failed, cancelled and pending orders are not counted.',
  },
  ar: {
    title: 'أفضل الفترات', sub: 'في أي شهر وربع وأسبوع ويوم بعت أكثر وحققت أعلى ربح.',
    how: 'كيف يتم الحساب', views: { year: 'السنة', month: 'الشهر', all: 'كل الفترات' },
    metrics: { profit: 'الربح', revenue: 'الإيرادات', orders: 'الطلبات', pieces: 'القطع المباعة' },
    unit: { profit: 'ربح', revenue: 'إيرادات', orders: 'طلبات', pieces: 'قطع' },
    one: { orders: 'طلب', pieces: 'قطعة' },
    hide: 'إخفاء الفترات الجارية من "الأفضل"', export: 'تصدير إلى Excel', retry: 'إعادة المحاولة', loading: 'جارٍ التحميل…',
    empty: 'لا توجد طلبات مُسلَّمة في هذه الفترة بعد', emptyHint: 'تُحسب الطلبات المُسلَّمة في يوم تسليمها (بتوقيت قطر).',
    prevYear: 'السنة السابقة', nextYear: 'السنة التالية', prevMonth: 'الشهر السابق', nextMonth: 'الشهر التالي', year: 'السنة', month: 'الشهر',
    cards: {
      bestMonth: 'أفضل شهر', bestQuarter: 'أفضل ربع', weakestMonth: 'أضعف شهر', averageMonth: 'متوسط الشهر',
      bestWeek: 'أفضل أسبوع', bestDay: 'أفضل يوم', weakestWeek: 'أضعف أسبوع', bestWeekday: 'أفضل يوم في الأسبوع', bestYear: 'أفضل سنة',
      bestMonthEver: 'أفضل شهر على الإطلاق', bestQuarterEver: 'أفضل ربع على الإطلاق', bestWeekEver: 'أفضل أسبوع على الإطلاق', bestDayEver: 'أفضل يوم على الإطلاق',
    },
    notEnough: 'لا توجد فترات منتهية كافية بعد', tie: (x, n) => `تعادل مع ${x}${n > 1 ? ` و${n - 1} أخرى` : ''}`,
    vs: (x) => `مقارنة بـ ${x}`, na: 'غير متاح', partial: 'جزئي', inProgress: 'جارٍ', months: (n) => `على مدى ${n} شهر`,
    days: (n) => `${n} أيام في الشهر`, avgPrev: (y) => `متوسط شهر ${y}`,
    charts: { months: 'حسب الشهر', quarters: 'حسب الربع', weeks: 'حسب الأسبوع (من الأحد إلى السبت)', days: 'حسب يوم الشهر', weekdays: 'حسب يوم الأسبوع', line: 'شهريًا', years: 'حسب السنة' },
    table: { rank: 'الترتيب', month: 'الشهر', week: 'الأسبوع', best: 'الأفضل' },
    best: 'الأفضل', sortBy: 'ترتيب حسب', lang: 'اللغة',
    formula: 'الربح = إيرادات الطلبات المُسلَّمة − التكلفة الأساسية للمخزون المشترى في الفترة (تكلفة القطعة × القطع المشتراة، بتاريخ الشراء) − تكاليف التوصيل (الإعدادات) − الإنفاق الإعلاني المؤرخ في الفترة. نفس ربح صفحة التقارير مقسّمًا حسب اليوم. تُحسب الطلبات بتاريخ تسليمها (بتوقيت قطر)؛ المرتجعة والفاشلة والملغاة والمعلّقة لا تُحسب.',
  },
}
const parts = (k) => k.split('-').map(Number)

// numbers: the admin's Latin digits in both languages; money: thousands separators, at most 2 decimals; minus sign
function fmt(metric, v, lang) {
  const n = Number(v) || 0
  if (metric === 'orders' || metric === 'pieces') return n.toLocaleString('en-US')
  return fmtMoney(n, lang)
}
// "1 order", "5 orders"
const unitOf = (t, metric, v) => (Number(v) === 1 && t.one[metric] ? t.one[metric] : t.unit[metric])
const pctTxt = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}%`

// the name of a period in the page language (the server's English labels are for the Excel file)
function nameOf(kind, p, lang, withYear = true) {
  if (!p) return ''
  const [y1, m1, d1] = parts(p.from)
  const [y2, m2, d2] = parts(p.to)
  const yr = (y) => (withYear ? ` ${y}` : '')
  if (kind === 'month') return `${MONTHS[lang][m1 - 1]}${yr(y1)}`
  if (kind === 'year') return String(y1)
  if (kind === 'quarter') {
    const q = Math.floor((m1 - 1) / 3) + 1
    const range = `${short(lang, q * 3 - 2)}-${short(lang, q * 3)}`
    return lang === 'ar' ? `الربع ${q} (${range})${yr(y1)}` : `Q${q} (${range})${yr(y1)}`
  }
  if (kind === 'day') return lang === 'ar' ? `${WEEKDAYS.ar[new Date(`${p.from}T00:00:00Z`).getUTCDay()]} ${d1} ${MONTHS.ar[m1 - 1]}${yr(y1)}` : `${WEEKDAYS.en[new Date(`${p.from}T00:00:00Z`).getUTCDay()].slice(0, 3)} ${short('en', m1)} ${d1}${yr(y1)}`
  // a week: "Dec 14-20", "Nov 30-Dec 5"
  if (lang === 'ar') return m1 === m2 ? `${d1}-${d2} ${MONTHS.ar[m1 - 1]}${yr(y2)}` : `${d1} ${MONTHS.ar[m1 - 1]} - ${d2} ${MONTHS.ar[m2 - 1]}${yr(y2)}`
  return m1 === m2 ? `${short('en', m1)} ${d1}-${d2}${y1 !== y2 || withYear ? ` ${y2}` : ''}` : `${short('en', m1)} ${d1}-${short('en', m2)} ${d2}${withYear ? ` ${y2}` : ''}`
}
const axisName = (kind, p, lang) => (kind === 'month' ? short(lang, parts(p.from)[1]) : kind === 'quarter' ? `${lang === 'ar' ? 'ر' : 'Q'}${Math.floor((parts(p.from)[1] - 1) / 3) + 1}` : kind === 'day' ? String(parts(p.from)[2]) : kind === 'weekday' ? WEEKDAYS[lang][p.weekday].slice(0, lang === 'ar' ? 10 : 3) : kind === 'year' ? String(parts(p.from)[0]) : kind === 'week' ? (p.from === p.to ? String(parts(p.from)[2]) : `${parts(p.from)[2]}-${parts(p.to)[2]}`) : nameOf(kind, p, lang, false)) // weeks: the days only (the month is in the title and the tooltip)

// ---------- the URL is the page state ----------
function useSelection() {
  const [sp, setSp] = useSearchParams()
  const today = qToday()
  const view = ['year', 'month', 'all'].includes(sp.get('view')) ? sp.get('view') : 'year'
  const year = /^\d{4}$/.test(sp.get('year') || '') ? Number(sp.get('year')) : Number(today.slice(0, 4))
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.get('month') || '') ? sp.get('month') : today.slice(0, 7)
  const metric = METRICS.includes(sp.get('metric')) ? sp.get('metric') : 'profit'
  const hide = sp.get('hide') !== '0'
  const lang = sp.get('lang') === 'ar' ? 'ar' : 'en'
  const set = useCallback((patch) => setSp((prev) => {
    const n = new URLSearchParams(prev)
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined) n.delete(k); else n.set(k, String(v)) }
    return n
  }, { replace: true }), [setSp])
  const query = view === 'year' ? `view=year&year=${year}` : view === 'month' ? `view=month&month=${month}` : 'view=all'
  return { view, year, month, metric, hide, lang, set, query, today }
}

// ---------- small parts ----------
function Change({ v, label, t }) {
  if (v === null || v === undefined) return <p className="mt-1 text-xs text-gray-500">{label ? `${t.na} · ${t.vs(label)}` : ''}</p>
  const Icon = v > 0 ? ArrowUpRight : v < 0 ? ArrowDownRight : Minus
  return (
    <p className={`mt-1 flex flex-wrap items-center gap-1 text-xs font-semibold ${v > 0 ? 'text-a-mint-text' : v < 0 ? 'text-red-700' : 'text-gray-600'}`} data-bp-change={v > 0 ? 'up' : v < 0 ? 'down' : 'same'}>
      <Icon size={14} aria-hidden="true" className="rtl:-scale-x-100" /><span dir="ltr">{pctTxt(v)}</span><span className="font-normal text-gray-500">{t.vs(label)}</span>
    </p>
  )
}

function Highlight({ title, h, kind, metric, lang, t, avgYear, hero = false }) {
  const box = hero ? 'nx-card nx-card-hero' : 'nx-card'
  const other = metric === 'orders' ? 'revenue' : 'orders'
  if (!h) {
    return (
      <div className={box} data-bp-card={title}>
        <div className="text-xs font-medium text-gray-500">{title}</div>
        <p className="mt-2 text-sm text-gray-500">{t.notEnough}</p>
      </div>
    )
  }
  const p = h.period
  const isAvg = kind === 'average'
  const name = isAvg ? t.months(p.months) : kind === 'weekday' ? WEEKDAYS[lang][h.weekday] : nameOf(kind, p, lang)
  const prevName = !h.previous ? '' : isAvg ? t.avgPrev(avgYear) : kind === 'weekday' ? `${WEEKDAYS[lang][h.weekday]} · ${MONTHS[lang][parts(h.previous.from)[1] - 1]}` : nameOf(kind, h.previous, lang)
  return (
    <div className={box} data-bp-card={title}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-medium text-gray-500">{title}</div>
        {(p.partial || p.status === 'current') && <span className={`rounded-full px-2 py-0.5 text-[11px] ${hero ? 'bg-white/20 text-white' : 'bg-a-inset text-gray-600'}`}>{p.status === 'current' ? t.inProgress : t.partial}</span>}
      </div>
      <div className="mt-1 truncate text-base font-semibold" title={name}>{name}</div>
      <div className={`text-2xl font-extrabold ${h.value < 0 ? 'text-red-700' : ''}`} data-bp-value={h.value}>
        {fmt(metric, h.value, lang)} <span className="text-sm font-medium text-gray-500">{unitOf(t, metric, h.value)}</span>
      </div>
      <div className="text-xs text-gray-600">{isAvg || kind === 'weekday' ? '' : `${fmt(other, p[other], lang)} ${unitOf(t, other, p[other])}`}{kind === 'weekday' ? t.days(h.days) : ''}</div>
      {h.ties?.length > 0 && <p className="mt-0.5 text-xs text-gray-500" data-bp-tie>{t.tie(kind === 'weekday' ? WEEKDAYS[lang][h.ties[0].weekday] : nameOf(kind, h.ties[0], lang, false), h.ties.length)}</p>}
      <Change v={h.change} label={prevName} t={t} />
    </div>
  )
}

function CardsSkeleton({ n = 4 }) {
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: n }, (_, i) => <div key={i} className="nx-a-skel h-36 rounded-2xl" />)}</div>
}

function TipBox({ active, payload, kind, lang, t }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div className="nx-pop px-3 py-2 text-xs" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="mb-1 font-semibold">{kind === 'weekday' ? WEEKDAYS[lang][p.weekday] : nameOf(kind, p, lang)}{p.status === 'current' ? ` · ${t.inProgress}` : p.partial ? ` · ${t.partial}` : ''}</div>
      {METRICS.map((m) => (
        <div key={m} className="flex justify-between gap-4"><span className="text-gray-600">{t.metrics[m]}</span><b className={p[m] < 0 ? 'text-red-700' : ''}>{fmt(m, p[m], lang)}</b></div>
      ))}
    </div>
  )
}

// a bar chart of periods: the best one solid blue, the others light blue, losses light red, the period in progress
// hatched with "in progress" under its name; periods not started yet are empty bars
function PeriodBars({ title, rows, kind, metric, bestKey, lang, t, height = 'h-56' }) {
  const id = useId().replace(/:/g, '')
  const rtl = lang === 'ar'
  const data = rows.map((p) => ({ ...p, name: axisName(kind, p, lang), v: p.status === 'future' ? 0 : p[metric] }))
  const draw = useFirstDraw(data.length > 0)
  const fill = (p) => (p.status === 'current' ? `url(#h${id})` : p.key === bestKey ? BLUE : p.v < 0 ? 'var(--a-neg-bar)' : LIGHT)
  const money = metric === 'profit' || metric === 'revenue'
  const hasCurrent = data.some((p) => p.status === 'current')
  // Arabic month names are long: slanted, so 12 of them fit on a phone
  const slant = rtl && (kind === 'month' || kind === 'weekday')
  // the axis name, and "in progress" on a second line under the period that is not finished
  const tick = ({ x, y, payload, index }) => {
    const p = data[payload?.index ?? index]
    return (
      <g transform={`translate(${x},${y})`}>
        {slant
          ? <text dy={10} transform="rotate(-40)" textAnchor="end" fontSize={10} fill={C.axis}>{payload.value}{p?.status === 'current' ? ` · ${t.inProgress}` : ''}</text>
          : <text dy={12} textAnchor="middle" fontSize={11} fill={C.axis}>{payload.value}</text>}
        {!slant && p?.status === 'current' && <text dy={25} textAnchor="middle" fontSize={9} fill="var(--a-blue-strong)" data-bp-in-progress>{t.inProgress}</text>}
      </g>
    )
  }
  return (
    <section className="nx-card min-w-0" data-bp-chart={kind}>
      <h2 className="mb-2 font-semibold">{title} <span className="text-xs font-normal text-gray-500">· {t.metrics[metric]}</span></h2>
      <div className={height} dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 10, right: 6, left: slant ? 48 : 0, bottom: 0 }}>
            <defs>
              <pattern id={`h${id}`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="var(--a-blue-soft-3)" /><line x1="0" y1="0" x2="0" y2="6" stroke={BLUE} strokeWidth="2" strokeOpacity="0.55" />
              </pattern>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="name" {...axisProps} tick={tick} height={slant ? 58 : hasCurrent ? 34 : 24} reversed={rtl} interval={kind === 'day' ? 'preserveStartEnd' : 0} minTickGap={4} />
            <YAxis {...axisProps} axisLine={false} orientation={rtl ? 'right' : 'left'} width={money ? 46 : 32} tickFormatter={compact} allowDecimals={!['orders', 'pieces'].includes(metric)} />
            <ReferenceLine y={0} stroke="var(--a-faint)" />
            <Tooltip content={<TipBox kind={kind} lang={lang} t={t} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
            <Bar dataKey="v" name={t.metrics[metric]} maxBarSize={kind === 'day' ? 14 : 40} radius={[3, 3, 0, 0]} {...draw}>
              {data.map((p) => <Cell key={p.key} fill={fill(p)} stroke={p.status === 'current' ? BLUE : undefined} strokeOpacity={0.5} data-best={p.key === bestKey || undefined} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}

// the table: four metrics, a rank (by the chosen metric, finished periods), "Best" on the best value of each column
function PeriodTable({ rows, kind, metric, lang, t, hide, first }) {
  const [sort, setSort] = useState({ key: 'from', dir: 1 })
  const ok = (p) => p.status !== 'future' && (!first || p.to >= first) && !(hide && p.status === 'current')
  const elig = rows.filter(ok)
  const rankOf = new Map([...elig].sort((a, b) => b[metric] - a[metric]).map((p, i) => [p.key, i + 1]))
  const bestOf = Object.fromEntries(METRICS.map((m) => [m, elig.length ? Math.max(...elig.map((p) => p[m])) : null]))
  const sorted = [...rows].sort((a, b) => (sort.key === 'from' ? a.from.localeCompare(b.from) : sort.key === 'rank' ? (rankOf.get(a.key) ?? 999) - (rankOf.get(b.key) ?? 999) : a[sort.key] - b[sort.key]) * sort.dir)
  const th = (key, label, end = true) => (
    <th key={key} className={`py-2 ${end ? 'text-end' : 'text-start'}`} aria-sort={sort.key === key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="min-h-11 font-medium hover:text-ink" onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === 'from' || key === 'rank' ? 1 : -1 }))}>{label}{sort.key === key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button>
    </th>
  )
  return (
    <section className="nx-card" data-bp-table={kind}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <thead><tr className="border-b text-xs text-gray-500">{th('rank', t.table.rank, false)}{th('from', kind === 'month' ? t.table.month : t.table.week, false)}{METRICS.map((m) => th(m, t.metrics[m]))}</tr></thead>
          <tbody className="nx-a-rows divide-y">
            {sorted.map((p) => (
              <tr key={p.key} className={p.status === 'future' ? 'text-gray-400' : ''}>
                <td className="py-2">{rankOf.get(p.key) ?? '–'}</td>
                <td className="py-2 font-medium">{nameOf(kind, p, lang, false)}{p.status === 'current' && <span className="ms-1 text-[11px] text-gray-500">({t.inProgress})</span>}{p.partial && p.status !== 'current' && <span className="ms-1 text-[11px] text-gray-500">({t.partial})</span>}</td>
                {METRICS.map((m) => (
                  <td key={m} className={`text-end ${p[m] < 0 ? 'text-red-700' : ''}`}>
                    {fmt(m, p[m], lang)}
                    {ok(p) && bestOf[m] !== null && p[m] === bestOf[m] && (bestOf[m] !== 0) && <span className="ms-1 rounded bg-a-mint-soft px-1.5 py-0.5 text-[10px] font-semibold text-a-mint-text" data-bp-best={m}>{t.table.best}</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// ---------- the page ----------
export default function BestPeriods() {
  const s = useSelection()
  const t = T[s.lang]
  const rtl = s.lang === 'ar'
  const [state, setState] = useState({ data: null, error: '', forQuery: '' })
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let cancelled = false
    api(`/reports/best-periods?${s.query}`)
      .then((data) => { if (!cancelled) setState({ data, error: '', forQuery: s.query }) })
      .catch((e) => { if (!cancelled) setState({ data: null, error: e.message || 'Error', forQuery: s.query }) })
    return () => { cancelled = true }
  }, [s.query, tick])
  // numbers change after an order change you make (the same event the other screens listen to)
  useEffect(() => {
    const again = () => setTick((n) => n + 1)
    window.addEventListener('nx:numbers-changed', again)
    return () => window.removeEventListener('nx:numbers-changed', again)
  }, [])

  const ready = state.forQuery === s.query && state.data
  const d = ready ? state.data : null
  const failed = state.forQuery === s.query && state.error
  const H = d?.highlights?.[s.metric]?.[s.hide ? 'hide' : 'show'] || {}
  const firstYear = Number((d?.first || s.today).slice(0, 4))
  const thisYear = Number(s.today.slice(0, 4))
  const years = useMemo(() => { const out = []; for (let y = thisYear; y >= Math.min(firstYear, s.year, thisYear); y--) out.push(y); return out }, [firstYear, thisYear, s.year])
  const shiftMonth = (n) => { const [y, m] = parts(`${s.month}-01`); const dt = new Date(Date.UTC(y, m - 1 + n, 1)); s.set({ month: dt.toISOString().slice(0, 7) }) }
  const file = `best-periods-${s.view}${s.view === 'year' ? `-${s.year}` : s.view === 'month' ? `-${s.month}` : ''}.xlsx`

  const exportXlsx = async () => {
    setBusy(true); setMsg('')
    try { await downloadFile(`/reports/best-periods.xlsx?${s.query}`, file) } catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  const seg = (on) => `min-h-11 rounded-full px-3.5 text-sm font-medium ${on ? 'bg-accent text-white' : 'text-gray-700 hover:bg-a-chip'}`

  return (
    <div className="space-y-4" dir={rtl ? 'rtl' : 'ltr'} lang={s.lang} data-best-periods>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{t.title}</h1>
          <p className="text-sm text-gray-500">{t.sub}</p>
          <p className="mt-1 flex items-start gap-1.5 text-xs text-gray-500" data-bp-how>
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span><b className="font-semibold">{t.how}:</b> {t.formula}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border p-0.5" role="group" aria-label={t.lang}>
            {[['en', 'EN'], ['ar', 'عربي']].map(([k, label]) => <button key={k} type="button" aria-pressed={s.lang === k} onClick={() => s.set({ lang: k === 'en' ? null : k })} className={`min-h-11 min-w-11 rounded-full px-3 text-sm ${s.lang === k ? 'bg-ink text-white' : 'text-gray-600 hover:bg-a-chip'}`}>{label}</button>)}
          </div>
          <button type="button" onClick={exportXlsx} disabled={busy || !ready} className={`${btn.dark} min-h-11`} data-bp-export><Download size={15} aria-hidden="true" /> {t.export}</button>
        </div>
      </div>
      {msg && <p className="text-sm text-red-600">{msg}</p>}

      {/* view tabs, period picker, metric, hide switch */}
      <div className="nx-card flex flex-col gap-2 p-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <GlideTabs items={['year', 'month', 'all'].map((v) => ({ key: v, label: t.views[v], attrs: { 'data-bp-view': v } }))} value={s.view} onChange={(v) => s.set({ view: v })} idBase="nx-bp" label={t.title} wrap={false} />
          {s.view === 'year' && (
            <div className="flex items-center gap-1">
              <button type="button" className="grid h-11 w-11 place-items-center rounded-full hover:bg-a-chip" aria-label={t.prevYear} onClick={() => s.set({ year: s.year - 1 })} disabled={s.year <= 2000}>{rtl ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}</button>
              <select aria-label={t.year} className="min-h-11 rounded-lg border bg-a-card px-2 text-sm" value={s.year} onChange={(e) => s.set({ year: e.target.value })} data-bp-year>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <button type="button" className="grid h-11 w-11 place-items-center rounded-full hover:bg-a-chip disabled:opacity-30" aria-label={t.nextYear} onClick={() => s.set({ year: s.year + 1 })} disabled={s.year >= thisYear}>{rtl ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}</button>
            </div>
          )}
          {s.view === 'month' && (
            <div className="flex items-center gap-1">
              <button type="button" className="grid h-11 w-11 place-items-center rounded-full hover:bg-a-chip" aria-label={t.prevMonth} onClick={() => shiftMonth(-1)}>{rtl ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}</button>
              <input type="month" aria-label={t.month} className="min-h-11 rounded-lg border bg-a-card px-2 text-sm" value={s.month} max={s.today.slice(0, 7)} onChange={(e) => e.target.value && s.set({ month: e.target.value })} data-bp-month />
              <button type="button" className="grid h-11 w-11 place-items-center rounded-full hover:bg-a-chip disabled:opacity-30" aria-label={t.nextMonth} onClick={() => shiftMonth(1)} disabled={s.month >= s.today.slice(0, 7)}>{rtl ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}</button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-full bg-a-chip p-0.5" role="group" aria-label={t.sortBy}>
            {METRICS.map((m) => <button key={m} type="button" aria-pressed={s.metric === m} onClick={() => s.set({ metric: m === 'profit' ? null : m })} className={seg(s.metric === m)} data-bp-metric={m}>{t.metrics[m]}</button>)}
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 px-2 text-sm text-gray-700">
            <input type="checkbox" className="h-4 w-4 accent-a-blue" checked={s.hide} onChange={(e) => s.set({ hide: e.target.checked ? null : '0' })} data-bp-hide />
            {t.hide}
          </label>
        </div>
      </div>

      {failed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert" data-bp-error>
          <span>{state.error}</span>
          <button type="button" className={`${btn.ghost} min-h-11`} onClick={() => setTick((n) => n + 1)}><RotateCcw size={15} aria-hidden="true" /> {t.retry}</button>
        </div>
      )}
      {!ready && !failed && (
        <div className="space-y-4" aria-busy="true" aria-label={t.loading}>
          <CardsSkeleton n={s.view === 'all' ? 5 : 4} />
          <div className="grid gap-4 lg:grid-cols-2"><ChartSkeleton height="h-56" /><ChartSkeleton height="h-56" /></div>
        </div>
      )}

      {ready && d.empty && (
        <div className="nx-card p-8 text-center" data-bp-empty>
          <p className="font-semibold">{t.empty}</p>
          <p className="mt-1 text-sm text-gray-500">{t.emptyHint}</p>
        </div>
      )}

      <TabFade k={s.view} id="nx-bp-panel" role="tabpanel" aria-labelledby={`nx-bp-tab-${s.view}`} className="flex min-w-0 flex-col gap-4">
      {ready && !d.empty && s.view === 'year' && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Highlight title={t.cards.bestMonth} h={H.bestMonth} kind="month" metric={s.metric} lang={s.lang} t={t} hero />
            <Highlight title={t.cards.bestQuarter} h={H.bestQuarter} kind="quarter" metric={s.metric} lang={s.lang} t={t} />
            <Highlight title={t.cards.weakestMonth} h={H.weakestMonth} kind="month" metric={s.metric} lang={s.lang} t={t} />
            <Highlight title={t.cards.averageMonth} h={H.averageMonth} kind="average" metric={s.metric} lang={s.lang} t={t} avgYear={d.year - 1} />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="min-w-0 lg:col-span-2"><PeriodBars title={t.charts.months} rows={d.periods.months} kind="month" metric={s.metric} bestKey={H.bestMonth?.period?.key} lang={s.lang} t={t} /></div>
            <PeriodBars title={t.charts.quarters} rows={d.periods.quarters} kind="quarter" metric={s.metric} bestKey={H.bestQuarter?.period?.key} lang={s.lang} t={t} />
          </div>
          <PeriodTable rows={d.periods.months} kind="month" metric={s.metric} lang={s.lang} t={t} hide={s.hide} first={d.first} />
        </>
      )}

      {ready && !d.empty && s.view === 'month' && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Highlight title={t.cards.bestWeek} h={H.bestWeek} kind="week" metric={s.metric} lang={s.lang} t={t} hero />
            <Highlight title={t.cards.bestDay} h={H.bestDay} kind="day" metric={s.metric} lang={s.lang} t={t} />
            <Highlight title={t.cards.weakestWeek} h={H.weakestWeek} kind="week" metric={s.metric} lang={s.lang} t={t} />
            <Highlight title={t.cards.bestWeekday} h={H.bestWeekday} kind="weekday" metric={s.metric} lang={s.lang} t={t} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <PeriodBars title={t.charts.weeks} rows={d.periods.weeks} kind="week" metric={s.metric} bestKey={H.bestWeek?.period?.key} lang={s.lang} t={t} />
            <PeriodBars title={t.charts.weekdays} rows={d.periods.weekdays[s.hide ? 'hide' : 'show'].map((w) => ({ ...w, from: d.range.from, to: d.range.to, status: 'past' }))} kind="weekday" metric={s.metric} bestKey={H.bestWeekday ? String(H.bestWeekday.weekday) : null} lang={s.lang} t={t} />
          </div>
          <PeriodBars title={t.charts.days} rows={d.periods.days} kind="day" metric={s.metric} bestKey={H.bestDay?.period?.key} lang={s.lang} t={t} />
          <PeriodTable rows={d.periods.weeks} kind="week" metric={s.metric} lang={s.lang} t={t} hide={s.hide} first={d.first} />
        </>
      )}

      {ready && !d.empty && s.view === 'all' && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Highlight title={t.cards.bestYear} h={H.bestYear} kind="year" metric={s.metric} lang={s.lang} t={t} hero />
            <Highlight title={t.cards.bestMonthEver} h={H.bestMonth} kind="month" metric={s.metric} lang={s.lang} t={t} />
            <Highlight title={t.cards.bestQuarterEver} h={H.bestQuarter} kind="quarter" metric={s.metric} lang={s.lang} t={t} />
            <Highlight title={t.cards.bestWeekEver} h={H.bestWeek} kind="week" metric={s.metric} lang={s.lang} t={t} />
            <Highlight title={t.cards.bestDayEver} h={H.bestDay} kind="day" metric={s.metric} lang={s.lang} t={t} />
          </div>
          <MonthlyLine rows={d.periods.months} metric={s.metric} lang={s.lang} t={t} />
          <PeriodBars title={t.charts.years} rows={d.periods.years} kind="year" metric={s.metric} bestKey={H.bestYear?.period?.key} lang={s.lang} t={t} />
        </>
      )}
      </TabFade>
    </div>
  )
}

// all time: the chosen metric (default profit) of every month across all years, one line
function MonthlyLine({ rows, metric, lang, t }) {
  const rtl = lang === 'ar'
  const data = rows.filter((p) => p.status !== 'future').map((p) => ({ ...p, name: `${short(lang, parts(p.from)[1])} ${String(parts(p.from)[0]).slice(2)}`, v: p[metric] }))
  const draw = useFirstDraw(data.length > 0)
  return (
    <section className="nx-card min-w-0" data-bp-chart="line">
      <h2 className="mb-2 font-semibold">{t.charts.line} <span className="text-xs font-normal text-gray-500">· {t.metrics[metric]}</span></h2>
      <div className="h-60" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="name" {...axisProps} reversed={rtl} interval="preserveStartEnd" minTickGap={16} />
            <YAxis {...axisProps} axisLine={false} orientation={rtl ? 'right' : 'left'} width={46} tickFormatter={compact} />
            <ReferenceLine y={0} stroke="var(--a-faint)" />
            <Tooltip content={<TipBox kind="month" lang={lang} t={t} />} />
            <Line type="monotone" dataKey="v" name={t.metrics[metric]} stroke={BLUE} strokeWidth={2.5} dot={data.length < 40 ? { r: 3, fill: BLUE } : false} {...draw} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
