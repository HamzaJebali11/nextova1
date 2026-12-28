// BEST PERIODS: "in which month / quarter / week / day did I sell the most and make the most profit?"
//
// DATA RULES (the same money rules as Reports, utils/reportData.js profitReport):
//   - sales = DELIVERED orders only (returned / failed, cancelled and open orders are never counted)
//   - a delivered order belongs to the Qatar day of its DELIVERED date (deliveredAt). Older orders saved before
//     deliveredAt existed: their last update (the same fallback as Reports)
//   - revenue = the order total (what the customer paid, delivery fee and paid add-ons included)
//   - profit of a day = revenue - base cost of the delivered units (the cost saved on the order line, else the
//     product's base cost today; + the saved cost of paid add-ons) - delivery costs (Settings: per delivered order,
//     per failed delivery on its failure day) - ad spend dated that day (each entry spread evenly over its days).
//     This is exactly the profit of Reports, cut by day; every longer period is the sum of its days.
//   - orders = delivered orders; pieces = paid pieces delivered (free gift lines, price 0, are not counted)
// All grouping is by Asia/Qatar calendar days ($dateToString with the timezone, never the server's timezone); weeks
// run Sunday to Saturday; quarters Q1 Jan-Mar ... Q4 Oct-Dec. The aggregation returns one row per Qatar day (and per
// product for the costs): never the orders themselves.
import Order from '../modules/orders/order.model.js'
import Product from '../modules/products/product.model.js'
import Settings from '../modules/settings/settings.model.js'
import AdSpend from '../modules/adspend/adspend.model.js'
import { adSpendByDay, qKey } from './reportData.js'
import { qToday, addDays, startOf, isDayKey } from './dateRange.js'
import { httpError } from './httpError.js'

const TZ = 'Asia/Qatar'
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
export const METRICS = ['profit', 'revenue', 'orders', 'pieces']
export const FORMULA = 'Profit = delivered revenue - base cost of the delivered units - delivery costs (Settings) - ad spend dated in the period. The same profit as Reports, cut by day. Orders count on their delivered date (Qatar time); returned, failed, cancelled and pending orders are not counted.'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// ---------- calendar (Qatar day keys 'YYYY-MM-DD') ----------
const ymd = (k) => k.split('-').map(Number)
const pad = (n) => String(n).padStart(2, '0')
export const monthStart = (y, m) => `${y}-${pad(m)}-01`
export const monthEnd = (y, m) => addDays(m === 12 ? monthStart(y + 1, 1) : monthStart(y, m + 1), -1)
export const weekday = (k) => new Date(`${k}T00:00:00Z`).getUTCDay() // 0 Sunday ... 6 Saturday
export const weekStart = (k) => addDays(k, -weekday(k)) // the Sunday of the week
const quarterOf = (m) => Math.floor((m - 1) / 3) + 1
const max = (a, b) => (a > b ? a : b)
const min = (a, b) => (a < b ? a : b)

// "Dec 14-20", "Nov 30-Dec 5", "Dec 28-Jan 3 2027" (the year only when the week ends in another year)
export function weekLabel(from, to) {
  const [y1, m1, d1] = ymd(from), [y2, m2, d2] = ymd(to)
  if (from === to) return `${MONTHS[m1 - 1]} ${d1}`
  if (y1 !== y2) return `${MONTHS[m1 - 1]} ${d1} ${y1}-${MONTHS[m2 - 1]} ${d2} ${y2}`
  return m1 === m2 ? `${MONTHS[m1 - 1]} ${d1}-${d2}` : `${MONTHS[m1 - 1]} ${d1}-${MONTHS[m2 - 1]} ${d2}`
}

