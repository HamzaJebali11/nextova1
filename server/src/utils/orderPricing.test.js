// Unit tests: order pricing shared by the storefront, the cart, "Register an order" and both order routes, with the
// OPTION BUNDLES (an option with its own price and its own packs). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { isPooled, priceOrderRows, giftQuantities, deliveryFeeFor } from './orderPricing.js'
import { optionPacksProblem, priceSource } from './pricing.js'
import * as client from '../../../client/src/lib/pricing.js'
import { quoteOrder } from '../../../client/src/lib/orderQuote.js'

const P = (price, packs = [], variants = []) => ({ _id: 'p1', price, packs, variants })
const V = (name, price, packs) => ({ name, price, ...(packs ? { packs } : {}) })
const line = (product, qty, variant = null) => priceOrderRows([{ product, variant, qty }])[0].auto

test('the pricing block is byte-identical in client/src/lib/pricing.js and server/src/utils/pricing.js', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const server = read('./pricing.js').trim()
  assert.ok(read('../../../client/src/lib/pricing.js').startsWith(server))
})

test('unit 30, packs 1 = 30 and 3 = 80: quantities 1 to 7 (cheapest combination of the packs)', () => {
  const x = P(30, [{ qty: 3, price: 80 }])
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((q) => line(x, q)), [30, 60, 80, 110, 140, 160, 190])
})

test('OPTION bundles 1/3/5, 1/2 only and none: quantities 1 to 10 priced by hand', () => {
  const big = V('Big', 30, [{ qty: 3, price: 80 }, { qty: 5, price: 125 }])
  const mid = V('Mid', 30, [{ qty: 2, price: 55 }])
  const plain = V('Plain', 30)
  const x = P(20, [{ qty: 2, price: 35 }], [big, mid, plain]) // product packs are for the product price: never for these
  //                      1   2   3    4    5    6    7    8    9   10
  const hand135 = [30, 60, 80, 110, 125, 155, 185, 205, 235, 250]
  const hand12 = [30, 55, 85, 110, 140, 165, 195, 220, 250, 275]
  const hand0 = [30, 60, 90, 120, 150, 180, 210, 240, 270, 300]
  const qs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  assert.deepEqual(qs.map((q) => line(x, q, big)), hand135)
  assert.deepEqual(qs.map((q) => line(x, q, mid)), hand12)
  assert.deepEqual(qs.map((q) => line(x, q, plain)), hand0)
  // an option WITHOUT its own price keeps the product price and the product packs, exactly as before
  assert.deepEqual([1, 2, 3, 4].map((q) => line(x, q, { name: 'Same' })), [20, 35, 55, 70])
  // the client cart (repriceCart) gives the same numbers for the same lines
  for (const [v, hand] of [[big, hand135], [mid, hand12], [plain, hand0]]) {
    const s = priceSource(x, v)
    assert.deepEqual(qs.map((q) => Math.round(client.repriceCart([{ productId: 'p1', variantName: v.name, qty: q, base: s.base, packs: s.packs, poolable: false }])[0].price * q * 100) / 100), hand)
  }
})

test('two lines of options with their own price are priced apart; product-price options still share the packs', () => {
  const x = P(30, [{ qty: 3, price: 80 }], [V('A', 40, [{ qty: 2, price: 70 }]), V('B', 50)])
  const r = priceOrderRows([{ product: x, variant: x.variants[0], qty: 2 }, { product: x, variant: x.variants[1], qty: 1 },
    { product: x, variant: { name: 'C' }, qty: 2 }, { product: x, variant: { name: 'D' }, qty: 1 }])
  assert.deepEqual(r.map((l) => l.auto), [70, 50, 53.33, 26.67])
  assert.equal(r[0].pack, '2-pack')
  assert.equal(r[1].pack, undefined)
  assert.equal(r[2].pack, '3-pack (3 pieces together)')
  assert.equal(isPooled(x.variants[0]), false)
  assert.equal(isPooled({ name: 'Red' }), true)
  assert.equal(isPooled({ name: 'Neg', price: -5 }), true) // a negative "own price" is never charged
  assert.equal(isPooled(null), true)
})

test('rounding: unit kept exact, line totals to the fils, no 26.669999 or 80.01', () => {
  const x = P(30, [{ qty: 3, price: 80 }])
  const r = priceOrderRows([1, 1, 1].map((q, i) => ({ product: x, variant: { name: `V${i}` }, qty: q })))
  assert.ok(r.every((l) => l.auto === 26.67))
  assert.equal(Math.round(r.reduce((s, l) => s + l.unit, 0) * 100) / 100, 80)
  const o = priceOrderRows([{ product: P(10, [], [V('Odd', 33.33, [{ qty: 3, price: 99.99 }])]), variant: V('Odd', 33.33, [{ qty: 3, price: 99.99 }]), qty: 3 }])[0]
  assert.equal(o.auto, 99.99)
})

