import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Info, Target, X } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../lib/api'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { axisProps } from '../chartStyle'
import { DUR, EASE, T as MT, useFirstDraw } from '../lib/motion'
import { toast } from '../lib/toast'
import GlideTabs, { TabFade } from './GlideTabs'
import CountUp from './CountUp'
import { MONTHS, fmtMoney, shortMoney, shortMonth } from '../lib/periodText'
import { btn } from './listStyles'
import { useAdminLang } from '../lib/adminLang'
import { useMedia } from '../../lib/useMedia'
import { setGoalSet } from '../lib/widgets'

// DASHBOARD GOAL (Part 2): "This month" and "This year". The server does the counting (GET /goals: delivered orders by
// Qatar day, the Best periods profit) and the alert flags; this card shows it and sets the goal.
// Bars = the running total (cumulative) up to each day / month; future days are faint empty bars; a dotted line at the
// goal; a bar that passed the line turns mint (the colour for good news only).
// Average rule: today (this month) is not counted in the average until it ends (the server's rules text).

const BLUE = '#2563EB'
const MINT = '#10B981'
const FUTURE = '#E7EDF8'
const LOSS = '#FCA5A5'
// the goal label: a white pill just outside the plot at the end of the dotted line (the right edge; the left one in
// Arabic), its bottom on the line, so it can never cover a bar or the axis numbers
const PILL_W = 64
function GoalPill({ viewBox, text, rtl }) {
  if (!viewBox) return null
  const x = rtl ? viewBox.x - PILL_W - 2 : viewBox.x + viewBox.width + 2
  const y = viewBox.y - 19
  return (
    <g data-goal-label>
      <rect x={x} y={y} width={PILL_W} height={18} rx={9} fill="#FFFFFF" stroke="#BFD3FB" />
      <text x={x + PILL_W / 2} y={y + 9} dy="0.35em" textAnchor="middle" fill="#1D4ED8" fontSize={10.5} fontWeight={600} direction="ltr">{text}</text>
    </g>
  )
}
// "Goal reached" is announced once per goal version in this tab (a toast and the ring around the tick)
const celebrated = new Set()