// ---------- 1) the facts of every Qatar day of [from, to] (one aggregation each, in the database) ----------
// returns Map(dayKey -> { revenue, orders, pieces, baseCost, delivery, adSpend }) for the days that have something
export async function dailyFacts(from, to) {
  const start = startOf(from), end = startOf(addDays(to, 1))
  const deliveredDate = { $ifNull: ['$deliveredAt', '$updatedAt'] }
  const failedDate = { $ifNull: ['$failure.at', '$updatedAt'] }
  const settings = (await Settings.findOne({ key: 'main' }).select('deliveryCostPerOrder failedDeliveryCost').lean()) || {}
  const perDelivery = Number(settings.deliveryCostPerOrder) || 0
  const perFailed = Number(settings.failedDeliveryCost) || 0
  const [delivered, failed, ads] = await Promise.all([
    // index { status: 1, deliveredAt: -1 }; the date filter runs inside the database
    Order.aggregate([
      { $match: { status: 'delivered', $or: [{ deliveredAt: { $gte: start, $lt: end } }, { deliveredAt: null, updatedAt: { $gte: start, $lt: end } }] } },
      { $project: { day: { $dateToString: { format: '%Y-%m-%d', date: deliveredDate, timezone: TZ } }, total: 1, items: 1 } },
      { $facet: {
        orders: [{ $group: { _id: '$day', revenue: { $sum: { $ifNull: ['$total', 0] } }, orders: { $sum: 1 } } }],
        lines: [
          { $unwind: '$items' },
          { $project: {
            day: 1, p: '$items.product',
            qty: { $ifNull: ['$items.qty', 0] },
            price: { $ifNull: ['$items.price', 0] },
            cost: { $ifNull: ['$items.cost', 0] },
            addonsCost: { $reduce: { input: { $ifNull: ['$items.addons', []] }, initialValue: 0, in: { $add: ['$$value', { $multiply: [{ $ifNull: ['$$this.cost', 0] }, { $ifNull: ['$$this.qty', 0] }] }] } } },
          } },
          { $group: {
            _id: { day: '$day', p: '$p' },
            pieces: { $sum: { $cond: [{ $gt: ['$price', 0] }, '$qty', 0] } },
            // the cost saved on the line; a line without one (0 or none) uses the product's base cost (below)
            costed: { $sum: { $cond: [{ $gt: ['$cost', 0] }, { $multiply: ['$cost', '$qty'] }, 0] } },
            uncosted: { $sum: { $cond: [{ $gt: ['$cost', 0] }, 0, '$qty'] } },
            addonsCost: { $sum: '$addonsCost' },
          } },
        ],
      } },
    ]),
    // failed deliveries (their delivery cost, on the failure day); index { status: 1, 'failure.at': -1 }
    perFailed ? Order.aggregate([
      { $match: { status: 'returned', $or: [{ 'failure.at': { $gte: start, $lt: end } }, { 'failure.at': null, updatedAt: { $gte: start, $lt: end } }] } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: failedDate, timezone: TZ } }, n: { $sum: 1 } } },
    ]) : [],
    adSpendByDay(from, to), // the existing helper (Reports): each entry spread evenly over its days
  ])
  const facts = new Map()
  const day = (k) => {
    if (!facts.has(k)) facts.set(k, { revenue: 0, orders: 0, pieces: 0, baseCost: 0, delivery: 0, adSpend: 0 })
    return facts.get(k)
  }
  const d0 = delivered[0] || { orders: [], lines: [] }
  for (const o of d0.orders) {
    const f = day(o._id)
    f.revenue += o.revenue
    f.orders += o.orders
    f.delivery += o.orders * perDelivery
  }
  const needCost = [...new Set(d0.lines.filter((l) => l.uncosted > 0 && l._id.p).map((l) => String(l._id.p)))]
  const costOf = new Map((needCost.length ? await Product.find({ _id: { $in: needCost } }).select('+costPrice').lean() : []).map((p) => [String(p._id), Number(p.costPrice) || 0]))
  for (const l of d0.lines) {
    const f = day(l._id.day)
    f.pieces += l.pieces
    f.baseCost += l.costed + l.uncosted * (costOf.get(String(l._id.p)) || 0) + l.addonsCost
  }
  for (const x of failed) day(x._id).delivery += x.n * perFailed
  for (const a of ads) day(a.day).adSpend += a.amount
  return facts
}

// the first day with anything to count (a delivery, a failed delivery or ad spend): null = no data yet
export async function firstDay() {
  const [d, a] = await Promise.all([
    Order.aggregate([{ $match: { status: { $in: ['delivered', 'returned'] } } }, { $group: { _id: null, at: { $min: { $ifNull: ['$deliveredAt', { $ifNull: ['$failure.at', '$updatedAt'] }] } } } }]),
    AdSpend.findOne().sort({ startDate: 1 }).select('startDate').lean(),
  ])
  const keys = [d[0]?.at ? qKey(d[0].at) : null, a?.startDate ? qKey(a.startDate) : null].filter(Boolean)
  return keys.length ? keys.sort()[0] : null
}

