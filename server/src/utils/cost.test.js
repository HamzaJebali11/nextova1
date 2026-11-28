// Unit tests: real cost per unit of an order line (variant costs). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realCostOf, lineCost, lineCostParts } from './realCost.js'

// "Sets": Family Set (own cost 30.55), Travel Set (own cost 49.05), product cost 25, 200 ads over 140 units
const sets = { costPrice: 25, unitsPurchased: 140, variants: [{ name: 'Family Set', cost: 30.55 }, { name: 'Travel Set', cost: 49.05 }, { name: 'Mini' }] }
const costsOf = (p, ads) => new Map([['P', { ...realCostOf(p, ads), variantNames: new Set((p.variants || []).map((v) => v.name)) }]])

test('variant with its own cost: own cost + ads per unit (hand-checked)', () => {
  const c = realCostOf(sets, 200)
  assert.equal(c.adPerUnit, 1.43) // 200 / 140 = 1.4286
  assert.deepEqual(c.variantCosts, { 'Family Set': 30.55, 'Travel Set': 49.05 })
  const costs = costsOf(sets, 200)
  assert.equal(lineCost({ product: 'P', variantName: 'Family Set', cost: 30.55 }, costs), 31.98) // 30.55 + 1.4286
  assert.equal(lineCost({ product: 'P', variantName: 'Travel Set', cost: 49.05 }, costs), 50.48) // 49.05 + 1.4286
  // a variant with an empty cost uses the product cost
  assert.equal(lineCost({ product: 'P', variantName: 'Mini', cost: 25 }, costs), 26.43)
  assert.deepEqual(lineCostParts({ product: 'P', variantName: 'Travel Set', qty: 2 }, costs), { base: 98.1, ad: 2.86 }) // ads per unit 1.43 x 2
})

test('renamed variant of a product with variant costs: the cost saved on the order line + ads per unit', () => {
  const costs = costsOf(sets, 200)
  assert.equal(lineCost({ product: 'P', variantName: 'Family Set (old name)', cost: 30.55 }, costs), 31.98)
})

test('products without variant costs: exactly as before (the product real cost, also for a renamed variant)', () => {
  const plain = { costPrice: 10, unitsPurchased: 100, variants: [{ name: 'Red' }, { name: 'Blue' }] }
  const costs = costsOf(plain, 50)
  assert.equal(lineCost({ product: 'P', variantName: 'Red', cost: 9 }, costs), 10.5)
  assert.equal(lineCost({ product: 'P', variantName: 'Green (renamed)', cost: 9 }, costs), 10.5)
  assert.equal(lineCost({ product: 'P', cost: 9 }, costs), 10.5)
  // deleted product: the cost saved on the order line
  assert.equal(lineCost({ product: 'GONE', cost: 9 }, costs), 9)
})
