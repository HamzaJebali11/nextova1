import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cumulative, goalStats, parseGoalBody, previousKey, daysInMonth, alertText, MAX_AMOUNT } from './goals.js'

test('cumulative: running totals grow; future slots are empty (null), never NaN', () => {
  const s = cumulative([100, 0, 250.5, 999], 3)
  assert.deepEqual(s.map((x) => x.cum), [100, 100, 350.5, null])
  assert.deepEqual(s.map((x) => x.future), [false, false, false, true])
  assert.equal(s[3].amount, 0)
  // negative profit: the running total can go below 0
  assert.deepEqual(cumulative([-50, 20, -10], 3).map((x) => x.cum), [-50, -30, -40])
})

test('goalStats: average counts only the full days (today not counted until it ends)', () => {
  // 30-day month, today = day 10; days 1..9 = 600 each (5,400), today 750 so far
  const vals = Array(30).fill(0).map((_, i) => (i < 9 ? 600 : i === 9 ? 750 : 0))
  const st = goalStats(cumulative(vals, 10), 10, 10000)
  assert.equal(st.total, 6150)
  assert.equal(st.pct, 61.5)
  assert.equal(st.fullSlots, 9)
  assert.equal(st.average, 600) // 5,400 / 9 (today's 750 not counted)
  assert.equal(st.left, 21) // days 10..30
  assert.equal(st.needed, Math.round(((10000 - 6150) / 21) * 100) / 100)
  // forecast: 5,400 + 600 per day reaches 10,000 after ceil(4,600 / 600) = 8 more days -> day 17
  assert.deepEqual(st.forecast, { kind: 'on', n: 17 })
  assert.equal(st.reached, false)
  assert.equal(st.projected, 5400 + 600 * 21)
})

test('goalStats: reached, reached on the first day the running total passed the goal', () => {
  const vals = [4000, 4000, 3000, 100]
  const st = goalStats(cumulative(vals, 4), 4, 10000)
  assert.equal(st.reached, true)
  assert.equal(st.reachedOn, 3)
  assert.deepEqual(st.forecast, { kind: 'reached', n: 3 })
  assert.equal(st.needed, null)
  // a goal lowered below the total: reached at once
  assert.equal(goalStats(cumulative(vals, 4), 4, 500).reachedOn, 1)
})

test('goalStats: a return after the goal was reached -> the real (lower) total, not reached any more', () => {
  const st = goalStats(cumulative([6000, 5000, -2000], 3), 3, 10000)
  assert.equal(st.total, 9000)
  assert.equal(st.reached, false)
})

test('goalStats: zero sales, day 1, after month end, negative profit: no NaN / Infinity', () => {
  const z = goalStats(cumulative(Array(31).fill(0), 12), 12, 5000)
  assert.equal(z.average, 0)
  assert.deepEqual(z.forecast, { kind: 'add-sales' })
  assert.equal(z.needed, Math.round((5000 / 20) * 100) / 100)
  const d1 = goalStats(cumulative([300, ...Array(29).fill(0)], 1), 1, 5000)
  assert.equal(d1.average, null)
  assert.deepEqual(d1.forecast, { kind: 'wait' })
  assert.equal(d1.left, 30)
  const slow = goalStats(cumulative([10, 10, 10, ...Array(27).fill(0)], 3), 3, 5000)
  assert.deepEqual(slow.forecast, { kind: 'after-end' })
  assert.equal(slow.projected, 20 + 10 * 28)
  const loss = goalStats(cumulative([-100, -50, 20, ...Array(25).fill(0)], 3), 3, 1000)
  assert.equal(loss.total, -130)
  assert.equal(loss.pct, -13)
  assert.deepEqual(loss.forecast, { kind: 'add-sales' })
  for (const st of [z, d1, slow, loss]) for (const v of Object.values(st)) if (typeof v === 'number') assert.ok(Number.isFinite(v))
  // no goal: no percentage, no forecast
  const none = goalStats(cumulative([5, 5], 2), 2, null)
  assert.equal(none.pct, null)
  assert.equal(none.forecast, null)
})