// ---------- 2) periods (pure: the tests use them) ----------
// the totals of the days [from, to] (both included)
export function sumDays(facts, from, to) {
  const t = { revenue: 0, orders: 0, pieces: 0, baseCost: 0, delivery: 0, adSpend: 0 }
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const f = facts.get(k)
    if (!f) continue
    for (const x of Object.keys(t)) t[x] += f[x]
  }
  return {
    revenue: r2(t.revenue), orders: t.orders, pieces: t.pieces, baseCost: r2(t.baseCost), deliveryCost: r2(t.delivery), adSpend: r2(t.adSpend),
    profit: r2(t.revenue - t.baseCost - t.delivery - t.adSpend),
  }
}

// a period: its days cut to [lo, hi] (partial when cut), its state against today and its totals
function period(kind, key, label, from, to, lo, hi, facts, today) {
  const f = max(from, lo), t = min(to, hi)
  return {
    kind, key, label, from: f, to: t, fullFrom: from, fullTo: to,
    partial: f !== from || t !== to,
    // in progress = today is inside it (not finished); future = not started yet
    status: t < today ? 'past' : f > today ? 'future' : 'current',
    ...sumDays(facts, f, t),
  }
}

export function buildDays(facts, lo, hi, today) {
  const out = []
  for (let k = lo; k <= hi; k = addDays(k, 1)) {
    const [, m, d] = ymd(k)
    out.push({ ...period('day', k, `${WEEKDAYS[weekday(k)].slice(0, 3)} ${MONTHS[m - 1]} ${d}`, k, k, lo, hi, facts, today), weekday: weekday(k) })
  }
  return out
}
// Sunday to Saturday weeks, cut at lo / hi (a week crossing the edge is "partial")
export function buildWeeks(facts, lo, hi, today) {
  const out = []
  for (let s = weekStart(lo); s <= hi; s = addDays(s, 7)) {
    const e = addDays(s, 6)
    out.push(period('week', s, weekLabel(max(s, lo), min(e, hi)), s, e, lo, hi, facts, today))
  }
  return out
}
export function buildMonths(facts, lo, hi, today) {
  const out = []
  let [y, m] = ymd(lo)
  for (; monthStart(y, m) <= hi; m === 12 ? (y++, m = 1) : m++) {
    out.push({ ...period('month', `${y}-${pad(m)}`, `${MONTHS_LONG[m - 1]} ${y}`, monthStart(y, m), monthEnd(y, m), lo, hi, facts, today), year: y, month: m })
  }
  return out
}
export function buildQuarters(facts, lo, hi, today) {
  const out = []
  let [y, m] = ymd(lo)
  let q = quarterOf(m)
  for (; monthStart(y, q * 3 - 2) <= hi; q === 4 ? (y++, q = 1) : q++) {
    out.push({ ...period('quarter', `${y}-Q${q}`, `Q${q} ${y} (${MONTHS[q * 3 - 3]}-${MONTHS[q * 3 - 1]})`, monthStart(y, q * 3 - 2), monthEnd(y, q * 3), lo, hi, facts, today), year: y, quarter: q })
  }
  return out
}
export function buildYears(facts, lo, hi, today) {
  const out = []
  for (let y = ymd(lo)[0]; monthStart(y, 1) <= hi; y++) out.push({ ...period('year', String(y), String(y), monthStart(y, 1), monthEnd(y, 12), lo, hi, facts, today), year: y })
  return out
}
// the weekdays (Sunday ... Saturday) of a list of days: totals and the number of days counted
export function buildWeekdays(days) {
  return WEEKDAYS.map((name, w) => {
    const list = days.filter((d) => d.weekday === w)
    const t = { revenue: 0, orders: 0, pieces: 0, baseCost: 0, deliveryCost: 0, adSpend: 0, profit: 0 }
    for (const d of list) for (const k of Object.keys(t)) t[k] += d[k]
    for (const k of ['revenue', 'baseCost', 'deliveryCost', 'adSpend', 'profit']) t[k] = r2(t[k])
    return { kind: 'weekday', key: String(w), label: name, weekday: w, days: list.length, ...t }
  })
}

// ---------- 3) highlights: best / weakest / average (pure) ----------
const pct = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null)
const brief = (p) => (p ? { key: p.key, label: p.label, from: p.from, to: p.to, partial: p.partial, status: p.status, revenue: p.revenue, profit: p.profit, orders: p.orders, pieces: p.pieces } : null)

// periods a "best" / "weakest" may be chosen from: started, after the store's first day, and (hide on) finished
export const eligible = (list, { hide, first }) => list.filter((p) => p.status !== 'future' && (!first || p.to >= first) && !(hide && p.status === 'current'))

