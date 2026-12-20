import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strictLine, strictCustomer, locationUrl, isGiftLine, diffOrder, lineText, costsOf, totalsOf, finalLine, EDITABLE, LOCKED } from './orderBuilder.js'
import { ORDER_STATUSES } from './order.model.js'
import { priceOrderRows, deliveryFeeFor } from '../../utils/orderPricing.js'

const ID = 'a'.repeat(24)

test('editable / locked statuses cover every status exactly once', () => {
  assert.deepEqual([...EDITABLE, ...LOCKED].sort(), [...ORDER_STATUSES].sort())
  assert.deepEqual(LOCKED, ['delivered', 'cancelled', 'returned'])
})

test('a line from the browser: whole quantities in limits, no price, no unknown field', () => {
  assert.ok(strictLine.safeParse({ productId: ID, qty: 2 }).success)
  for (const bad of [
    { productId: ID, qty: 2.5 }, { productId: ID, qty: 0 }, { productId: ID, qty: 1001 }, { productId: ID, qty: '2' },
    { productId: ID, qty: 1, price: 1 }, { productId: ID, qty: 1, cost: 0 }, { productId: ID, qty: 1, $where: '1' },
    { productId: { $ne: null }, qty: 1 }, { productId: 'x', qty: 1 }, { productId: ID, qty: 1, priceOverride: -1 },
    { productId: ID, qty: 1, priceOverride: 1.234 }, { productId: ID, qty: 1, addons: [{ id: ID, qty: 1, price: 0 }] },
  ]) assert.equal(strictLine.safeParse(bad).success, false, JSON.stringify(bad))
  assert.equal(strictCustomer.safeParse({ name: 'Ab', phone: '55123456', role: 'owner' }).success, false)
  assert.equal(strictCustomer.safeParse({ name: 'Ab', phone: '55123456', zone: '5;drop' }).success, false)
})

test('location link: https only', () => {
  for (const ok of ['', 'https://maps.google.com/?q=25.2,51.5', 'https://goo.gl/maps/x']) assert.ok(locationUrl.safeParse(ok).success, ok)
  for (const bad of ['javascript:alert(1)', 'http://maps.google.com', 'data:text/html,x', 'maps.google.com']) assert.equal(locationUrl.safeParse(bad).success, false, bad)
})

test('free gift lines: new flag and the old name suffix', () => {
  assert.ok(isGiftLine({ gift: true, price: 0, name: 'X (free gift)' }))
  assert.ok(isGiftLine({ price: 0, name: 'Mug (free gift)' }))
  assert.equal(isGiftLine({ price: 0, name: 'Mug' }), false)
  assert.equal(isGiftLine({ price: 10, name: 'Mug (free gift)' }), false)
})

test('edit log: before / after of every changed field and line, nothing for unchanged ones', () => {
  const before = {
    customer: { name: 'Sara', phone: '+97455123456', zone: '55' },
    items: [{ product: ID, name: 'Mug', variantName: 'Red', qty: 3, price: 30 }, { product: 'b'.repeat(24), name: 'Pen', qty: 1, price: 5 }],
    subtotal: 95, discount: 0, deliveryFee: 10, total: 105,
  }
  const after = {
    customer: { name: 'Sara', phone: '+97455123456', zone: '56' },
    items: [{ product: ID, name: 'Mug', variantName: 'Red', qty: 2, price: 30 }, { product: ID, name: 'Mug', variantName: 'Blue', qty: 1, price: 30 }],
    subtotal: 90, discount: 0, deliveryFee: 10, total: 100,
  }
  const ch = diffOrder(before, after)
  const by = Object.fromEntries(ch.map((c) => [c.field + (c.field.startsWith('Line') ? c.before + c.after : ''), c]))
  assert.equal(ch.find((c) => c.field === 'Zone').after, '56')
  assert.ok(ch.some((c) => c.field === 'Line changed' && c.before.startsWith('3 × Mug (Red)') && c.after.startsWith('2 × Mug (Red)')))
  assert.ok(ch.some((c) => c.field === 'Line added' && c.after.startsWith('1 × Mug (Blue)')))
  assert.ok(ch.some((c) => c.field === 'Line removed' && c.before.startsWith('1 × Pen')))
  assert.equal(ch.find((c) => c.field === 'Total').after, 'QAR 100')
  assert.ok(!ch.some((c) => c.field === 'Name' || c.field === 'Phone' || c.field === 'Delivery'))
  assert.ok(by)
  assert.deepEqual(diffOrder(before, before), [])
})

