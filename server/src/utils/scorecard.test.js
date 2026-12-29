import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_RULES, parseRules, rulesOf, verdictOf } from './scorecard.js'
import { comparator, viewOf } from '../modules/scorecard/scorecard.js'

// a product with enough data, a winner, cheap ads and few returns (a Scale) unless a test changes it
const base = {
  noPurchase: false, price: 45, avgPrice: 45, unitCost: 18, profitPerPiece: 5, recoveredPct: 120,
  deliveredOrders: 6, returnedOrders: 0, closedOrders: 6, returnRate: 0, adSpend: 30, adPerOrder: 5, stock: 40, daysLeft: 40,
}
const v = (patch, rules) => verdictOf({ ...base, ...patch }, rules)

test('0: no purchase record -> Add purchase cost, nothing guessed', () => {
  const r = v({ noPurchase: true, adSpend: 999, deliveredOrders: 0 })
  assert.equal(r.verdict, 'add_cost')
  assert.equal(r.reason.en, 'No purchase recorded, so cost and profit cannot be judged')
})

test('1a: ad spend >= 2 x price with 0 delivered orders -> Stop', () => {
  const r = v({ deliveredOrders: 0, closedOrders: 0, returnRate: null, adSpend: 112.5, adPerOrder: null, price: 45 })
  assert.equal(r.verdict, 'stop')
  assert.equal(r.reason.en, 'Spent QAR 112.5 (2.5x the price) with 0 delivered orders')
  // 1.9 x the price: not yet
  assert.notEqual(v({ deliveredOrders: 0, closedOrders: 0, returnRate: null, adSpend: 85.5, adPerOrder: null }).verdict, 'stop')
  // no spend at all, nothing delivered: never a Stop
  assert.equal(v({ deliveredOrders: 0, closedOrders: 0, returnRate: null, adSpend: 0, adPerOrder: null }).verdict, 'keep')
})

test('1b: 12 of 30 closed orders returned (40%) -> Stop with the numbers', () => {
  const r = v({ deliveredOrders: 18, returnedOrders: 12, closedOrders: 30, returnRate: 40 })
  assert.equal(r.verdict, 'stop')
  assert.equal(r.reason.en, 'Return rate is 40% (12 of 30 orders)')
  // fewer closed orders than the minimum: no judgement on returns
  assert.notEqual(v({ deliveredOrders: 2, returnedOrders: 2, closedOrders: 4, returnRate: 50 }).verdict, 'stop')
})

test('1c: ads cost per order above what a piece earns -> Stop', () => {
  const r = v({ adPerOrder: 29.2, adSpend: 175.2, avgPrice: 45, unitCost: 27 })
  assert.equal(r.verdict, 'stop')
  assert.equal(r.reason.en, 'Ads cost QAR 29.2 per order, more than the QAR 18 you earn per piece')
})

test('2: a winner with <= 7 days of stock (or none) -> Restock; a loser does not', () => {
  assert.equal(v({ stock: 3, daysLeft: 3 }).reason.en, 'Winner with about 3 days of stock left')
  assert.equal(v({ stock: 0, daysLeft: 0 }).verdict, 'restock')
  assert.equal(v({ stock: 3, daysLeft: 3, profitPerPiece: -2, recoveredPct: 80 }).verdict, 'keep')
})

test('3: Scale needs all four; 4: Keep testing gives the right reason', () => {
  assert.equal(v({}).verdict, 'scale')
  assert.equal(v({}).reason.en, 'Recovered 120%, returns 0%, ads QAR 5 per order')
  assert.equal(v({ deliveredOrders: 2, closedOrders: 2 }).reason.en, 'Not enough data yet (2 delivered orders)')
  assert.equal(v({ returnedOrders: 2, closedOrders: 8, returnRate: 25 }).reason.en, 'Profitable but returns are high (25%)')
  assert.equal(v({ adPerOrder: 18, avgPrice: 33, unitCost: 10 }).reason.en, 'Ads are expensive (QAR 18 per order, 55% of the price)')
  assert.equal(v({ profitPerPiece: -1, recoveredPct: 74 }).reason.en, 'Still paying back (recovered 74%)')
  assert.match(v({ profitPerPiece: -1, recoveredPct: 74 }).reason.ar, /74%/)
})

