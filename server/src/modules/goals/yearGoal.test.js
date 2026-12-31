// Unit tests: the yearly profit goal rules (yearGoal.js). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shortAmount, signedShort, money, monthKind, monthLabel, monthReached, yearTotals, messageOf, parseYearGoal, yearAlertText, monthAlertText, MINUS } from './yearGoal.js'

// the example of the brief: 120,000 a year, Jan..Jun finished, July in progress (4,900 so far)
const PROFITS = [8200, 10400, 10000, 12600, 11100, 13400]
const months = (cur = 7, curProfit = 4900, list = PROFITS) => Array.from({ length: 12 }, (_, i) => {
  const m = i + 1
  return { month: m, profit: m < cur ? (list[i] ?? 0) : m === cur ? curProfit : 0, state: m < cur ? 'past' : m === cur ? 'current' : 'future' }
})

test('short labels: whole numbers under 1,000, k with one decimal, M for millions, a real minus sign', () => {
  assert.deepEqual([shortAmount(400), shortAmount(999.4), shortAmount(999.6), shortAmount(2600), shortAmount(10000), shortAmount(14240), shortAmount(1250000)], ['400', '999', '1k', '2.6k', '10k', '14.2k', '1.3M'])
  assert.deepEqual([signedShort(2600), signedShort(-1800), signedShort(400), signedShort(0)], ['+2.6k', `${MINUS}1.8k`, '+400', '0'])
  assert.equal(money(13400), 'QAR 13,400')
  assert.equal(money(-14200.4), `${MINUS}QAR 14,200`)
  assert.equal(money(10000, 'ar'), '\u206610,000 ر.ق\u2069')
})

test('status with the margin: above / on / below, the month in progress, upcoming', () => {
  assert.equal(monthKind(10100, 10000, 100, 'past'), 'on')
  assert.equal(monthKind(9900, 10000, 100, 'past'), 'on')
  assert.equal(monthKind(10100.01, 10000, 100, 'past'), 'above')
  assert.equal(monthKind(9899.99, 10000, 100, 'past'), 'below')
  assert.equal(monthKind(10000, 10000, 0, 'past'), 'on')
  assert.equal(monthKind(50000, 10000, 100, 'current'), 'prog')
  assert.equal(monthKind(0, 10000, 100, 'future'), 'none')
  assert.deepEqual([monthLabel('above', 12600, 10000), monthLabel('below', 8200, 10000), monthLabel('on', 10050, 10000), monthLabel('prog', 4900, 10000), monthLabel('none', 0, 10000)], ['+2.6k', `${MINUS}1.8k`, '±0', '4.9k', ''])
  // a purchase month (negative profit): the bar goes down, the label is the difference
  assert.equal(monthLabel(monthKind(-4200, 10000, 100, 'past'), -4200, 10000), `${MINUS}14.2k`)
  assert.equal(monthLabel('prog', -1200, 10000), `${MINUS}1.2k`)
})

test('the brief example: colours, labels and totals', () => {
  const v = yearTotals(months(), 120000, 100)
  assert.deepEqual(v.months.map((m) => m.kind), ['below', 'above', 'on', 'above', 'above', 'above', 'prog', 'none', 'none', 'none', 'none', 'none'])
  assert.deepEqual(v.months.slice(0, 7).map((m) => m.label), [`${MINUS}1.8k`, '+400', '±0', '+2.6k', '+1.1k', '+3.4k', '4.9k'])
  const t = v.totals
  assert.equal(t.target, 10000)
  assert.equal(t.done, 6, 'the current month never counts as completed')
  assert.equal(t.completed, 65700)
  assert.equal(t.total, 70600, 'the big number: every month so far, July included')
  assert.equal(t.pace, 60000, 'where you should be by now')
  assert.equal(t.ahead, 5700)
  assert.equal(t.average, 10950)
  assert.equal(t.left, 6)
  assert.equal(t.needed, 9050, '(120,000 - 65,700) / 6')
  assert.equal(t.forecast, 131400, '65,700 + 10,950 x 6')
  assert.equal(t.pct, 58.8)
  assert.equal(t.marker, 0.5)
  assert.deepEqual(t.counts, { above: 4, on: 1, below: 1 })
  assert.deepEqual(t.best, { month: 6, profit: 13400 })
})