// the highest (or lowest) value; ties: the first one in time, the others listed in tieWith
export function pick(list, metric, lowest = false) {
  if (!list.length) return null
  let best = list[0]
  for (const p of list) if (lowest ? p[metric] < best[metric] : p[metric] > best[metric]) best = p
  const ties = list.filter((p) => p !== best && p[metric] === best[metric])
  return { period: best, tieWith: ties.map((p) => p.label), ties: ties.map((p) => ({ ...brief(p), weekday: p.weekday })) }
}

// a highlight card: the winner, its value, the period before it (its own kind) and the change
function card(choice, metric, prevOf) {
  if (!choice) return null
  const prev = prevOf ? prevOf(choice.period) : null
  return {
    period: brief(choice.period), value: choice.period[metric], tieWith: choice.tieWith, ties: choice.ties,
    previous: prev ? { label: prev.label, from: prev.from, to: prev.to, value: prev[metric] } : null,
    change: prev ? pct(choice.period[metric], prev[metric]) : null,
  }
}

// the average of a list (each metric), as a pseudo period
const averageOf = (list, label) => {
  if (!list.length) return null
  const a = { key: 'average', label, from: list[0].from, to: list[list.length - 1].to, partial: false, status: 'past' }
  for (const k of ['revenue', 'profit', 'orders', 'pieces']) a[k] = r2(list.reduce((s, p) => s + p[k], 0) / list.length)
  return a
}

// ---------- 4) the views ----------
// the query, STRICT: view=year&year=2026 | view=month&month=2026-12 | view=all (default: this year)
export function parseQuery(q, today = qToday()) {
  for (const k of Object.keys(q)) if (!['view', 'year', 'month'].includes(k)) throw httpError(400, `Unknown parameter ${String(k).slice(0, 20)}`)
  for (const k of ['view', 'year', 'month']) if (q[k] !== undefined && typeof q[k] !== 'string') throw httpError(400, `${k} must be a single value`)
  const view = q.view === undefined ? 'year' : q.view
  if (!['year', 'month', 'all'].includes(view)) throw httpError(400, 'view must be year, month or all')
  if (view === 'year') {
    const y = q.year === undefined ? Number(today.slice(0, 4)) : /^\d{4}$/.test(q.year) ? Number(q.year) : NaN
    if (!(y >= 2000 && y <= Number(today.slice(0, 4)) + 1)) throw httpError(400, 'year must be a year like 2026')
    return { view, year: y }
  }
  if (view === 'month') {
    const m = q.month === undefined ? today.slice(0, 7) : q.month
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || !isDayKey(`${m}-01`) || Number(m.slice(0, 4)) < 2000 || m > addDays(today, 400).slice(0, 7)) throw httpError(400, 'month must be like 2026-12')
    return { view, month: m }
  }
  if (q.year !== undefined || q.month !== undefined) throw httpError(400, 'view=all takes no year or month')
  return { view }
}

