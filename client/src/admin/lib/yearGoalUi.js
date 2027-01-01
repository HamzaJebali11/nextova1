// YEARLY PROFIT GOAL on screen (Dashboard card, /admin/goal, Settings > Goals): the words and the soft colours.
// The numbers, the month statuses, the +/- labels and the message come from the server (GET /goal, built by
// server/src/modules/goals/yearGoal.js), so the card, the page and the alerts can never disagree.
import { MONTHS } from './periodText'

// soft chart colours: fill, soft background, text
export const KIND = {
  above: { fill: 'var(--a-above)', bg: 'var(--a-above-soft)', text: 'var(--a-above-text)' },
  on: { fill: 'var(--a-on)', bg: 'var(--a-info-soft)', text: 'var(--a-info-text)' },
  below: { fill: 'var(--a-below)', bg: 'var(--a-below-soft)', text: 'var(--a-below-text)' },
  prog: { fill: 'var(--a-prog)', bg: 'var(--a-grey-soft)', text: 'var(--a-muted-2)' },
  none: { fill: 'var(--a-none)', bg: 'var(--a-none-soft)', text: 'var(--a-none-text)' },
}
export const TARGET_BLUE = 'var(--a-on)'
export const TONE = {
  green: { bg: 'var(--a-above-soft)', text: 'var(--a-above-text)', icon: 'var(--a-above)' },
  blue: { bg: 'var(--a-info-soft)', text: 'var(--a-info-text)', icon: 'var(--a-on)' },
  neutral: { bg: 'var(--a-grey-soft)', text: 'var(--a-muted-2)', icon: 'var(--a-none-text)' },
}

// "QAR 13,400" / "13,400 ر.ق" in whole riyals (a real minus sign for a loss)
export function qar(v, lang = 'en') {
  const n = Math.round(Number(v) || 0)
  const num = Math.abs(n).toLocaleString('en-US')
  return lang === 'ar' ? `${n < 0 ? '\u200E\u2212' : ''}${num} ر.ق` : `${n < 0 ? '\u2212' : ''}QAR ${num}`
}
// the same short form as the server's labels: 400, 2.6k, 10k, 1.3M
export function short(v) {
  const n = Math.abs(Number(v) || 0)
  const one = (x) => { const s = (Math.round(x * 10) / 10).toFixed(1); return s.endsWith('.0') ? s.slice(0, -2) : s }
  const s = Math.round(n) < 1000 ? String(Math.round(n)) : Math.round(n / 100) < 10000 ? `${one(n / 1000)}k` : `${one(n / 1e6)}M`
  return `${Number(v) < 0 && s !== '0' ? '\u2212' : ''}${s}`
}
export const monthName = (lang, m) => MONTHS[lang][m - 1]
// Jan..Dec; below 560 px only the first letter (Arabic month names share first letters, so the month number instead)
export const monthTick = (lang, m, narrow) => (lang === 'ar' ? (narrow ? String(m) : MONTHS.ar[m - 1]) : narrow ? MONTHS.en[m - 1][0] : MONTHS.en[m - 1].slice(0, 3))

