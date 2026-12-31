// YEARLY PROFIT GOAL: the ONE place for its rules (pure, no database). The Dashboard card, the detail page, the
// alerts and the tests all use these functions, through GET /goal, so they can never disagree.
//
// THE RULE: one yearly goal (profit). Every month's target = goal / 12, always the same; a month above or below its
// target never changes the other months' targets: the difference only adds to or takes from the yearly total.
//
// month status (Qatar months):
//   none  = a month that has not started (upcoming)
//   prog  = the current month (still in progress): never "completed", never in the averages
//   above = finished, profit - target  >  margin
//   on    = finished, |profit - target| <= margin
//   below = finished, profit - target  < -margin
// labels above the bars: finished months show the DIFFERENCE from the target ("+2.6k", "+400", "−1.8k", "±0" when on
// target); the month in progress shows its amount so far ("4.9k"); upcoming months show nothing.
// totals: done = completed months (the current month never counts), completed = their profit, pace = target x done,
//   ahead = completed - pace, average = completed / done, left = 12 - done (the current month included),
//   needed = max(0, (goal - completed) / left), forecast = completed + average x left, total = every month so far
//   (the current one included), reached = total >= goal. Exact values; the screen rounds to whole riyals.

export const DEFAULT_MARGIN = 100
export const MAX_MARGIN = 1000
export const MAX_GOAL = 10000000 // QAR 10 million a year
export const THRESHOLDS = [50, 80, 100]
export const MINUS = '\u2212' // a real minus sign
export const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
}
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

// ---- numbers ----
const one = (x) => { const s = (Math.round(x * 10) / 10).toFixed(1); return s.endsWith('.0') ? s.slice(0, -2) : s }
// 400 -> "400", 2600 -> "2.6k", 10000 -> "10k", 1250000 -> "1.3M" (a >= 0)
export function shortAmount(a) {
  const n = Math.abs(Number(a) || 0)
  if (Math.round(n) < 1000) return String(Math.round(n))
  if (Math.round(n / 100) < 10000) return `${one(n / 1000)}k`
  return `${one(n / 1e6)}M`
}
// a signed short amount: "+2.6k", "−1.8k", "0"
export function signedShort(n) {
  const v = Number(n) || 0
  const s = shortAmount(v)
  if (s === '0') return '0'
  return `${v > 0 ? '+' : MINUS}${s}`
}
// "QAR 13,400" (whole riyals) / Arabic "13,400 ر.ق", kept left-to-right inside Arabic text
export function money(n, lang = 'en') {
  const v = Math.round(Number(n) || 0)
  const num = Math.abs(v).toLocaleString('en-US')
  return lang === 'ar' ? `\u2066${v < 0 ? MINUS : ''}${num} ر.ق\u2069` : `${v < 0 ? MINUS : ''}QAR ${num}`
}

// ---- status of one month ----
export const monthTarget = (goal) => (goal > 0 ? goal / 12 : 0)
// state: 'past' | 'current' | 'future' (Best periods' month status, Qatar time)
export function monthKind(profit, target, margin, state) {
  if (state === 'future') return 'none'
  if (state === 'current') return 'prog'
  const diff = r2(profit - target)
  if (Math.abs(diff) <= margin) return 'on'
  return diff > 0 ? 'above' : 'below'
}
export function monthLabel(kind, profit, target) {
  if (kind === 'none') return ''
  if (kind === 'on') return '±0'
  if (kind === 'prog') { const v = Number(profit) || 0; return `${v < 0 ? MINUS : ''}${shortAmount(v)}` }
  return signedShort(profit - target)
}
// the month in progress "passed its target" (the message and the month alert use the same rule)
export const monthReached = (profit, target) => target > 0 && profit >= target

// ---- the whole year ----
// months: 12 x { month (1-12), profit, state }. goal: amount or null. Returns the months with kind / label / diff,
// the totals and the counts. Never NaN: a missing average / needed / forecast is null.
export function yearTotals(months, goal, margin = DEFAULT_MARGIN) {
  const g = goal > 0 ? goal : 0
  const target = monthTarget(g)
  const list = months.map((m) => {
    const kind = g ? monthKind(m.profit, target, margin, m.state) : m.state === 'future' ? 'none' : m.state === 'current' ? 'prog' : 'done'
    return { month: m.month, profit: r2(m.profit), state: m.state, kind, diff: m.state === 'past' && g ? r2(m.profit - target) : null, label: g ? monthLabel(kind, m.profit, target) : '' }
  })
  const past = list.filter((m) => m.state === 'past')
  const done = past.length
  const completed = past.reduce((s, m) => s + m.profit, 0)
  const total = list.filter((m) => m.state !== 'future').reduce((s, m) => s + m.profit, 0)
  const left = 12 - done
  const average = done ? completed / done : null
  const out = {
    target: r2(target), targetRounded: Math.round(target), done, left,
    total: r2(total), completed: r2(completed), average: average === null ? null : r2(average),
    pace: r2(target * done), ahead: g ? r2(completed - target * done) : null,
    pct: g ? Math.round((total / g) * 1000) / 10 : null,
    progress: g ? Math.max(0, Math.min(1, total / g)) : 0, // the filled part of the bar
    marker: g ? Math.max(0, Math.min(1, (target * done) / g)) : 0, // "where you should be by now"
    reached: g > 0 && total >= g,
    needed: null, forecast: done && g ? r2(completed + average * left) : null,
    counts: { above: 0, on: 0, below: 0 }, best: null,
  }
  if (g && !out.reached && left > 0) out.needed = r2(Math.max(0, (g - completed) / left))
  for (const m of past) if (out.counts[m.kind] !== undefined) out.counts[m.kind]++
  for (const m of past) if (!out.best || m.profit > out.best.profit) out.best = { month: m.month, profit: m.profit }
  return { months: list, totals: out }
}