test('free gifts: every minQty pieces give qty gifts; delivery free from the threshold (add-ons included)', () => {
  const byId = new Map([['p1', { freeGift: { enabled: true, product: 'g1', minQty: 2, qty: 1 } }], ['p2', { freeGift: { enabled: false } }]])
  assert.deepEqual([...giftQuantities({ p1: 5, p2: 3 }, byId)], [['g1', 2]])
  const s = { deliveryFee: 15, freeDeliveryThreshold: 200 }
  assert.equal(deliveryFeeFor(s, 190, 10), 0)
  assert.equal(deliveryFeeFor(s, 189, 10), 15)
  assert.equal(deliveryFeeFor({ deliveryFee: 15 }, 1000, 0), 15) // no threshold set
})

test('"Register an order" quote (client) = the server for a basket with option bundles, add-on, gift and delivery', () => {
  const big = { name: 'Big', price: 30, packs: [{ qty: 3, price: 80 }] }
  const prod = { _id: 'p1', price: 20, packs: [], variants: [big, { name: 'Small' }], addons: [{ _id: 'a1', name: { en: 'Pump' }, price: 25 }],
    freeGift: { enabled: true, product: 'g1', minQty: 3, qty: 1 } }
  const gift = { _id: 'g1', price: 9, name: { en: 'Gift' } }
  const settings = { deliveryFee: 15, freeDeliveryThreshold: 150 }
  const q = quoteOrder([{ productId: 'p1', variantName: 'Big', qty: 3, addons: { a1: { qty: 1 } } }, { productId: 'p1', variantName: 'Small', qty: 1 }], [prod, gift], settings)
  const srv = priceOrderRows([{ product: prod, variant: big, qty: 3 }, { product: prod, variant: prod.variants[1], qty: 1 }])
  assert.deepEqual(q.lines.map((l) => l.auto), srv.map((l) => l.auto))
  assert.deepEqual(q.lines.map((l) => l.auto), [80, 20])
  assert.equal(q.lines[0].breakdown, '3 pieces = 3-pack QAR 80 (QAR 26.67 each)')
  assert.equal(q.lines[0].saving, 10)
  assert.deepEqual(q.gifts.map((g) => [g.id, g.qty]), [['g1', 1]])
  assert.equal(q.deliveryFee, deliveryFeeFor(settings, 100, 25)) // 100 + 25 below 150: fee
  assert.equal(q.total, 100 + 25 + 15)
})

test('option bundle validation (shared by the form and the server)', () => {
  const ok = [{ qty: 3, price: 80 }, { qty: 5, price: 125, badge: { en: 'Best', ar: 'الأفضل' } }]
  assert.equal(optionPacksProblem('Big', 30, ok), '')
  assert.equal(optionPacksProblem('Big', 30, undefined), '')
  assert.equal(optionPacksProblem('Big', 30, []), '')
  const bad = [
    [30, [{ qty: 3, price: -1 }]], [30, [{ qty: 3, price: '80' }]], [30, [{ qty: '3', price: 80 }]], [30, [{ qty: 1, price: 30 }]],
    [30, [{ qty: 2.5, price: 70 }]], [30, [{ qty: 101, price: 70 }]], [30, [{ qty: 3, price: NaN }]], [30, [{ qty: 3, price: Infinity }]],
    [30, [{ qty: 3, price: 80.001 }]], [30, [{ qty: 3, price: 100001 }]], [30, [{ qty: 3, price: 80 }, { qty: 3, price: 75 }]],
    [30, [{ qty: 3, price: 95 }]], [30, [{ qty: 3, price: { $gt: 0 } }]], [30, [{ qty: { $gt: 1 }, price: 80 }]], [30, [[3, 80]]],
    [30, [{ qty: 3, price: 80, hack: 1 }]], [30, { qty: 3, price: 80 }], [30, 'x'], [30, [{ qty: 3, price: 80, badge: 'Best' }]],
    [30, [{ qty: 3, price: 80, allowHigher: 'yes' }]], [0, [{ qty: 3, price: 80 }]], [30, Array.from({ length: 11 }, (_, i) => ({ qty: i + 2, price: 1 }))],
  ]
  for (const [unit, packs] of bad) assert.notEqual(optionPacksProblem('Big', unit, packs), '', JSON.stringify(packs))
  assert.equal(optionPacksProblem('Big', 30, [{ qty: 3, price: 95, allowHigher: true }]), '') // you ticked "allow"
})
