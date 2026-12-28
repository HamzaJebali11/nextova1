// Unit tests: the shared admin date range (Part 1). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRange, compareRange, addMonths, granularity, startOf, endOf, qDayOf, rangeLabel, rangeText, pctChange, daysIn, lastDays } from './dateRange.js'

// "now" = 10 Dec 2026, 12:00 Qatar
const NOW = Date.parse('2026-12-10T09:00:00Z')
const P = (q, o = {}) => parseRange(q, { now: NOW, ...o })
const refused = (q, re) => assert.throws(() => P(q), (e) => e.status === 400 && (!re || re.test(e.message)))

test('Qatar day boundaries: From = 00:00:00.000, To = 23:59:59.999 (UTC+3)', () => {
  assert.equal(startOf('2026-11-10').toISOString(), '2026-11-09T21:00:00.000Z')
  assert.equal(endOf('2026-12-02').toISOString(), '2026-12-02T20:59:59.999Z')
  const r = P({ from: '2026-11-10', to: '2026-12-02' })
  assert.equal(r.start.toISOString(), '2026-11-09T21:00:00.000Z')
  assert.equal(r.end.toISOString(), '2026-12-02T21:00:00.000Z') // exclusive end = the next Qatar midnight
  // a delivery on the last second of 2 Dec (Qatar) is inside, one millisecond later is outside
  const last = new Date('2026-12-02T20:59:59.999Z')
  assert.ok(last >= r.start && last < r.end)
  assert.ok(!(new Date('2026-12-02T21:00:00.000Z') < r.end))
  assert.equal(qDayOf(last), '2026-12-02')
  assert.equal(qDayOf('2026-12-02T21:00:00.000Z'), '2026-12-03')
  assert.equal(r.days, 23)
})

test('compare: previous period of the same length, and the same dates last month (short months use their last day)', () => {
  assert.deepEqual(compareRange('2026-11-10', '2026-12-02', 'previous'), { from: '2026-10-18', to: '2026-11-09' })
  assert.deepEqual(compareRange('2026-12-10', '2026-12-10', 'previous'), { from: '2026-12-09', to: '2026-12-09' })
  assert.deepEqual(compareRange('2026-11-10', '2026-12-02', 'lastMonth'), { from: '2026-10-10', to: '2026-11-02' })
  assert.deepEqual(compareRange('2026-03-29', '2026-03-31', 'lastMonth'), { from: '2026-02-28', to: '2026-02-28' })
  assert.equal(addMonths('2024-03-31', -1), '2024-02-29') // leap year
  assert.equal(addMonths('2026-01-15', -1), '2025-12-15') // over a year change
  assert.equal(compareRange('2026-01-01', '2026-01-31', 'none'), null)
  assert.deepEqual(compareRange('2025-12-20', '2026-01-05', 'previous'), { from: '2025-12-03', to: '2025-12-19' })
})

test('presets and validation: strict, no strings / arrays / objects, From <= To, no future, at most 366 days', () => {
  assert.equal(P({}), null) // no range = the old parameters
  assert.deepEqual(P({}, { fallback: lastDays('10') }) && [P({}, { fallback: lastDays('10') }).from, P({}, { fallback: lastDays('10') }).to], ['2026-12-01', '2026-12-10'])
  refused({ from: '2026-12-05', to: '2026-12-01' }, /after/)
  refused({ from: '2026-12-01', to: '2026-12-11' }, /future/)
  refused({ from: '2023-12-01', to: '2026-12-01' }, /366/) // about 1000 days
  refused({ from: '2025-12-09', to: '2026-12-10' }, /366/) // 367 days
  assert.equal(P({ from: '2025-12-10', to: '2026-12-10' }).days, 366)
  refused({ from: '2026-02-30', to: '2026-03-01' }, /real date/)
  refused({ from: '10/11/2026', to: '2026-12-01' })
  refused({ from: ['2026-12-01'], to: '2026-12-02' }, /single/)
  refused({ from: { $gt: '' }, to: '2026-12-02' }, /single/)
  refused({ from: "2026-12-01' OR 1=1 --", to: '2026-12-02' })
  refused({ from: '2026-12-01', to: '2026-12-02', compare: 'yesterday' }, /compare/)
  refused({ from: '2026-12-01', to: '2026-12-02', compare: ['previous'] }, /single/)
  refused({ from: '2026-12-01' }, /both/)
  refused({ from: 20261201, to: '2026-12-02' }, /single/)
})

test('chart step: daily up to 31 days, weekly up to 180, monthly after', () => {
  // Round 16: up to 62 days daily, up to 730 days weekly, longer monthly
  assert.equal(granularity(1), 'day'); assert.equal(granularity(62), 'day'); assert.equal(granularity(63), 'week')
  assert.equal(granularity(730), 'week'); assert.equal(granularity(731), 'month')
  assert.equal(daysIn('2025-12-31', '2026-01-01'), 2)
})

test('labels and % change (n/a instead of infinity)', () => {
  const r = P({ from: '2026-11-10', to: '2026-12-02', compare: 'previous' })
  assert.equal(rangeLabel(r, 'delivered'), '10 Nov - 2 Dec 2026 (23 days) | by delivery date | compared with 18 Oct - 9 Nov 2026')
  assert.equal(rangeText('2025-12-20', '2026-01-05'), '20 Dec 2025 - 5 Jan 2026 (17 days)')
  assert.equal(rangeText('2026-12-10', '2026-12-10'), '10 Dec 2026 (1 day)')
  assert.equal(pctChange(10, 0), null)
  assert.equal(pctChange(0, 0), null)
  assert.equal(pctChange(150, 100), 50)
  assert.equal(pctChange(-50, -100), 50)
})

test('Round 16: all=1 (All time) lifts the 366-day limit, turns compare off and labels the range', () => {
  const now = Date.parse('2026-12-28T09:00:00Z')
  const r = parseRange({ from: '2024-10-12', to: '2026-12-28', all: '1', compare: 'previous' }, { now })
  assert.equal(r.all, true); assert.equal(r.compare, 'none'); assert.equal(r.prev, null)
  assert.equal(r.days, 808); assert.equal(r.granularity, 'month')
  assert.match(rangeLabel(r), /^All time \(since 12 Oct 2024\)/)
  assert.throws(() => parseRange({ from: '2024-10-12', to: '2026-12-28' }, { now }), /at most 366/) // without all=1: the old limit
  assert.throws(() => parseRange({ from: '2026-01-01', to: '2026-01-02', all: 'yes' }, { now }), /all must be/)
  assert.throws(() => parseRange({ from: '2026-01-01', to: '2026-01-02', all: ['1'] }, { now }), /single value/)
  assert.throws(() => parseRange({ from: '2026-01-01', to: '2027-01-02', all: '1' }, { now }), /future/)
})