// ---- the message line (last finished month, plus the month in progress when it already passed its target) ----
const T = {
  above: {
    en: (m, p, d, t) => `Congratulations! ${m} profit was ${p}, ${d} above the ${t} target. The extra stays in your yearly total.`,
    ar: (m, p, d, t) => `مبروك! كان ربح ${m} ${p}، أي ${d} فوق هدف ${t}. الفائض يبقى في مجموعك السنوي.`,
  },
  on: {
    en: (m, p, d, t) => `${m} hit its target: ${p}, right on ${t}.`,
    ar: (m, p, d, t) => `حقق ${m} هدفه: ${p}، مطابق لهدف ${t}.`,
  },
  below: {
    en: (m, p, d, t) => `${m} was ${d} below the ${t} target. The monthly target stays the same; your yearly total keeps counting.`,
    ar: (m, p, d, t) => `كان ${m} أقل من هدف ${t} بمقدار ${d}. الهدف الشهري يبقى كما هو، ومجموعك السنوي مستمر في العد.`,
  },
  current: {
    en: (m, p, d, t) => `${m} has already passed its target: ${p} so far, ${d} above ${t}.`,
    ar: (m, p, d, t) => `تجاوز ${m} هدفه بالفعل: ${p} حتى الآن، أي ${d} فوق ${t}.`,
  },
}
const TONE = { above: 'green', on: 'blue', below: 'neutral' }
function sentence(kind, lang, month, profit, target) {
  return T[kind][lang](MONTHS[lang][month - 1], money(profit, lang), money(Math.abs(profit - target), lang), money(target, lang))
}
// view: the result of yearTotals(). null when there is nothing to say (no goal, or no finished month and the month in
// progress has not passed its target yet).
export function messageOf(view, goal) {
  if (!(goal > 0)) return null
  const target = monthTarget(goal)
  const last = [...view.months].reverse().find((m) => m.state === 'past')
  const cur = view.months.find((m) => m.state === 'current')
  const curPassed = cur && monthReached(cur.profit, target)
  if (!last && !curPassed) return null
  const out = { tone: last ? TONE[last.kind] : 'green', month: last?.month ?? null, kind: last?.kind ?? null, current: curPassed ? cur.month : null, en: '', ar: '' }
  for (const lang of ['en', 'ar']) {
    const parts = []
    if (last) parts.push(sentence(last.kind, lang, last.month, last.profit, target))
    if (curPassed) parts.push(sentence('current', lang, cur.month, cur.profit, target))
    out[lang] = parts.join(' ')
  }
  return out
}

// ---- alert texts (bell, push) ----
export function yearAlertText(year, t, total, goal, lang = 'en') {
  if (lang === 'ar') return t >= 100 ? `تحقق الهدف السنوي للربح ${year}: ${money(total, 'ar')} من ${money(goal, 'ar')}` : `الهدف السنوي للربح ${year}: تحقق \u2066${t}%\u2069، ${money(total, 'ar')} من ${money(goal, 'ar')}`
  return t >= 100 ? `Yearly profit goal ${year} reached: ${money(total)} of ${money(goal)}` : `Yearly profit goal ${year}: ${t}% reached, ${money(total)} of ${money(goal)}`
}
export function monthAlertText(month, profit, target, lang = 'en') {
  return lang === 'ar'
    ? `تحقق هدف ربح ${MONTHS.ar[month - 1]}: ${money(profit, 'ar')} من ${money(target, 'ar')}`
    : `${MONTHS.en[month - 1]} profit target reached: ${money(profit)} of ${money(target)}`
}

// ---- strict input (PUT /goal) ----
const whole = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d[\d,]*\s*$/.test(v) ? Number(v.replace(/[,\s]/g, '')) : NaN)
export function parseYearGoal(body, { minYear = 2000, maxYear }) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : null
  if (!b) return { error: 'Send the year, the amount and the margin' }
  for (const k of Object.keys(b)) if (!['year', 'amount', 'margin'].includes(k)) return { error: `Unknown field ${String(k).slice(0, 20)}` }
  const year = whole(b.year)
  if (!Number.isInteger(year) || year < minYear || year > maxYear) return { error: `The year must be between ${minYear} and ${maxYear}` }
  const amount = whole(b.amount)
  if (!Number.isInteger(amount) || amount <= 0) return { error: 'The yearly goal must be a whole number above 0' }
  if (amount > MAX_GOAL) return { error: `The yearly goal can be at most QAR ${MAX_GOAL.toLocaleString('en-US')}` }
  const margin = b.margin === undefined ? DEFAULT_MARGIN : whole(b.margin)
  if (!Number.isInteger(margin) || margin < 0 || margin > MAX_MARGIN) return { error: `The on-target margin must be a whole number from 0 to ${MAX_MARGIN}` }
  return { year, amount, margin }
}
