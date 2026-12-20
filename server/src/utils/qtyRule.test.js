// The anti-spam quantity rule (utils/pricing.js, identical in client/src/lib/pricing.js): limit 10 for the pieces a
// customer builds, your packs always allowed (at most "Maximum bundles of the same pack" of each).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { packsOnly, quantityProblem, orderQtyProblem, stepQty, pieceLimit, bundleLimit, DEFAULT_MAX_BUNDLES, ADMIN_MAX_QTY } from './pricing.js'
import { qtyRuleProblem } from './orderPricing.js'

const one = (qty, sizes, limit = 10, cap = 3) => quantityProblem({ groups: [{ qty, sizes }] }, limit, cap)

test('limit 10: loose 10 allowed, 11 blocked', () => {
  assert.equal(one(10, []), '')
  assert.equal(one(11, []), 'pieces')
  assert.equal(one(11, [2, 3]), '') // 11 = 3+3+3+2: made only of your packs (any mix), so allowed
})

test('packs above the limit are always allowed', () => {
  assert.equal(one(10, [10]), '')
  assert.equal(one(12, [12]), '')
  assert.equal(one(20, [20]), '')
  assert.equal(one(24, [12]), '') // two 12-packs
  assert.equal(one(36, [12]), '') // three 12-packs = the bundle limit
})

test('4th pack blocked when the bundle limit is 3', () => {
  assert.equal(one(48, [12]), 'bundles')
  assert.equal(one(48, [12], 10, 4), '')
})

test('a pack above the limit plus loose pieces is blocked', () => {
  assert.equal(one(13, [10]), 'pieces') // 10-pack + 3
  assert.equal(one(13, [12]), 'pieces') // 12-pack + 1
  assert.equal(one(25, [12]), 'pieces')
})

test('typed quantity: 11 blocked, 12 allowed only when 12 is one of your packs', () => {
  assert.equal(one(11, [12]), 'pieces')
  assert.equal(one(12, [12]), '')
  assert.equal(one(12, [5]), 'pieces')
})

test('+ never jumps, − goes to the nearest allowed quantity', () => {
  const ok = (q) => !one(q, [12])
  assert.equal(stepQty(12, 1, ok), 12) // 13 is blocked: + stays (the note shows)
  assert.equal(stepQty(10, 1, ok), 10)
  assert.equal(stepQty(9, 1, ok), 10)
  assert.equal(stepQty(12, -1, ok), 10) // down from the 12-pack: 10 (within the limit)
  assert.equal(stepQty(24, -1, ok), 12)
  assert.equal(stepQty(1, -1, ok), 1)
  assert.equal(stepQty(99, 1, () => true, 100), 100)
  assert.equal(stepQty(100, 1, () => true, 100), 100) // the technical ceiling
})

test('limit 0 = no pieces limit (only the stock); packsOnly needs whole packs', () => {
  assert.equal(one(80, [], 0), '')
  assert.equal(packsOnly(0, [2], 3), false)
  assert.equal(packsOnly(1, [2], 3), false)
  assert.equal(packsOnly(7, [2, 5], 3), true)
  assert.equal(packsOnly(7, [], 3), false)
  assert.equal(packsOnly('7', [2, 5], 3), false) // never a string
})

test('settings: pieceLimit / bundleLimit and their safe defaults (older settings and products)', () => {
  assert.equal(pieceLimit(undefined), 10)
  assert.equal(pieceLimit({}), 10)
  assert.equal(pieceLimit({ maxPerOrder: 0 }), 0)
  assert.equal(pieceLimit({ maxPerOrder: 7 }), 7)
  assert.equal(bundleLimit({}, {}), DEFAULT_MAX_BUNDLES)
  assert.equal(bundleLimit({ maxBundlesPerPack: 5 }, {}), 5)
  assert.equal(bundleLimit({ maxBundlesPerPack: 5 }, { maxBundles: 2 }), 2)
  assert.equal(bundleLimit({ maxBundlesPerPack: 99 }, { maxBundles: 0 }), DEFAULT_MAX_BUNDLES) // out of range: ignored
  assert.equal(bundleLimit({ maxBundlesPerPack: '5' }, { maxBundles: '2' }), DEFAULT_MAX_BUNDLES) // strings: ignored
  assert.equal(ADMIN_MAX_QTY, 1000)
})

