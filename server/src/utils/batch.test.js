// Unit tests: batch profit per product (Task 2 definitions). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batchOf, batchBaseOf, purchaseDayOf, trackerOf, currentPiecePrice } from './batch.js'

test('the example: 10 bought at QAR 1, 3 delivered at QAR 2 -> full profit 6 - 10 = -4', () => {
  const b = batchOf({ price: 2, costPrice: 1, unitsPurchased: 10, stock: 7 }, 0, { units: 3, revenue: 6 })
  assert.deepEqual([b.unitsPurchased, b.unitsDelivered, b.revenue, b.fullCost, b.unitCost, b.unitProfit, b.fullProfit, b.stock], [10, 3, 6, 10, 1, 1, -4, 7])
})

test('ad spend is in the full cost and in the unit cost', () => {
  const b = batchOf({ price: 50, costPrice: 10, unitsPurchased: 100 }, 200, { units: 30, revenue: 1500 })
  assert.equal(b.fullCost, 1200) // 10 x 100 + 200
  assert.equal(b.unitCost, 12) // 1200 / 100
  assert.equal(b.unitProfit, 38)
  assert.equal(b.fullProfit, 300) // 1500 - 1200
})

test('no sales yet: full profit = - full cost; units purchased empty = stock + sold', () => {
  const b = batchOf({ price: 20, costPrice: 5, stock: 8, soldCount: 2 }, 0, {})
  assert.equal(b.unitsPurchased, 10)
  assert.equal(b.unitsPurchasedIsDefault, true)
  assert.equal(b.fullProfit, -50)
})

test('delivered add-ons: their revenue counts, their saved cost too', () => {
  const b = batchOf({ price: 69, costPrice: 20, unitsPurchased: 10 }, 0, { units: 2, revenue: 120, addonRevenue: 30, addonCost: 18 })
  assert.equal(b.revenue, 150)
  assert.equal(b.fullCost, 218) // 200 + 18
  assert.equal(b.fullProfit, -68)
})

test('variant costs with one "units purchased": split by stock + units ordered, marked estimated', () => {
  const p = { price: 120, costPrice: 25, unitsPurchased: 100, variants: [{ name: 'Family', cost: 30, stock: 30 }, { name: 'Travel', cost: 50, stock: 40 }] }
  const b = batchOf(p, 0, { units: 0, revenue: 0 }, { Family: 30, Travel: 0 }) // weights 60 and 40
  assert.equal(b.estimated, true)
  assert.equal(b.baseCostTotal, 3800) // (30 x 60 + 50 x 40) / 100 x 100
  const plain = batchOf({ price: 10, costPrice: 4, unitsPurchased: 5, variants: [{ name: 'Red', stock: 2 }] }, 0, {})
  assert.equal(plain.estimated, false) // variants without their own cost: the product cost, nothing estimated
  assert.equal(plain.fullCost, 20)
})

// ---- Round 16: the batch tracker (the worked example of the request) ----
const P = { price: 20, costPrice: 10, unitsPurchased: 10, stock: 0 }
const track = (delivered, ads = 0) => {
  const b = batchOf(P, ads, { units: delivered, revenue: delivered * 20 })
  return { b, t: trackerOf(b, { price: currentPiecePrice(P) }) }
}

test('tracker: 5 delivered, no ads -> profit 0, recovered 100%, break-even reached', () => {
  const { b, t } = track(5)
  assert.equal(b.baseCostTotal, 100)
  assert.equal(t.profit, 0); assert.ok(Object.is(t.profitPerPiece, 0)) // never -0
  assert.equal(t.recoveredPct, 100); assert.equal(t.status, 'reached'); assert.equal(t.piecesToBreakEven, 0)
})
test('tracker: 6 delivered -> +20, +2.00 per piece purchased', () => {
  const { t } = track(6)
  assert.equal(t.profit, 20); assert.equal(t.profitPerPiece, 2); assert.equal(t.status, 'reached')
})
test('tracker: ads 30, 6 delivered -> -10, -1.00, 92.3%, sell 1 more piece', () => {
  const { b, t } = track(6, 30)
  assert.equal(b.fullCost, 130); assert.equal(t.profit, b.fullProfit); assert.equal(t.profit, -10)
  assert.equal(t.profitPerPiece, -1); assert.equal(t.recoveredPct, 92.3); assert.equal(t.stillToRecover, 10)
  assert.equal(t.piecesToBreakEven, 1); assert.equal(t.status, 'recovering')
  assert.equal(t.allInCostPerPiece, 13); assert.equal(t.avgPrice, 20); assert.equal(t.breakEvenPieces, 6.5)
  assert.equal(t.projectedProfit, 70) // 20 x 10 - 130
})
test('tracker: ads 30, 7 delivered -> +10, +1.00, break-even reached at piece 7', () => {
  const { t } = track(7, 30)
  assert.equal(t.profit, 10); assert.equal(t.profitPerPiece, 1); assert.equal(t.status, 'reached'); assert.equal(t.breakEvenPiece, 7)
})
test('tracker edge cases: no purchase, nothing delivered, no cost, a return lowers revenue', () => {
  const none = trackerOf(batchOf({ price: 20, costPrice: 10, unitsPurchased: 0, stock: 0 }, 0, {}), { price: 20 })
  assert.equal(none.status, 'no-purchase'); assert.equal(none.profitPerPiece, undefined)
  for (const v of Object.values(none)) if (typeof v === 'number') assert.ok(Number.isFinite(v))
  const fresh = trackerOf(batchOf(P, 0, {}), { price: 20 })
  assert.equal(fresh.priceIsCurrent, true); assert.equal(fresh.avgPrice, 20); assert.equal(fresh.piecesToBreakEven, 5)
  const free = trackerOf(batchOf({ price: 20, costPrice: 0, unitsPurchased: 10, stock: 10 }, 0, {}), { price: 20 })
  assert.equal(free.recoveredPct, null) // C = 0: n/a
  // a delivered order returned later leaves the delivered revenue: 7 -> 6 delivered
  assert.equal(track(7, 30).t.profit - track(6, 30).t.profit, 20)
})
test('tracker: bundle-only products use the preselected bundle price per piece', () => {
  const p = { bundleOnly: true, price: 30, presetBundle: 3, packs: [{ qty: 1, price: 30 }, { qty: 3, price: 75 }] }
  assert.equal(currentPiecePrice(p), 25)
  assert.equal(currentPiecePrice({ ...p, presetBundle: 0 }), 30) // 0 = first available
  assert.equal(currentPiecePrice({ price: 12 }), 12)
})

