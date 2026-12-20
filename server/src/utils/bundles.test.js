// Unit tests: BUNDLE-ONLY products (no single-piece price). Bundle price x number of bundles, pieces = pieces
// included x bundles (stock, cost, sold, free gifts), the storefront cart, "Register an order" and the server agree.
// Numbers checked by hand in the comments. Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priceOrderRows, giftQuantities, deliveryFeeFor, bundleSnapshot, piecesOfRow } from './orderPricing.js'
import { bundlesFor, bundleFor, cheapestBundle, bundlesProblem, bundleOnlyProblem, isBundleOnly, priceSource } from './pricing.js'
import { repriceCart } from '../../../client/src/lib/pricing.js'
import { quoteOrder } from '../../../client/src/lib/orderQuote.js'

// "Lock": bundle 1 = QAR 25 (1 piece), "3 locks + 1 lock" = QAR 80 (pack size 3, 4 pieces), 6 = QAR 140 (6 pieces)
const B1 = { qty: 1, price: 25, desc: { en: 'One lock', ar: 'قفل واحد' } }
const B3 = { qty: 3, price: 80, pieces: 4, desc: { en: '3 locks + 1 lock', ar: '3 أقفال + قفل' } }
const B6 = { qty: 6, price: 140, desc: { en: '6 locks' } }
const lock = (extra = {}) => ({ _id: 'lock', bundleOnly: true, price: 25, packs: [B6, B1, B3], variants: [], ...extra })
const row = (product, bundle, qty, variant = null) => priceOrderRows([{ product, variant, qty, bundle }])[0]

test('a bundle-only product: bundles sorted, pieces default to the pack size, cheapest = 25', () => {
  const p = lock()
  assert.equal(isBundleOnly(p), true)
  assert.equal(isBundleOnly({ price: 25 }), false) // old products: no flag, exactly as before
  assert.deepEqual(bundlesFor(p, null).map((b) => [b.qty, b.pieces, b.price]), [[1, 1, 25], [3, 4, 80], [6, 6, 140]])
  assert.equal(cheapestBundle(p), 25)
  assert.equal(bundleFor(p, null, 2), null) // no bundle of size 2
})

test('1 bundle and 3 bundles of "3 + 1": QAR 80 / 240, pieces 4 / 12, price per piece 20', () => {
  const one = row(lock(), 3, 1)
  assert.equal(one.auto, 80)
  assert.equal(one.pieces, 4)
  assert.equal(one.perPiece, 20)
  const three = row(lock(), 3, 3)
  assert.equal(three.auto, 240) // 80 x 3, never a "beyond bundles" combination
  assert.equal(three.pieces, 12) // stock, cost and sold use 12
  assert.equal(piecesOfRow({ qty: 3 }, three), 12)
  assert.equal(piecesOfRow({ qty: 3 }, row({ _id: 'x', price: 10 }, undefined, 3)), 3) // normal line: qty
})

test('the saved snapshot: "3 + 1" x 2 = 8 pieces, QAR 160, both languages', () => {
  const b = bundleFor(lock(), null, 3)
  assert.deepEqual(bundleSnapshot(b, 2), { qty: 3, pieces: 4, count: 2, price: 80, label: undefined, desc: { en: '3 locks + 1 lock', ar: '3 أقفال + قفل' } })
})

test('a bundle-only product without a bundle has no price (the server refuses the line)', () => {
  const s = priceSource(lock(), null, undefined)
  assert.equal(s.base, 0)
  assert.equal(s.bundle, null)
  assert.equal(quoteOrder([{ productId: 'lock', qty: 1 }], [lock()]).lines[0], null)
})

test('two bundles of the same product in one order: 2 x "3 + 1" + 1 x "6" = 160 + 140 = 300, 14 pieces', () => {
  const r = priceOrderRows([{ product: lock(), qty: 2, bundle: 3 }, { product: lock(), qty: 1, bundle: 6 }])
  assert.deepEqual(r.map((x) => [x.auto, x.pieces]), [[160, 8], [140, 6]])
})