test('rules: a changed threshold changes the verdict; broken saved values fall back to the defaults', () => {
  assert.equal(v({ deliveredOrders: 6, closedOrders: 6 }, { minOrders: 10 }).verdict, 'keep')
  assert.deepEqual(rulesOf({ minOrders: -3, returnRateStop: 'x', adCostShare: 500 }), DEFAULT_RULES)
  assert.deepEqual(rulesOf(undefined), DEFAULT_RULES)
})

test('parseRules: strict, limits, whole numbers, Scale <= Stop return rate', () => {
  assert.deepEqual(parseRules({ ...DEFAULT_RULES, minOrders: '8' }), { ...DEFAULT_RULES, minOrders: 8 })
  for (const bad of [null, [], { ...DEFAULT_RULES, minOrders: 2.5 }, { ...DEFAULT_RULES, returnRateStop: 0 }, { ...DEFAULT_RULES, returnRateStop: 101 },
    { ...DEFAULT_RULES, adCostShare: -1 }, { ...DEFAULT_RULES, restockDays: '1e3' }, { ...DEFAULT_RULES, x: 1 }, { ...DEFAULT_RULES, returnRateOk: 50 },
    { stopSpendMultiple: 2 }]) {
    assert.throws(() => parseRules(bad), (e) => e.status === 400, JSON.stringify(bad))
  }
})

test('sorting: n/a always last in both directions; default = verdict priority then profit per piece', () => {
  const rows = [
    { name: 'a', verdict: 'keep', profitPerPiece: 2, recoveredPct: null, archived: false, type: 'normal', nameAr: '', slug: 'a' },
    { name: 'b', verdict: 'stop', profitPerPiece: -1, recoveredPct: 50, archived: false, type: 'test', nameAr: '', slug: 'b' },
    { name: 'c', verdict: 'stop', profitPerPiece: 4, recoveredPct: 150, archived: false, type: 'normal', nameAr: '', slug: 'c' },
    { name: 'd', verdict: 'add_cost', profitPerPiece: null, recoveredPct: null, archived: false, type: 'normal', nameAr: '', slug: 'd' },
    { name: 'e', verdict: 'scale', profitPerPiece: 9, recoveredPct: 200, archived: true, type: 'normal', nameAr: '', slug: 'e' },
  ]
  assert.deepEqual([...rows].sort(comparator()).map((r) => r.name), ['c', 'b', 'e', 'a', 'd'])
  assert.deepEqual([...rows].sort(comparator('recovered', 'asc')).map((r) => r.name), ['b', 'c', 'e', 'a', 'd'])
  assert.deepEqual([...rows].sort(comparator('recovered', 'desc')).map((r) => r.name), ['e', 'c', 'b', 'a', 'd'])
  const view = viewOf(rows, { types: ['normal'] })
  assert.deepEqual(view.list.map((r) => r.name), ['c', 'a', 'd']) // archived hidden by default
  assert.deepEqual(view.counts, { stop: 1, restock: 0, scale: 0, keep: 1, add_cost: 1 })
  assert.equal(viewOf(rows, { archived: true, verdicts: ['scale'] }).list[0].name, 'e')
})

test('R19: only test purchases recorded -> Add purchase cost, with its own reason', () => {
  const v = verdictOf({ ...base, noPurchase: true, onlyTest: true }, DEFAULT_RULES)
  assert.deepEqual([v.verdict, v.key, v.reason.en], ['add_cost', 'only_test', 'Only test purchases recorded'])
})