test('goalStats: the year (12 months, the current month not in the average)', () => {
  // today in April: Jan 3,000, Feb 2,000, Mar 4,000, Apr so far 1,000; goal 36,000
  const st = goalStats(cumulative([3000, 2000, 4000, 1000, 0, 0, 0, 0, 0, 0, 0, 0], 4), 4, 36000)
  assert.equal(st.total, 10000)
  assert.equal(st.fullSlots, 3)
  assert.equal(st.average, 3000)
  assert.equal(st.left, 9) // April .. December
  assert.equal(st.needed, Math.round((26000 / 9) * 100) / 100)
  // 9,000 + 3,000 a month reaches 36,000 after 9 more months -> month 12
  assert.deepEqual(st.forecast, { kind: 'on', n: 12 })
  assert.deepEqual(goalStats(cumulative([5000, ...Array(11).fill(0)], 1), 1, 36000).forecast, { kind: 'wait' }) // January
  assert.deepEqual(goalStats(cumulative([3000, 2000, 4000, 1000, 0, 0, 0, 0, 0, 0, 0, 0], 4), 4, 40000).forecast, { kind: 'after-end' })
})

test('calendar helpers: 28 to 31 days, leap years, previous month / year', () => {
  assert.equal(daysInMonth(2026, 2), 28)
  assert.equal(daysInMonth(2028, 2), 29)
  assert.equal(daysInMonth(2026, 4), 30)
  assert.equal(daysInMonth(2026, 12), 31)
  assert.equal(previousKey('month', '2027-01'), '2026-12')
  assert.equal(previousKey('month', '2026-10'), '2026-09')
  assert.equal(previousKey('year', '2026'), '2025')
})

test('parseGoalBody: strict (metric, number > 0, at most 10 million, on / off switches)', () => {
  assert.deepEqual(parseGoalBody({ metric: 'revenue', amount: 10000 }), { metric: 'revenue', amount: 10000, alerts: { t50: true, t80: true, t100: true, push: false } })
  assert.equal(parseGoalBody({ metric: 'profit', amount: ' 2500.257 ' }).amount, 2500.26)
  assert.deepEqual(parseGoalBody({ metric: 'profit', amount: 1, alerts: { t50: false, push: true } }).alerts, { t50: false, t80: true, t100: true, push: true })
  for (const bad of [
    null, [], {}, { metric: 'orders', amount: 5 }, { metric: 'revenue', amount: 0 }, { metric: 'revenue', amount: -5 },
    { metric: 'revenue', amount: 'abc' }, { metric: 'revenue', amount: '1e5' }, { metric: 'revenue', amount: NaN },
    { metric: 'revenue', amount: Infinity }, { metric: 'revenue', amount: MAX_AMOUNT + 1 }, { metric: 'revenue', amount: 5, extra: 1 },
    { metric: 'revenue', amount: 5, alerts: { t50: 'yes' } }, { metric: 'revenue', amount: 5, alerts: { t60: true } }, { metric: 'revenue', amount: 5, alerts: [] },
    { metric: 'revenue', amount: { $gt: 0 } },
  ]) assert.throws(() => parseGoalBody(bad), (e) => e.status === 400, JSON.stringify(bad))
})

test('alert text: no customer data, month name and amounts', () => {
  const g = { period: 'month', key: '2026-12', metric: 'revenue', amount: 10000 }
  assert.equal(alertText(g, 50, 5000), 'Monthly goal (December 2026 revenue): 50% reached, QAR 5,000 of QAR 10,000')
  assert.equal(alertText({ ...g, period: 'year', key: '2026', metric: 'profit' }, 100, 12000.5), 'Yearly goal (2026 profit) reached: QAR 12,000.5 of QAR 10,000')
})
