// Unit tests: Dashboard period buttons (Task 5e) and best-seller ranges (Task 5c). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { periodSpan } from '../modules/analytics/analytics.routes.js'
import { bestSellerRange } from '../modules/analytics/charts.js'

test('Day = today from 00:00 Qatar vs yesterday; Week = Saturday to today vs the same days last week', () => {
  assert.deepEqual(periodSpan('day', '2026-12-08'), { from: '2026-12-08', to: '2026-12-09', prevFrom: '2026-12-07', prevTo: '2026-12-08', label: 'today (from 00:00 Qatar time)', prevLabel: 'yesterday' })
  const w = periodSpan('week', '2026-12-08') // Tuesday
  assert.equal(w.from, '2026-12-05') // Saturday
  assert.equal(w.prevFrom, '2026-11-28')
  assert.equal(w.prevTo, '2026-12-02') // 4 days: Sat, Sun, Mon, Tue
  assert.equal(periodSpan('week', '2026-12-05').from, '2026-12-05') // a Saturday starts its own week
  assert.equal(periodSpan('week', '2026-12-11').from, '2026-12-05') // Friday ends it
})

test('Month = this calendar month vs the same days of last month (never past its end)', () => {
  assert.deepEqual([periodSpan('month', '2026-12-08').from, periodSpan('month', '2026-12-08').prevFrom, periodSpan('month', '2026-12-08').prevTo], ['2026-12-01', '2026-11-01', '2026-11-09'])
  const m = periodSpan('month', '2026-03-31')
  assert.deepEqual([m.prevFrom, m.prevTo], ['2026-02-01', '2026-03-01']) // February has 28 days
  assert.equal(periodSpan('month', '2026-01-15').prevFrom, '2025-12-01')
})

test('best seller ranges: this month, last month, last 30 days, each with the period before', () => {
  assert.deepEqual(bestSellerRange('month', '2026-12-08'), { from: '2026-12-01', to: '2026-12-09', prevFrom: '2026-11-01', prevTo: '2026-12-01', label: 'this month', prevLabel: 'last month' })
  assert.deepEqual(bestSellerRange('last', '2026-01-10').from, '2025-12-01')
  const d = bestSellerRange('30d', '2026-12-08')
  assert.deepEqual([d.from, d.to, d.prevFrom, d.prevTo], ['2026-11-09', '2026-12-09', '2026-10-10', '2026-11-09'])
})
