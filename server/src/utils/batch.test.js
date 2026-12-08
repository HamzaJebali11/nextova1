// Unit tests: batch profit per product (Task 2 definitions). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batchOf } from './batch.js'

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