test('options: the option own bundles, else the product bundles; two option types (combination names)', () => {
  const red = { name: 'Red', packs: [{ qty: 2, price: 50, pieces: 3 }] }
  const blue = { name: 'Blue' } // none of its own: the product bundles
  const combo = { name: 'Big / Black', packs: [{ qty: 1, price: 30 }] }
  const p = lock({ variants: [red, blue, combo], optionTypes: [{ name: { en: 'Size' } }, { name: { en: 'Color' } }] })
  assert.deepEqual([row(p, 2, 2, red).auto, row(p, 2, 2, red).pieces], [100, 6])
  assert.equal(bundleFor(p, red, 3), null) // the product "3 + 1" is not Red's
  assert.deepEqual([row(p, 3, 1, blue).auto, row(p, 3, 1, blue).pieces], [80, 4])
  assert.deepEqual([row(p, 1, 3, combo).auto, row(p, 1, 3, combo).pieces], [90, 3])
  assert.ok(!bundleOnlyProblem(p))
  assert.match(bundleOnlyProblem(lock({ packs: [], variants: [{ name: 'Green' }] })), /Green/)
})

test('free gift and delivery threshold use pieces: 1 x "3 + 1" = 4 pieces reaches "gift from 4"', () => {
  const p = lock({ freeGift: { enabled: true, product: 'gift', minQty: 4, qty: 1 } })
  const gifts = giftQuantities({ lock: row(p, 3, 1).pieces }, new Map([['lock', p]]))
  assert.equal(gifts.get('gift'), 1)
  // threshold 150: 2 x 80 = 160 -> free delivery; 1 x 80 -> fee 15
  assert.equal(deliveryFeeFor({ deliveryFee: 15, freeDeliveryThreshold: 150 }, 160, 0), 0)
  assert.equal(deliveryFeeFor({ deliveryFee: 15, freeDeliveryThreshold: 150 }, 80, 0), 15)
})

test('storefront cart = "Register an order" = server: 2 x "3 + 1" + add-on 10 + gift, threshold 150', () => {
  const p = lock({ freeGift: { enabled: true, product: 'gift', minQty: 4, qty: 1 }, addons: [{ _id: 'pump', name: { en: 'Pump' }, price: 10 }] })
  const settings = { deliveryFee: 15, freeDeliveryThreshold: 150 }
  const cart = repriceCart([{ productId: 'lock', variantName: '', qty: 2, bundle: { qty: 3, pieces: 4, price: 80 }, price: 80, base: 80 }])
  const q = quoteOrder([{ productId: 'lock', qty: 2, bundle: 3, addons: { pump: { qty: 1 } } }], [p], settings)
  const server = row(p, 3, 2)
  assert.equal(cart[0].price * cart[0].qty, 160)
  assert.equal(q.lines[0].exact, 160)
  assert.equal(server.perPiece * server.pieces, 160)
  assert.equal(q.subtotal, 160)
  assert.equal(q.addonsTotal, 10)
  assert.equal(q.deliveryFee, 0) // 160 >= 150
  assert.equal(q.total, 170)
  assert.deepEqual(q.gifts.map((g) => [g.id, g.qty]), [['gift', 2]]) // 8 pieces / 4 = 2 gifts
  assert.equal(q.lines[0].breakdown, '2 × bundle "3 locks + 1 lock" = QAR 160, 8 pieces')
})

test('stock in pieces: stock 3, the "3 + 1" bundle needs 4 -> out of stock; the 1-bundle still sells', () => {
  const stock = 3
  const need = (size, count) => bundleFor(lock(), null, size).pieces * count
  assert.equal(need(3, 1) <= stock, false)
  assert.equal(need(1, 3) <= stock, true)
})

test('bundle checks: price > 0, unique sizes, pieces 1..100, description at most 120 characters', () => {
  assert.ok(!bundlesProblem('Red', [{ qty: 1, price: 25 }, { qty: 3, price: 80, pieces: 4 }]))
  assert.match(bundlesProblem('Red', [{ qty: 3, price: 0 }]), /price/i)
  assert.match(bundlesProblem('Red', [{ qty: 3, price: 80 }, { qty: 3, price: 90 }]), /once|twice|same|unique/i)
  assert.match(bundlesProblem('Red', [{ qty: 3, price: 80, pieces: 0 }]), /piece/i)
  assert.match(bundlesProblem('Red', [{ qty: 3, price: 80, desc: { en: 'x'.repeat(121) } }]), /120/)
  assert.match(bundlesProblem('Red', [{ qty: 3, price: 80, hack: 1 }]), /.+/) // unknown keys refused
  assert.match(bundlesProblem('Red', [{ qty: 3, price: '80; drop' }]), /price/i)
})

test('old products are priced exactly as before (no flag): packs, singles and beyond', () => {
  const old = { _id: 'o', price: 30, packs: [{ qty: 3, price: 80 }] }
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => row(old, undefined, n).auto), [30, 60, 80, 110, 140, 160, 190])
  assert.equal(row(old, undefined, 3).bundle, undefined)
})