test('messages: last finished month above / on / below, plus the month in progress when it passed its target', () => {
  let m = messageOf(yearTotals(months(), 120000, 100), 120000)
  assert.equal(m.tone, 'green')
  assert.equal(m.en, 'Congratulations! June profit was QAR 13,400, QAR 3,400 above the QAR 10,000 target. The extra stays in your yearly total.')
  assert.match(m.ar, /^مبروك! كان ربح يونيو/)
  m = messageOf(yearTotals(months(4), 120000, 100), 120000)
  assert.equal(m.tone, 'blue')
  assert.equal(m.en, 'March hit its target: QAR 10,000, right on QAR 10,000.')
  m = messageOf(yearTotals(months(2), 120000, 100), 120000)
  assert.equal(m.tone, 'neutral')
  assert.equal(m.en, 'January was QAR 1,800 below the QAR 10,000 target. The monthly target stays the same; your yearly total keeps counting.')
  m = messageOf(yearTotals(months(7, 11200), 120000, 100), 120000)
  assert.equal(m.en.split('. ').pop(), 'July has already passed its target: QAR 11,200 so far, QAR 1,200 above QAR 10,000.')
  assert.equal(m.current, 7)
  // January: nothing finished yet, nothing passed: no message; passed: only the current line
  assert.equal(messageOf(yearTotals(months(1, 300), 120000, 100), 120000), null)
  assert.match(messageOf(yearTotals(months(1, 10000), 120000, 100), 120000).en, /^January has already passed its target/)
  assert.equal(messageOf(yearTotals(months(), 0, 100), 0), null)
})

test('edge cases: no goal, goal not divisible by 12, reached, a past year, a future year, the first day', () => {
  const none = yearTotals(months(), 0, 100)
  assert.equal(none.totals.needed, null)
  assert.equal(none.totals.pct, null)
  assert.ok(none.months.every((m) => m.label === ''))
  const odd = yearTotals(months(), 100001, 100)
  assert.equal(odd.totals.targetRounded, 8333)
  assert.equal(odd.totals.target, 8333.42, 'the exact target (2 decimals) for the totals')
  assert.equal(odd.totals.pace, 50000.5)
  const won = yearTotals(months(7, 60000), 120000, 100)
  assert.equal(won.totals.reached, true)
  assert.equal(won.totals.needed, null)
  const past = yearTotals(Array.from({ length: 12 }, (_, i) => ({ month: i + 1, profit: 10000, state: 'past' })), 120000, 100)
  assert.deepEqual([past.totals.done, past.totals.left, past.totals.needed, past.totals.forecast, past.totals.reached], [12, 0, null, 120000, true])
  const future = yearTotals(Array.from({ length: 12 }, (_, i) => ({ month: i + 1, profit: 0, state: 'future' })), 120000, 100)
  assert.deepEqual([future.totals.done, future.totals.total, future.totals.average, future.totals.forecast, future.totals.needed], [0, 0, null, null, 10000])
  // 1 January: the current month at 0, nothing completed, needed = goal / 12
  const jan = yearTotals(months(1, 0), 120000, 100)
  assert.deepEqual([jan.totals.progress, jan.totals.marker, jan.totals.needed, jan.totals.forecast], [0, 0, 10000, null])
  // a big negative month: no NaN anywhere
  const neg = yearTotals(months(3, 0, [-4200, 9999999]), 120000, 100)
  assert.ok(Object.values(neg.totals).every((x) => x === null || typeof x === 'object' || typeof x === 'boolean' || Number.isFinite(x)))
  assert.equal(monthReached(10000, 10000), true)
  assert.equal(monthReached(9999.99, 10000), false)
})

test('strict input: whole numbers, the maximum, the margin 0..1000, the year range, unknown fields', () => {
  const o = { maxYear: 2027 }
  assert.deepEqual(parseYearGoal({ year: 2027, amount: '120,000', margin: 100 }, o), { year: 2027, amount: 120000, margin: 100 })
  assert.deepEqual(parseYearGoal({ year: '2026', amount: 5000 }, o), { year: 2026, amount: 5000, margin: 100 })
  for (const b of [{ year: 2027, amount: 0 }, { year: 2027, amount: -5 }, { year: 2027, amount: 12.5 }, { year: 2027, amount: '1e5' }, { year: 2027, amount: 10000001 },
    { year: 2028, amount: 5 }, { year: 1999, amount: 5 }, { year: 2027, amount: 5, margin: 1001 }, { year: 2027, amount: 5, margin: -1 }, { year: 2027, amount: 5, extra: 1 }, null, []]) {
    assert.ok(parseYearGoal(b, o).error, JSON.stringify(b))
  }
})

test('alert texts in English and Arabic', () => {
  assert.equal(yearAlertText(2027, 50, 60000, 120000), 'Yearly profit goal 2027: 50% reached, QAR 60,000 of QAR 120,000')
  assert.equal(yearAlertText(2027, 100, 121000, 120000), 'Yearly profit goal 2027 reached: QAR 121,000 of QAR 120,000')
  assert.equal(monthAlertText(7, 10400, 10000), 'July profit target reached: QAR 10,400 of QAR 10,000')
  assert.match(monthAlertText(7, 10400, 10000, 'ar'), /^تحقق هدف ربح يوليو/)
  assert.match(yearAlertText(2027, 80, 96000, 120000, 'ar'), /الهدف السنوي للربح 2027/)
})