test('line text shows add-ons, without-answers, gifts and price by hand', () => {
  assert.equal(lineText({ qty: 2, name: 'Mug', variantName: 'Red', price: 25, addons: [{ name: 'Box', qty: 1 }], declined: [{ name: 'Pump' }], priceOverride: 50 }), '2 × Mug (Red) = QAR 50 · with Box, without Pump · price by hand')
  assert.equal(lineText({ qty: 1, name: 'Pen (free gift)', price: 0, gift: true }), '1 × Pen = free gift')
})

test('costs: a kept line keeps the cost saved with the order (gift lines skipped)', () => {
  const m = costsOf([{ product: ID, variantName: 'Red', cost: 12, addons: [{ addon: 'c'.repeat(24), cost: 3 }] }, { product: 'b'.repeat(24), price: 0, name: 'X (free gift)', gift: true, cost: 9 }])
  assert.equal(m.get(`${ID}|Red`).cost, 12)
  assert.equal(m.get(`${ID}|Red`).addons.get('c'.repeat(24)), 3)
  assert.equal(m.size, 1)
})

test('totals = the storefront order for the same basket (packs, delivery threshold both ways, add-ons)', () => {
  const product = { _id: ID, price: 30, packs: [{ qty: 3, price: 80 }], name: { en: 'Mug' }, variants: [] }
  const settings = { deliveryFee: 15, freeDeliveryThreshold: 100 }
  for (const qty of [1, 2, 3, 4, 5, 7]) {
    const rows = [{ product, variant: null, qty, it: { qty } }]
    const priced = priceOrderRows(rows)
    const lines = [{ price: priced[0].unit, qty, addons: qty === 4 ? [{ price: 20, qty: 1 }] : undefined }]
    const t = totalsOf({ lines, priced, rows, discount: 0, settings })
    // the storefront route: subtotal = sum(unit x qty) rounded, add-ons never discounted, delivery by the threshold
    const sub = Math.round(priced[0].unit * qty * 100) / 100
    const add = qty === 4 ? 20 : 0
    assert.equal(t.subtotal, sub)
    assert.equal(t.deliveryFee, deliveryFeeFor(settings, sub, add))
    assert.equal(t.total, Math.round((sub + add + t.deliveryFee) * 100) / 100)
  }
  // threshold crossed both ways: 3 pieces = 80 (+15 delivery), 4 = 110 (free)
  const one = (q) => { const rows = [{ product, variant: null, qty: q, it: { qty: q } }]; const priced = priceOrderRows(rows); return totalsOf({ lines: [{ price: priced[0].unit, qty: q }], priced, rows, settings }) }
  assert.equal(one(3).deliveryFee, 15)
  assert.equal(one(4).deliveryFee, 0)
  assert.equal(one(3).total, 95)
})

test('finalLine: tracked only when stock is taken and the add-on is limited; no internal marks saved', () => {
  const l = finalLine({ name: 'X', addons: [{ addon: ID, _limited: true }, { addon: ID, _limited: false }] }, true)
  assert.deepEqual(l.addons.map((a) => a.tracked), [true, undefined])
  assert.ok(!('_limited' in l.addons[0]))
  assert.equal(finalLine({ addons: [{ _limited: true }] }, false).addons[0].tracked, undefined)
})