const T = {
  en: {
    title: 'Goal', month: 'This month', year: 'This year', set: 'Set goal', edit: 'Edit goal', of: (p) => `${p}% of goal`,
    ofYear: (p) => `${p}% of yearly goal`, metric: { revenue: 'Revenue', profit: 'Profit' },
    soFar: { revenue: 'delivered revenue so far', profit: 'profit so far' },
    emptyMonth: 'Set your goal for this month', emptyYear: 'Set your goal for this year',
    emptyHint: 'Revenue counts delivered orders only, on the day they were delivered (Qatar time).',
    useLast: (a, p) => `Use last ${p === 'month' ? "month's" : "year's"} goal: ${a}`,
    goalLine: (a) => `Goal ${a}`,
    avgDay: 'Average per day', avgMonth: 'Average per month', needDay: 'Needed per day', needMonth: 'Needed per month', forecast: 'Forecast',
    avgTipDay: 'Today is not included until it ends: total of the full days ÷ number of full days.',
    avgTipMonth: 'This month is not included until it ends: total of the full months ÷ number of full months.',
    needTipDay: 'What is left of the goal ÷ the days left, today included.', needTipMonth: 'What is left of the goal ÷ the months left, this month included.',
    fcTip: 'The day the goal is reached if every day from now is like the average day.', fcTipMonth: 'The month the goal is reached if every month from now is like the average month.',
    reached: 'Reached', day: (n) => `Day ${n}`, reachedDay: (n) => `Reached on day ${n}`, reachedMonth: (m) => `Reached in ${m}`,
    afterEnd: 'After month end', afterYear: 'After the year ends', addSales: 'Add sales', wait: 'After the first full day', waitMonth: 'After January ends',
    bannerDay: (n) => `Goal reached on day ${n}`, bannerMonth: (m) => `Yearly goal reached in ${m}`, close: 'Close',
    pace: (x, y) => `At this pace you will reach ${x}. You need ${y} per day.`,
    tipDay: 'That day', tipCum: 'Total so far', tipFuture: 'Not yet', months: 'Each month on its own',
    dialogTitle: { month: 'Goal for this month', year: 'Goal for this year' }, amount: 'Amount (QAR)', save: 'Save goal', cancel: 'Cancel', remove: 'Remove goal',
    alerts: 'Alerts', push: 'Phone push', pushHint: 'Only on devices with admin notifications on. Off by default.',
    errAmount: 'Enter a number above 0.', errMax: 'At most QAR 10,000,000.', retry: 'Retry', loadError: 'Could not load the goal.',
    rule: 'Profit = delivered revenue − base cost of stock bought in the period (unit cost × units purchased, on the purchase date) − delivery costs − ad spend (the same as Reports and Best periods).',
    goalTxt: (a) => `Goal ${a}`, loading: 'Loading the goal',
  },
  ar: {
    // the number + % kept together left-to-right inside the Arabic sentence (isolate marks)
    title: 'الهدف', month: 'هذا الشهر', year: 'هذه السنة', set: 'تحديد الهدف', edit: 'تعديل الهدف', of: (p) => `\u2066${p}%\u2069 من الهدف`,
    ofYear: (p) => `\u2066${p}%\u2069 من الهدف السنوي`, metric: { revenue: 'الإيرادات', profit: 'الربح' },
    soFar: { revenue: 'إيرادات الطلبات المُسلَّمة حتى الآن', profit: 'الربح حتى الآن' },
    emptyMonth: 'حدّد هدفك لهذا الشهر', emptyYear: 'حدّد هدفك لهذه السنة',
    emptyHint: 'تُحسب الإيرادات من الطلبات المُسلَّمة فقط، في يوم تسليمها (بتوقيت قطر).',
    useLast: (a, p) => `استخدم هدف ${p === 'month' ? 'الشهر' : 'السنة'} الماضي: ${a}`,
    goalLine: (a) => `${a} الهدف`, // drawn left-to-right on the chart: read from the right as "الهدف 1.8k"
    avgDay: 'المتوسط اليومي', avgMonth: 'المتوسط الشهري', needDay: 'المطلوب يوميًا', needMonth: 'المطلوب شهريًا', forecast: 'التوقع',
    avgTipDay: 'اليوم لا يُحسب حتى ينتهي: مجموع الأيام الكاملة ÷ عددها.',
    avgTipMonth: 'هذا الشهر لا يُحسب حتى ينتهي: مجموع الأشهر الكاملة ÷ عددها.',
    needTipDay: 'المتبقي من الهدف ÷ الأيام المتبقية، مع اليوم.', needTipMonth: 'المتبقي من الهدف ÷ الأشهر المتبقية، مع هذا الشهر.',
    fcTip: 'اليوم الذي يتحقق فيه الهدف إذا كان كل يوم مثل المتوسط.', fcTipMonth: 'الشهر الذي يتحقق فيه الهدف إذا كان كل شهر مثل المتوسط.',
    reached: 'تحقق', day: (n) => `اليوم ${n}`, reachedDay: (n) => `تحقق في اليوم ${n}`, reachedMonth: (m) => `تحقق في ${m}`,
    afterEnd: 'بعد نهاية الشهر', afterYear: 'بعد نهاية السنة', addSales: 'أضف مبيعات', wait: 'بعد أول يوم كامل', waitMonth: 'بعد نهاية يناير',
    bannerDay: (n) => `تحقق الهدف في اليوم ${n}`, bannerMonth: (m) => `تحقق الهدف السنوي في ${m}`, close: 'إغلاق',
    pace: (x, y) => `بهذا المعدل ستصل إلى ${x}. تحتاج ${y} يوميًا.`,
    tipDay: 'ذلك اليوم', tipCum: 'المجموع حتى الآن', tipFuture: 'لم يأتِ بعد', months: 'كل شهر وحده',
    dialogTitle: { month: 'هدف هذا الشهر', year: 'هدف هذه السنة' }, amount: 'المبلغ (ر.ق)', save: 'حفظ الهدف', cancel: 'إلغاء', remove: 'حذف الهدف',
    alerts: 'التنبيهات', push: 'إشعار على الهاتف', pushHint: 'فقط على الأجهزة التي فعّلت إشعارات لوحة التحكم. مطفأ افتراضيًا.',
    errAmount: 'أدخل رقمًا أكبر من 0.', errMax: 'الحد الأقصى 10,000,000 ر.ق.', retry: 'إعادة المحاولة', loadError: 'تعذّر تحميل الهدف.',
    rule: 'الربح = إيرادات الطلبات المُسلَّمة − التكلفة الأساسية للمخزون المشترى في الفترة (تكلفة القطعة × القطع المشتراة، بتاريخ الشراء) − تكاليف التوصيل − الإنفاق الإعلاني (مثل التقارير وأفضل الفترات).',
    goalTxt: (a) => `الهدف ${a}`, loading: 'جارٍ تحميل الهدف',
  },
}