test('whole order: per product, all its options together; bundles counted per bundle', () => {
  const cap = () => 3
  // two options of the same pooled product, 6 + 6 loose = 12 > 10
  assert.equal(orderQtyProblem([{ product: 'a', group: 'a', qty: 6, sizes: [] }, { product: 'a', group: 'a', qty: 6, sizes: [] }], 10, cap).code, 'pieces')
  // the same with a 12-pack: allowed (1 red + 11 blue = the 12-pack, as the prices pool)
  assert.equal(orderQtyProblem([{ product: 'a', group: 'a', qty: 1, sizes: [12] }, { product: 'a', group: 'a', qty: 11, sizes: [12] }], 10, cap), null)
  // two products of 10 each: each is within its own limit
  assert.equal(orderQtyProblem([{ product: 'a', group: 'a', qty: 10, sizes: [] }, { product: 'b', group: 'b', qty: 10, sizes: [] }], 10, cap), null)
  // bundle-only: 3 bundles OK, 4 blocked; the pieces limit does not count bundles
  assert.equal(orderQtyProblem([{ product: 'c', group: 'c|b12', qty: 3, bundle: true }], 10, cap), null)
  assert.equal(orderQtyProblem([{ product: 'c', group: 'c|b12', qty: 4, bundle: true }], 10, cap).code, 'bundles')
})

// products as the database gives them, through the server helper (the option / product packs that really exist)
const P = (o) => ({ _id: 'p1', name: { en: 'TEST' }, price: 10, packs: [], variants: [], ...o })
test('server: database packs decide, not the browser', () => {
  const prod = P({ packs: [{ qty: 12, price: 100 }] })
  const byId = new Map([['p1', prod]])
  const s = { maxPerOrder: 10 }
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 12 }], s, byId), null)
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 24 }], s, byId), null)
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 48 }], s, byId).code, 'bundles')
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 11 }], s, byId).code, 'pieces')
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 13 }], s, byId).code, 'pieces')
  // the product's own bundle limit
  const own = P({ packs: [{ qty: 12, price: 100 }], maxBundles: 1 })
  assert.equal(qtyRuleProblem([{ product: own, variant: null, qty: 24 }], s, new Map([['p1', own]])).code, 'bundles')
  // an older product without packs: exactly as before (10 OK, 11 refused)
  const old = P({})
  assert.equal(qtyRuleProblem([{ product: old, variant: null, qty: 10 }], {}, new Map([['p1', old]])), null)
  assert.equal(qtyRuleProblem([{ product: old, variant: null, qty: 11 }], {}, new Map([['p1', old]])).code, 'pieces')
})

test('server: an option with its own price uses ITS bundles only', () => {
  const red = { name: 'Red', price: 20, packs: [{ qty: 12, price: 200 }] }
  const blue = { name: 'Blue', price: 0 }
  const prod = P({ variants: [red, blue], packs: [{ qty: 6, price: 50 }] })
  const byId = new Map([['p1', prod]])
  assert.equal(qtyRuleProblem([{ product: prod, variant: red, qty: 12 }], {}, byId), null)
  assert.equal(qtyRuleProblem([{ product: prod, variant: red, qty: 6 }], {}, byId), null) // within the limit anyway
  assert.equal(qtyRuleProblem([{ product: prod, variant: blue, qty: 12 }], {}, byId), null) // 2 product 6-packs
  assert.equal(qtyRuleProblem([{ product: prod, variant: blue, qty: 18 }], {}, byId), null) // 3 × 6
  assert.equal(qtyRuleProblem([{ product: prod, variant: red, qty: 12 }, { product: prod, variant: blue, qty: 1 }], {}, byId).code, 'pieces')
})

test('server: bundle-only product, the number of bundles is limited', () => {
  const prod = P({ bundleOnly: true, packs: [{ qty: 10, price: 90 }, { qty: 20, price: 160 }] })
  const byId = new Map([['p1', prod]])
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 3, bundle: 20 }], {}, byId), null)
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 4, bundle: 20 }], {}, byId).code, 'bundles')
  assert.equal(qtyRuleProblem([{ product: prod, variant: null, qty: 3, bundle: 20 }, { product: prod, variant: null, qty: 3, bundle: 10 }], {}, byId), null)
})

test('the rule is in the shared block (client copy identical)', () => {
  const server = readFileSync(new URL('./pricing.js', import.meta.url), 'utf8')
  const client = readFileSync(new URL('../../../client/src/lib/pricing.js', import.meta.url), 'utf8')
  assert.ok(server.includes('export function orderQtyProblem'))
  assert.ok(client.startsWith(server))
})
