// BEST PERIODS (utils/bestPeriods.js): the pure parts. Qatar days, Sunday-Saturday weeks, quarters, ties, in progress.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDays, buildWeeks, buildMonths, buildQuarters, buildYears, buildWeekdays, sumDays, pick, eligible, parseQuery, weekLabel, weekStart, monthEnd } from './bestPeriods.js'

const F = (o) => new Map(Object.entries(o).map(([k, v]) => [k, { revenue: 0, orders: 0, pieces: 0, baseCost: 0, delivery: 0, adSpend: 0, ...v }]))

test('calendar: Sunday-Saturday weeks, month ends, leap years', () => {
  assert.equal(weekStart('2026-12-27'), '2026-12-27') // a Sunday
  assert.equal(weekStart('2026-12-26'), '2026-12-20') // Saturday -> the Sunday before
  assert.equal(monthEnd(2024, 2), '2024-02-29')
  assert.equal(monthEnd(2026, 2), '2026-02-28')
  assert.equal(monthEnd(2026, 12), '2026-12-31')
  assert.equal(weekLabel('2026-12-14', '2026-12-20'), 'Dec 14-20')
  assert.equal(weekLabel('2026-11-29', '2026-12-05'), 'Nov 29-Dec 5')
})

test('month view: weeks crossing the month edge are cut and marked partial', () => {
  const w = buildWeeks(F({}), '2026-12-01', '2026-12-31', '2027-01-10')
  assert.equal(w.length, 5)
  assert.deepEqual([w[0].from, w[0].to, w[0].partial, w[0].label], ['2026-12-01', '2026-12-05', true, 'Dec 1-5'])
  assert.deepEqual([w[1].from, w[1].to, w[1].partial], ['2026-12-06', '2026-12-12', false])
  assert.deepEqual([w[4].from, w[4].to, w[4].partial, w[4].label], ['2026-12-27', '2026-12-31', true, 'Dec 27-31'])
})

test('Saturday / Sunday boundary: Saturday closes a week, Sunday opens the next', () => {
  const f = F({ '2026-12-12': { orders: 1, revenue: 10 }, '2026-12-13': { orders: 2, revenue: 20 } }) // Sat, Sun
  const w = buildWeeks(f, '2026-12-01', '2026-12-31', '2027-01-10')
  assert.equal(w[1].orders, 1) // Dec 6-12
  assert.equal(w[2].orders, 2) // Dec 13-19
})

test('quarters: Q1 Jan-Mar ... Q4 Oct-Dec; months and years add up', () => {
  const f = F({ '2026-03-31': { orders: 1, revenue: 100 }, '2026-04-01': { orders: 1, revenue: 50 }, '2026-12-31': { orders: 1, revenue: 5 } })
  const q = buildQuarters(f, '2026-01-01', '2026-12-31', '2027-02-01')
  assert.deepEqual(q.map((x) => [x.key, x.from, x.to, x.revenue]), [['2026-Q1', '2026-01-01', '2026-03-31', 100], ['2026-Q2', '2026-04-01', '2026-06-30', 50], ['2026-Q3', '2026-07-01', '2026-09-30', 0], ['2026-Q4', '2026-10-01', '2026-12-31', 5]])
  const m = buildMonths(f, '2026-01-01', '2026-12-31', '2027-02-01')
  assert.equal(m.length, 12) // empty months are still there
  assert.equal(m[1].orders, 0)
  assert.equal(buildYears(f, '2026-01-01', '2026-12-31', '2027-02-01')[0].revenue, 155)
})

test('profit = revenue - base cost - delivery - ad spend; negative stays negative; never NaN', () => {
  const f = F({ '2026-05-01': { revenue: 100, baseCost: 40, delivery: 10, adSpend: 80, orders: 1, pieces: 2 } })
  const s = sumDays(f, '2026-05-01', '2026-05-31')
  assert.equal(s.profit, -30)
  assert.equal(s.pieces, 2)
  const e = sumDays(F({}), '2026-05-01', '2026-05-31')
  assert.deepEqual([e.profit, e.revenue, e.orders], [0, 0, 0])
})

test('in progress / future, and "hide periods in progress"', () => {
  const m = buildMonths(F({ '2026-12-05': { orders: 9, revenue: 900 } }), '2026-01-01', '2026-12-31', '2026-12-27')
  assert.equal(m[11].status, 'current')
  assert.equal(m[10].status, 'past')
  assert.equal(eligible(m, { hide: true }).length, 11)
  assert.equal(eligible(m, { hide: false }).length, 12)
  // before the store's first day: never "weakest"
  assert.equal(eligible(m, { hide: true, first: '2026-06-15' }).length, 6)
  const future = buildMonths(F({}), '2027-01-01', '2027-12-31', '2026-12-27')
  assert.equal(eligible(future, { hide: false }).length, 0)
})

test('ties: the first one wins, the others are listed; weakest = lowest (negative included)', () => {
  const list = [{ label: 'A', profit: 5 }, { label: 'B', profit: 9 }, { label: 'C', profit: 9 }, { label: 'D', profit: -3 }]
  const b = pick(list, 'profit')
  assert.equal(b.period.label, 'B')
  assert.deepEqual(b.tieWith, ['C'])
  assert.equal(pick(list, 'profit', true).period.label, 'D')
  assert.equal(pick([], 'profit'), null)
})

test('weekdays: totals per weekday with the number of days', () => {
  const days = buildDays(F({ '2026-12-04': { orders: 2, revenue: 20 }, '2026-12-11': { orders: 1, revenue: 10 } }), '2026-12-01', '2026-12-31', '2027-01-05')
  const wd = buildWeekdays(days)
  assert.equal(wd[5].label, 'Friday')
  assert.equal(wd[5].orders, 3)
  assert.equal(wd[5].days, 4) // Dec 2026 has 4 Fridays
  assert.equal(wd[2].days, 5) // and 5 Tuesdays
})

test('the query is strict', () => {
  assert.deepEqual(parseQuery({}, '2026-12-27'), { view: 'year', year: 2026 })
  assert.deepEqual(parseQuery({ view: 'month' }, '2026-12-27'), { view: 'month', month: '2026-12' })
  assert.deepEqual(parseQuery({ view: 'month', month: '2026-02' }, '2026-12-27'), { view: 'month', month: '2026-02' })
  assert.deepEqual(parseQuery({ view: 'all' }, '2026-12-27'), { view: 'all' })
  for (const bad of [{ view: 'week' }, { year: '26' }, { year: ['2026'] }, { view: 'month', month: '2026-13' }, { view: 'month', month: { $gt: '' } }, { view: 'all', year: '2026' }, { evil: '1' }, { year: '1999' }]) {
    assert.throws(() => parseQuery(bad, '2026-12-27'), (e) => e.status === 400, JSON.stringify(bad))
  }
})