// ---- Round 17: base cost = the WHOLE purchased batch (unit cost x units purchased), never the pieces delivered
test('batchBaseOf: unit cost x units purchased, exact (10.56 x 100 = 1,056)', () => {
  const b = batchBaseOf({ costPrice: 10.56, unitsPurchased: 100, stock: 3, soldCount: 97 })
  assert.equal(Math.round(b.baseBatch * 100) / 100, 1056)
  assert.equal(b.units, 100)
  // the same base whatever was delivered: 0, 97 or 100 pieces
  for (const units of [0, 97, 100]) assert.equal(batchOf({ costPrice: 10.56, unitsPurchased: 100 }, 0, { units }).baseCostTotal, 1056)
})
test('batchOf: 10 bought at 10, 9 sold at 20: base 100 (not 90), profit 80', () => {
  const b = batchOf({ costPrice: 10, unitsPurchased: 10, price: 20 }, 0, { units: 9, revenue: 180 })
  assert.equal(b.baseCostTotal, 100)
  assert.equal(b.fullProfit, 80)
})
test('batchOf: bought, nothing sold: profit = -(base + ads); no purchase: base 0, never NaN', () => {
  const b = batchOf({ costPrice: 10.56, unitsPurchased: 100 }, 50, {})
  assert.equal(b.fullProfit, -1106)
  const none = batchOf({}, 0, {})
  assert.equal(none.baseCostTotal, 0)
  assert.equal(none.fullProfit, 0)
  assert.equal(trackerOf(none).status, 'no-purchase')
})
test('purchaseDayOf: the purchase date, else the day the product was added (Qatar)', () => {
  assert.equal(purchaseDayOf({ batchPurchasedOn: '2026-12-01', createdAt: new Date('2026-11-01T00:00:00Z') }), '2026-12-01')
  assert.equal(purchaseDayOf({ createdAt: new Date('2026-11-30T22:30:00Z') }), '2026-12-01') // 01:30 in Qatar
  assert.equal(purchaseDayOf({}), null)
})

// ---- Round 19: "Real purchase" / "Test only" ----
test('R19: a mixed batch counts only the real purchase (A 10 x 10.56 real, B 100 x 7 test only)', () => {
  const p = { price: 50, costPrice: 10.56, unitsPurchased: 10, stock: 110, purchases: [{ _id: 'b', units: 100, unitCost: 7, purchasedOn: '2026-01-02', countsInCost: false, addedToStock: true }] }
  const b = batchOf(p, 40, { units: 3, revenue: 150 })
  assert.deepEqual([b.unitsPurchased, Math.round(b.baseCostTotal * 100) / 100, b.fullCost, b.fullProfit, b.excludedBaseCost, b.excludedUnits, b.onlyTest], [10, 105.6, 145.6, 4.4, 700, 100, false])
})
test('R19: no flag = real (older records); a real added purchase counts with its own unit cost', () => {
  assert.equal(batchBaseOf({ costPrice: 2, unitsPurchased: 5 }).baseBatch, 10)
  const b = batchBaseOf({ costPrice: 2, unitsPurchased: 5, purchases: [{ _id: 'x', units: 3, unitCost: 4, purchasedOn: '2026-01-02' }] })
  assert.deepEqual([b.baseBatch, b.units, b.testBase], [22, 8, 0])
})
test('R19: only test purchases: 0 units, 0 base cost, never NaN; the tracker says no purchase', () => {
  const b = batchOf({ price: 30, costPrice: 20, unitsPurchased: 5, purchaseCountsInCost: false }, 0, { units: 0, revenue: 0 })
  assert.deepEqual([b.unitsPurchased, b.baseCostTotal, b.onlyTest, Number.isFinite(b.fullProfit)], [0, 0, true, true])
  assert.equal(trackerOf(b, { price: 30 }).status, 'no-purchase')
})
test('R19: the stock + sold estimate never counts the units an added purchase put into the stock', () => {
  const b = batchBaseOf({ costPrice: 1, stock: 105, soldCount: 5, purchases: [{ _id: 'x', units: 100, unitCost: 7, purchasedOn: '2026-01-02', countsInCost: false, addedToStock: true }] })
  assert.deepEqual([b.units, b.baseBatch, b.testUnits], [10, 10, 100])
})