// localStorage, wrapped: it can be missing, full or throw (private mode)
const store = {
  get(k) { try { return localStorage.getItem(k) } catch { return null } },
  set(k, v) { try { localStorage.setItem(k, v) } catch { /* not kept */ } },
}

// ---------- the chart ----------
// tooltip of a bar: the date, that day's (month's) own amount and the running total
function GoalTip({ active, payload, labelOf, lang, t }) { // not "label": recharts passes its own label prop
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div className="nx-pop px-3 py-2 text-xs" dir={lang === 'ar' ? 'rtl' : 'ltr'} data-goal-tip>
      <div className="mb-1 font-semibold">{labelOf(d)}</div>
      {d.future ? <div className="text-gray-500">{t.tipFuture}</div> : (
        <>
          <div className="flex justify-between gap-4"><span className="text-gray-600">{t.tipDay}</span><b>{fmtMoney(d.amount, lang)}</b></div>
          <div className="flex justify-between gap-4"><span className="text-gray-600">{t.tipCum}</span><b>{fmtMoney(d.cum, lang)}</b></div>
        </>
      )}
    </div>
  )
}

function GoalChart({ view, lang, t }) {
  const goal = view.goal.amount
  const rtl = lang === 'ar'
  const isMonth = view.period === 'month'
  // Arabic month names have no short form: on a phone the year axis shows the month numbers (names in the tooltip
  // and in the row under the chart)
  const narrow = useMedia('(max-width: 639px)')
  const numbers = rtl && narrow
  const data = view.slots.map((s) => ({
    ...s,
    name: isMonth || numbers ? String(s.n) : shortMonth(lang, s.n),
    // future: a faint empty bar as tall as the goal line
    v: s.future ? goal : s.cum,
  }))
  const lo = Math.min(0, ...data.filter((d) => !d.future).map((d) => d.cum))
  const hi = Math.max(goal, ...data.filter((d) => !d.future).map((d) => d.cum))
  const fill = (d) => (d.future ? FUTURE : d.cum < 0 ? LOSS : d.cum >= goal ? MINT : BLUE)
  const label = (d) => (isMonth ? `${d.n} ${MONTHS[lang][view.month - 1]} ${view.year}` : `${MONTHS[lang][d.n - 1]} ${view.year}`)
  const draw = useFirstDraw(true)
  return (
    <div className="h-48 sm:h-56 md:h-64" data-goal-chart role="img" aria-label={`${t.goalTxt(fmtMoney(goal, lang))}: ${data.filter((d) => !d.future).map((d) => `${d.name} ${fmtMoney(d.cum, lang)}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 22, right: rtl ? 0 : PILL_W + 4, left: rtl ? PILL_W + 4 : 0, bottom: 0 }} barCategoryGap={isMonth ? 2 : 6}>
          <CartesianGrid stroke="#EEF2FA" vertical={false} />
          <XAxis dataKey="name" {...axisProps} reversed={rtl} interval={isMonth ? 'preserveStartEnd' : 0} minTickGap={isMonth ? 6 : 0}
            angle={!isMonth && rtl && !numbers ? -40 : 0} textAnchor={!isMonth && rtl && !numbers ? 'end' : 'middle'} height={!isMonth && rtl && !numbers ? 52 : 30} />
          <YAxis {...axisProps} axisLine={false} orientation={rtl ? 'right' : 'left'} tickFormatter={shortMoney} width={40} domain={[Math.min(0, lo * 1.1), hi * 1.08]} />
          <Tooltip content={<GoalTip labelOf={label} lang={lang} t={t} />} cursor={{ fill: 'rgba(37,99,235,0.06)' }} />
          {lo < 0 && <ReferenceLine y={0} stroke="#57534E" strokeWidth={1} />}
          <ReferenceLine y={goal} stroke="#1D4ED8" strokeDasharray="2 4" strokeWidth={1.5} ifOverflow="extendDomain"
            className="nx-goal-line" label={<GoalPill text={t.goalLine(shortMoney(goal))} rtl={rtl} />} data-goal-line />
          <Bar dataKey="v" radius={[3, 3, 0, 0]} maxBarSize={isMonth ? 18 : 32} {...draw}>
            {data.map((d) => <Cell key={d.n} fill={fill(d)} data-goal-bar={d.future ? 'future' : d.cum >= goal ? 'passed' : 'below'} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function Stat({ label, value, tip, tone }) {
  return (
    <div className="nx-inset min-w-0 rounded-xl px-3 py-2.5" data-goal-stat>
      <div className="flex items-center gap-1 text-[11px] font-medium text-gray-500">
        <span>{label}</span>
        {tip && <span className="inline-grid cursor-help place-items-center text-gray-400" title={tip}><Info size={12} aria-hidden="true" /><span className="sr-only">: {tip}</span></span>}
      </div>
      <div className={`mt-0.5 truncate text-sm font-bold tabular-nums ${tone === 'good' ? 'text-[#047857]' : tone === 'bad' ? 'text-red-700' : 'text-[#111111]'}`}>{value}</div>
    </div>
  )
}

// ---------- the dialog ----------
function GoalDialog({ period, current, suggestion, lang, t, onClose, onSaved }) {
  // a new goal starts empty (last period's goal is never filled in silently: it has its own one-click button)
  const base = current || { metric: suggestion?.metric || 'revenue', amount: '', alerts: suggestion?.alerts || { t50: true, t80: true, t100: true, push: false } }
  const [metric, setMetric] = useState(base.metric)
  const [amount, setAmount] = useState(base.amount ? String(base.amount) : '')
  const [alerts, setAlerts] = useState({ ...base.alerts })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  const titleId = useId()
  useDialogFocus(box) // the shared dialog keyboard rules: focus inside, Tab stays inside, back to the opener on close
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  const save = async (e) => {
    e.preventDefault()
    const n = Number(String(amount).replace(/,/g, '').trim())
    if (!/^\d+(\.\d+)?$/.test(String(amount).replace(/,/g, '').trim()) || !(n > 0)) return setError(t.errAmount)
    if (n > 10000000) return setError(t.errMax)
    setBusy(true); setError('')
    try {
      await api(`/goals/${period}`, { method: 'PUT', body: { metric, amount: n, alerts } })
      onSaved()
    } catch (err) { setError(err.message || t.errAmount) } finally { setBusy(false) }
  }
  const remove = async () => {
    setBusy(true)
    try { await api(`/goals/${period}`, { method: 'DELETE' }); onSaved() } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const seg = (on) => `min-h-11 flex-1 rounded-lg px-3 text-sm font-semibold ${on ? 'bg-[#2563EB] text-white shadow-[0_2px_6px_rgba(37,99,235,0.3)]' : 'text-[#44403C] hover:bg-white'}`
  return (
    <motion.div className="fixed inset-0 z-[var(--z-modal)] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: DUR.press, ease: EASE }}>
      <motion.form ref={box} role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={save} dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}
        className="nx-modal w-full max-w-md p-5" data-goal-dialog
        initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 16, opacity: 0 }} transition={{ duration: 0.25, ease: EASE }}>
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-lg font-bold">{t.dialogTitle[period]}</h2>
          <button type="button" onClick={onClose} aria-label={t.close} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-gray-100"><X size={18} /></button>
        </div>
        <div className="nx-inset mb-4 flex gap-1 rounded-xl p-1" role="radiogroup" aria-label={t.title}>
          {['revenue', 'profit'].map((m) => (
            <button key={m} type="button" role="radio" aria-checked={metric === m} onClick={() => setMetric(m)} className={seg(metric === m)} data-goal-metric={m}>{t.metric[m]}</button>
          ))}
        </div>
        <label className="block text-sm font-medium" htmlFor={`${titleId}-amount`}>{t.amount}</label>
        <input id={`${titleId}-amount`} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => { setAmount(e.target.value); setError('') }} dir="ltr"
          aria-invalid={!!error} aria-describedby={error ? `${titleId}-err` : undefined}
          className="mt-1 min-h-11 w-full rounded-lg border border-[#E7EAF3] bg-white px-3 text-base tabular-nums outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/30" data-goal-amount />
        {error && <p id={`${titleId}-err`} className="mt-1 text-sm text-red-600" role="alert">{error}</p>}
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">{t.alerts}</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {[['t50', '50%'], ['t80', '80%'], ['t100', '100%'], ['push', t.push]].map(([k, txt]) => (
              <label key={k} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${alerts[k] ? 'border-[#2563EB] bg-[#EFF4FF]' : 'border-[#E7EAF3] bg-white'}`}>
                <input type="checkbox" checked={!!alerts[k]} onChange={(e) => setAlerts((a) => ({ ...a, [k]: e.target.checked }))} className="h-4 w-4 accent-[#2563EB]" data-goal-alert={k} />{txt}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-gray-500">{t.pushHint}</p>
        </fieldset>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="submit" disabled={busy} className={`${btn.primary} min-h-11`} data-goal-save>{t.save}</button>
          <button type="button" onClick={onClose} className={`${btn.ghost} min-h-11`}>{t.cancel}</button>
          {current && <button type="button" onClick={remove} disabled={busy} className={`${btn.danger} ms-auto min-h-11`} data-goal-remove>{t.remove}</button>}
        </div>
      </motion.form>
    </motion.div>
  )
}

// ---------- the card ----------
export default function GoalCard() {
  const lang = useAdminLang()
  const t = T[lang]
  const [tab, setTab] = useState(() => (store.get('nx_goal_tab') === 'year' ? 'year' : 'month'))
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState(false)
  const [, bump] = useState(0) // re-render after a banner is closed
  const tabsId = useId()

  const load = useCallback(() => {
    api('/goals')
      .then((x) => { setD(x); setError(''); setGoalSet(!!(x?.month?.goal || x?.year?.goal)) }) // Customize dashboard: off only when no goal
      .catch((e) => setError(e.message || 'error'))
      // the server may have just raised a goal alert: the bell looks again (and plays the sound once)
      .finally(() => { try { window.dispatchEvent(new Event('nx:alerts-refresh')) } catch { /* old browser */ } })
  }, [])
  useEffect(() => {
    load()
    const id = setInterval(load, 5 * 60 * 1000)
    const again = () => load()
    window.addEventListener('nx:goal-refresh', again)
    return () => { clearInterval(id); window.removeEventListener('nx:goal-refresh', again) }
  }, [load])

  // one click: last period's goal becomes this period's goal (metric, amount and alert switches)
  const [busy, setBusy] = useState(false)
  const applySuggestion = async () => {
    const s = d?.[tab]?.suggestion
    if (!s) return
    setBusy(true)
    try { await api(`/goals/${tab}`, { method: 'PUT', body: { metric: s.metric, amount: s.amount, alerts: s.alerts } }); load() } catch (e) { setError(e.message || 'error') } finally { setBusy(false) }
  }
  const chooseTab = (k) => { setTab(k); store.set('nx_goal_tab', k) }

  const v = d?.[tab]
  const isMonth = tab === 'month'
  const goal = v?.goal
  const st = v?.stats
  const monthName = (n) => MONTHS[lang][n - 1]
  const money = (x) => fmtMoney(x, lang)

  // banner: 100 % reached (an alert that was sent, not a goal lowered below the total); closable, remembered
  const bannerKey = goal ? `nx_goal_banner:${goal.id}:${goal.rev}` : ''
  const showBanner = goal && st?.reached && goal.flags?.[100] && !goal.flags[100].silent && store.get(bannerKey) !== '1'
  // behind pace: on Sundays only (at most once a week), this month's goal, the forecast after the month end; closable
  const paceKey = d ? `nx_goal_pace:${d.today}` : ''
  const showPace = isMonth && goal && d?.weekday === 0 && st?.forecast?.kind === 'after-end' && st.projected !== null && store.get(paceKey) !== '1'
  const close = (k) => { store.set(k, '1'); bump((n) => n + 1) }
  // the first time this tab sees the goal reached (an alert that was sent): one "Goal reached" toast
  const bannerText = showBanner ? (isMonth ? t.bannerDay(st.reachedOn) : t.bannerMonth(monthName(st.reachedOn))) : ''
  useEffect(() => {
    if (!bannerText || celebrated.has(bannerKey)) return
    celebrated.add(bannerKey)
    toast(bannerText, { tone: 'good' })
  }, [bannerText, bannerKey])

  const forecastText = () => {
    const f = st?.forecast
    if (!f) return '—'
    if (f.kind === 'reached') return isMonth ? t.reachedDay(f.n) : t.reachedMonth(monthName(f.n))
    if (f.kind === 'on') return isMonth ? t.day(f.n) : monthName(f.n)
    if (f.kind === 'after-end') return isMonth ? t.afterEnd : t.afterYear
    if (f.kind === 'wait') return isMonth ? t.wait : t.waitMonth
    return t.addSales
  }

  return (
    <section className="nx-card" aria-labelledby={`${tabsId}-title`} dir={lang === 'ar' ? 'rtl' : undefined} lang={lang} data-goal-card data-tab={tab}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id={`${tabsId}-title`} className="flex items-center gap-2 text-base font-semibold"><Target size={18} className="text-[#2563EB]" aria-hidden="true" />{t.title}</h2>
        <GlideTabs items={['month', 'year'].map((k) => ({ key: k, label: t[k], attrs: { 'data-goal-tab': k } }))} value={tab} onChange={chooseTab} idBase={tabsId} label={t.title} wrap={false} />
        {d && goal && <button type="button" onClick={() => setDialog(true)} className={`${btn.ghost} ms-auto min-h-11 sm:min-h-9`} data-goal-set>{t.edit}</button>}
      </div>

      <TabFade k={tab} id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-tab-${tab}`} className="min-w-0">
        {!d && !error && <div className="space-y-3" aria-label={t.loading} aria-busy="true"><div className="nx-a-skel h-9 w-40 rounded-lg" /><div className="nx-a-skel h-1.5 rounded-full" /><div className="nx-a-skel h-48 rounded-xl sm:h-56 md:h-64" /><div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3"><div className="nx-a-skel h-14 rounded-xl" /><div className="nx-a-skel h-14 rounded-xl" /><div className="nx-a-skel h-14 rounded-xl" /></div></div>}
        {error && !d && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-red-700" role="alert">{t.loadError}
            <button type="button" onClick={load} className={`${btn.ghost} min-h-11`}>{t.retry}</button>
          </div>
        )}

        {v && !goal && (
          <div className="nx-inset flex flex-col items-center gap-3 rounded-xl px-4 py-8 text-center" data-goal-empty>
            <Target size={28} className="text-[#2563EB]" aria-hidden="true" />
            <p className="text-base font-semibold">{isMonth ? t.emptyMonth : t.emptyYear}</p>
            <p className="max-w-sm text-xs text-gray-500">{t.emptyHint}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => setDialog(true)} className={`${btn.primary} min-h-11`} data-goal-set>{t.set}</button>
              {v.suggestion && (
                <button type="button" onClick={applySuggestion} disabled={busy} className={`${btn.ghost} min-h-11`} data-goal-suggest>
                  {t.useLast(`${t.metric[v.suggestion.metric]} ${money(v.suggestion.amount)}`, tab)}
                </button>
              )}
            </div>
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          </div>
        )}

        {v && goal && (
          <>
            <AnimatePresence initial={false}>
              {showBanner && (
                <motion.div key="banner" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={MT.content}
                  className="mb-3 flex items-center gap-2 rounded-xl bg-[#D1FAE5] px-3 py-2 text-sm font-semibold text-[#047857]" role="status" data-goal-banner>
                  <span className="nx-ring-once grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#10B981] text-white" aria-hidden="true" data-goal-ring><Check size={14} strokeWidth={3} /></span>
                  <span className="flex-1">{isMonth ? t.bannerDay(st.reachedOn) : t.bannerMonth(monthName(st.reachedOn))}</span>
                  <button type="button" onClick={() => close(bannerKey)} aria-label={t.close} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-white/60 sm:h-8 sm:w-8"><X size={16} /></button>
                </motion.div>
              )}
              {showPace && (
                <motion.div key="pace" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={MT.content}
                  className="mb-3 flex items-center gap-2 rounded-xl border border-[#E7EAF3] bg-[#F1F4FA] px-3 py-2 text-sm text-[#1E3A8A]" role="note" data-goal-pace>
                  <Info size={16} className="shrink-0 text-[#2563EB]" aria-hidden="true" />
                  <span className="flex-1">{t.pace(money(st.projected), money(st.needed))}</span>
                  <button type="button" onClick={() => close(paceKey)} aria-label={t.close} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-white sm:h-8 sm:w-8"><X size={16} /></button>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="mb-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
              <div className="min-w-0 max-w-full">
                <div className={`break-words text-[clamp(1.5rem,1.15rem+1.6vw,1.875rem)] font-extrabold leading-tight tracking-tight ${st.total < 0 ? 'text-red-700' : 'text-[#111111]'}`} data-goal-total={st.total}><CountUp value={st.total} format={money} /></div>
                <div className="text-xs text-gray-500">{t.metric[goal.metric]} · {t.soFar[goal.metric]}</div>
              </div>
              <div className="text-start sm:text-end">
                <div className={`text-lg font-bold tabular-nums ${st.reached ? 'text-[#047857]' : st.pct < 0 ? 'text-red-700' : 'text-[#2563EB]'}`} data-goal-pct={st.pct}><CountUp value={st.pct} format={(p) => (isMonth ? t.of : t.ofYear)(Math.round(p * 10) / 10)} /></div>
                <div className="text-xs text-gray-500">{t.goalTxt(money(goal.amount))}</div>
              </div>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[#EEF2FA]" role="progressbar" aria-label={isMonth ? t.of(st.pct) : t.ofYear(st.pct)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, Math.round(st.pct)))}>
              <div className={`h-full origin-left rounded-full transition-[transform,background-color] duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] rtl:origin-right ${st.reached ? 'bg-[#10B981]' : 'bg-[#2563EB]'}`} style={{ transform: `scaleX(${Math.max(0, Math.min(100, st.pct)) / 100})` }} />
            </div>

            <div className="mt-3"><GoalChart view={v} lang={lang} t={t} /></div>

            <div className="mt-3 grid grid-cols-1 gap-2 min-[420px]:grid-cols-3" data-goal-stats>
              <Stat label={isMonth ? t.avgDay : t.avgMonth} tip={isMonth ? t.avgTipDay : t.avgTipMonth} value={st.average === null ? '—' : money(st.average)} tone={st.average < 0 ? 'bad' : undefined} />
              <Stat label={isMonth ? t.needDay : t.needMonth} tip={isMonth ? t.needTipDay : t.needTipMonth} value={st.reached ? t.reached : st.needed === null ? '—' : money(st.needed)} tone={st.reached ? 'good' : undefined} />
              <Stat label={t.forecast} tip={isMonth ? t.fcTip : t.fcTipMonth} value={forecastText()} tone={st.forecast?.kind === 'reached' ? 'good' : undefined} />
            </div>

            {!isMonth && (
              <div className="mt-3" data-goal-months>
                <div className="mb-1 text-[11px] font-medium text-gray-500">{t.months}</div>
                <ol className="grid grid-cols-4 gap-1 sm:grid-cols-6 lg:grid-cols-12">
                  {v.slots.map((s) => (
                    <li key={s.n} className={`nx-inset rounded-lg px-1.5 py-1 text-center ${s.future ? 'opacity-50' : ''}`}>
                      <div className="text-[10px] text-gray-500">{shortMonth(lang, s.n)}</div>
                      <div className={`text-xs font-semibold tabular-nums ${s.amount < 0 ? 'text-red-700' : ''}`} dir="ltr">{s.future ? '—' : shortMoney(s.amount)}</div>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <p className="mt-3 text-[11px] text-gray-500">{goal.metric === 'profit' ? t.rule : t.emptyHint}</p>
          </>
        )}
      </TabFade>

      <AnimatePresence>
        {dialog && v && (
          <GoalDialog key="dialog" period={tab} current={goal} suggestion={goal ? null : v.suggestion} lang={lang} t={t}
            onClose={() => setDialog(false)} onSaved={() => { setDialog(false); load() }} />
        )}
      </AnimatePresence>
    </section>
  )
}