export const TX = {
  en: {
    title: (y) => `Yearly goal ${y} · Profit`, view: 'View details', of: (g, p) => `of ${g} · ${p}%`,
    marker: (a) => `Black mark = where you should be by now (${a})`,
    target: 'Target each month', ahead: 'Ahead of plan', behind: 'Behind plan', avg: 'Average per month', needed: 'Needed per month now',
    reached: 'Goal reached', forecast: 'Forecast at this pace', dash: '–',
    targetLine: (a) => `target ${a}`,
    legend: { above: 'Above target (+)', on: 'On target', below: 'Below target (−)', prog: 'Month in progress', line: 'Dotted line = target' },
    stockTip: 'Stock you buy counts in full in the month you buy it, so a purchase month can look low.',
    emptyTitle: 'Set your yearly goal', emptyText: 'Choose one profit goal for the year: it is divided into 12 equal monthly targets.',
    emptyBtn: 'Set your yearly goal', loadError: 'Could not load the yearly goal.', retry: 'Retry', loading: 'Loading the yearly goal',
    soFar: 'profit so far this year', chartLabel: (y) => `Profit each month of ${y} against the monthly target`,
    bar: (m, a) => `${m}: ${a}`, barProg: (m, a) => `${m} (in progress): ${a}`, barNone: (m) => `${m}: not started`,
    cardLabel: (y, t, g, p) => `Yearly goal ${y}, profit: ${t} of ${g}, ${p}%. View details`,
    dismiss: 'Dismiss',
    // the detail page
    back: 'Dashboard', year: 'Year', monthly: 'Profit each month vs target', running: 'Running total vs plan', table: 'Month by month',
    cols: ['Month', 'Target', 'Profit', 'Difference', 'Status'],
    status: { above: 'Above target', on: 'On target', below: 'Below target', prog: 'In progress', none: 'Upcoming' },
    summary: (c, best) => `${c.above} above · ${c.on} on target · ${c.below} below${best ? ` · best ${best}` : ''}`,
    plan: 'Plan', actual: 'Running total', fcLine: (a) => `forecast ${a}`,
    footer: (m) => `Every month has the same target (yearly goal / 12). A month above or below its target does not change the other months: the difference is added to or taken from your yearly profit. 'On target' means within ${m} of the target.`,
    beforeGoal: 'Months before the goal was created are shown as they are.',
    noGoalYear: (y) => `No goal set for ${y}.`, settings: 'Settings › Goals', pageTitle: 'Yearly goal',
  },
  ar: {
    title: (y) => `الهدف السنوي ${y} · الربح`, view: 'عرض التفاصيل', of: (g, p) => `من ${g} · \u2066${p}%\u2069`,
    marker: (a) => `العلامة السوداء = أين يجب أن تكون الآن (${a})`,
    target: 'الهدف كل شهر', ahead: 'متقدم على الخطة', behind: 'متأخر عن الخطة', avg: 'المتوسط الشهري', needed: 'المطلوب شهرياً الآن',
    reached: 'تحقق الهدف', forecast: 'التوقع بهذه الوتيرة', dash: '–',
    targetLine: (a) => `الهدف ${a}`,
    legend: { above: 'فوق الهدف (+)', on: 'على الهدف', below: 'تحت الهدف (−)', prog: 'شهر جارٍ', line: 'الخط المنقط = الهدف' },
    stockTip: 'المخزون الذي تشتريه يُحسب كاملاً في شهر شرائه، لذلك قد يبدو شهر الشراء منخفضاً.',
    emptyTitle: 'حدّد هدفك السنوي', emptyText: 'اختر هدف ربح واحداً للسنة: يُقسَّم إلى 12 هدفاً شهرياً متساوياً.',
    emptyBtn: 'حدّد هدفك السنوي', loadError: 'تعذّر تحميل الهدف السنوي.', retry: 'إعادة المحاولة', loading: 'جارٍ تحميل الهدف السنوي',
    soFar: 'الربح حتى الآن هذه السنة', chartLabel: (y) => `ربح كل شهر من ${y} مقارنة بالهدف الشهري`,
    bar: (m, a) => `${m}: ${a}`, barProg: (m, a) => `${m} (جارٍ): ${a}`, barNone: (m) => `${m}: لم يبدأ`,
    cardLabel: (y, t, g, p) => `الهدف السنوي ${y}، الربح: ${t} من ${g}، ${p}%. عرض التفاصيل`,
    dismiss: 'إخفاء',
    back: 'لوحة التحكم', year: 'السنة', monthly: 'ربح كل شهر مقابل الهدف', running: 'المجموع التراكمي مقابل الخطة', table: 'شهراً بشهر',
    cols: ['الشهر', 'الهدف', 'الربح', 'الفرق', 'الحالة'],
    status: { above: 'فوق الهدف', on: 'على الهدف', below: 'تحت الهدف', prog: 'جارٍ', none: 'قادم' },
    summary: (c, best) => `${c.above} فوق · ${c.on} على الهدف · ${c.below} تحت${best ? ` · الأفضل ${best}` : ''}`,
    plan: 'الخطة', actual: 'المجموع التراكمي', fcLine: (a) => `التوقع ${a}`,
    footer: (m) => `لكل شهر الهدف نفسه (الهدف السنوي ÷ 12). الشهر الذي يزيد أو ينقص عن هدفه لا يغيّر الأشهر الأخرى: الفرق يُضاف إلى ربحك السنوي أو يُطرح منه. «على الهدف» تعني ضمن ${m} من الهدف.`,
    beforeGoal: 'الأشهر التي سبقت إنشاء الهدف معروضة كما هي.',
    noGoalYear: (y) => `لا يوجد هدف لسنة ${y}.`, settings: 'الإعدادات › الأهداف', pageTitle: 'الهدف السنوي',
  },
}
// a link inside the admin that keeps the Arabic view
export function withLang(path, lang) {
  if (lang !== 'ar') return path
  const [p, hash] = path.split('#')
  return `${p}${p.includes('?') ? '&' : '?'}lang=ar${hash ? `#${hash}` : ''}`
}