// everything a view needs: the periods, and the highlights for every metric with "hide periods in progress" on / off
export async function bestPeriods(sel, { today = qToday(), full = false } = {}) {
  const first = await firstDay()
  let lo, hi, fetchFrom
  if (sel.view === 'year') {
    lo = monthStart(sel.year, 1); hi = monthEnd(sel.year, 12)
    fetchFrom = monthStart(sel.year - 1, 1) // the year before: "vs previous" of January, Q1 and the average month
  } else if (sel.view === 'month') {
    const [y, m] = ymd(`${sel.month}-01`)
    lo = monthStart(y, m); hi = monthEnd(y, m)
    fetchFrom = m === 1 ? monthStart(y - 1, 12) : monthStart(y, m - 1) // the month before (covers the week before too)
  } else {
    if (!first) return { ...sel, today, first, empty: true, formula: FORMULA, periods: { years: [], months: [], quarters: [], weeks: [], days: [] }, highlights: {} }
    lo = `${first.slice(0, 7)}-01`
    hi = monthEnd(...ymd(today).slice(0, 2))
    fetchFrom = addDays(lo, -7)
  }
  const facts = await dailyFacts(fetchFrom, hi)
  const args = [facts, lo, hi, today]
  const days = buildDays(...args)
  const periods = { months: buildMonths(...args), quarters: buildQuarters(...args), weeks: buildWeeks(...args), days }
  if (sel.view === 'all') periods.years = buildYears(...args)
  if (sel.view === 'month') periods.weekdays = { hide: buildWeekdays(eligible(days, { hide: true, first })), show: buildWeekdays(eligible(days, { hide: false, first })) }
  const totals = sumDays(facts, lo, hi)
  const empty = totals.orders === 0

  // the same kind of period just before (outside the selection too): March -> February, Q1 -> Q4 of last year
  const span = (label, from, to) => ({ label, from, to, ...sumDays(facts, from, to) })
  const prevMonth = (p) => { const pm = p.month === 1 ? [p.year - 1, 12] : [p.year, p.month - 1]; return span(`${MONTHS_LONG[pm[1] - 1]} ${pm[0]}`, monthStart(...pm), monthEnd(...pm)) }
  const prevQuarter = (p) => { const [y, q] = p.quarter === 1 ? [p.year - 1, 4] : [p.year, p.quarter - 1]; return span(`Q${q} ${y}`, monthStart(y, q * 3 - 2), monthEnd(y, q * 3)) }
  // the full Sunday-Saturday week before (a partial week is compared with the whole week before it)
  const prevWeek = (p) => { const s = addDays(p.fullFrom, -7); return span(weekLabel(s, addDays(s, 6)), s, addDays(s, 6)) }
  const prevDay = (p) => { const k = addDays(p.from, -1); return span(buildDays(facts, k, k, today)[0].label, k, k) }
  const prevYear = (p) => span(String(p.year - 1), monthStart(p.year - 1, 1), monthEnd(p.year - 1, 12))

  const highlights = {}
  for (const metric of METRICS) {
    highlights[metric] = {}
    for (const [mode, hide] of [['hide', true], ['show', false]]) {
      const ok = (list) => eligible(list, { hide, first })
      let h
      if (sel.view === 'year') {
        const months = ok(periods.months)
        const prevYearMonths = eligible(buildMonths(facts, monthStart(sel.year - 1, 1), monthEnd(sel.year - 1, 12), today), { hide, first })
        const avg = averageOf(months, 'Average month')
        const prevAvg = averageOf(prevYearMonths, `Average month ${sel.year - 1}`)
        h = {
          bestMonth: card(pick(months, metric), metric, prevMonth),
          bestQuarter: card(pick(ok(periods.quarters), metric), metric, prevQuarter),
          weakestMonth: months.length > 1 ? card(pick(months, metric, true), metric, prevMonth) : null,
          averageMonth: avg ? { period: { ...avg, months: months.length }, value: avg[metric], tieWith: [], previous: prevAvg ? { label: prevAvg.label, from: prevAvg.from, to: prevAvg.to, months: prevYearMonths.length, value: prevAvg[metric] } : null, change: prevAvg ? pct(avg[metric], prevAvg[metric]) : null } : null,
        }
      } else if (sel.view === 'month') {
        const weeks = ok(periods.weeks)
        const wd = periods.weekdays[mode]
        const [y, m] = ymd(lo)
        const pm = m === 1 ? [y - 1, 12] : [y, m - 1]
        const prevWd = buildWeekdays(eligible(buildDays(facts, monthStart(...pm), monthEnd(...pm), today), { hide, first }))
        const bw = pick(wd.filter((w) => w.days > 0), metric)
        h = {
          bestWeek: card(pick(weeks, metric), metric, prevWeek),
          bestDay: card(pick(ok(days), metric), metric, prevDay),
          weakestWeek: weeks.length > 1 ? card(pick(weeks, metric, true), metric, prevWeek) : null,
          bestWeekday: bw ? { ...card(bw, metric, (p) => ({ ...prevWd[p.weekday], label: `${p.label}s in ${MONTHS_LONG[pm[1] - 1]}`, from: monthStart(...pm), to: monthEnd(...pm) })), days: bw.period.days, weekday: bw.period.weekday } : null,
        }
      } else {
        h = {
          // years: "hide periods in progress" is for unfinished months and weeks; the current year always counts
          // (else a store in its first full year would show a short first year as its best)
          bestYear: card(pick(eligible(periods.years, { hide: false, first }), metric), metric, prevYear),
          bestMonth: card(pick(ok(periods.months), metric), metric, prevMonth),
          bestQuarter: card(pick(ok(periods.quarters), metric), metric, prevQuarter),
          bestWeek: card(pick(ok(periods.weeks), metric), metric, prevWeek),
          bestDay: card(pick(ok(days), metric), metric, prevDay),
        }
      }
      highlights[metric][mode] = h
    }
  }
  if (sel.view === 'all' && !full) { delete periods.days; delete periods.weeks } // the cards already have them (smaller answer)
  return { ...sel, today, first, range: { from: lo, to: hi }, empty, totals, formula: FORMULA, periods, highlights }
}
