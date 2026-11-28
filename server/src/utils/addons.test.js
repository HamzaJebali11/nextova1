// Unit tests: paid add-ons (money helpers, admin checks) and the Planner take rate. Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addonsProblem, addonsTotalOf, addonsCostOf, lineAddonsTotal, isLimited, soldOut } from './addons.js'
import { calc } from '../../../client/src/lib/planner.js'
import { addonsTotalOf as clientTotal, mergeAddons, addonMax } from '../../../client/src/lib/addons.js'
import { priceFor } from './pricing.js'

test('add-on money: flat per line, not multiplied by the pieces; client and server agree', () => {
  const pump = { price: 30, cost: 18, qty: 1 }
  const items = [{ price: 69, qty: 1, addons: [pump] }, { price: 60, qty: 2 }]
  assert.equal(lineAddonsTotal(items[0]), 30)
  assert.equal(addonsTotalOf(items), 30)
  assert.equal(addonsCostOf(items), 18)
  assert.equal(clientTotal(items), 30)
  assert.equal(addonsTotalOf([{ price: 10, qty: 3 }]), 0) // no add-ons: 0
})

test('hand cases: 69 + pump 30 = 99; 2 packs 120 + pump 30 = 150 (+ delivery)', () => {
  const total = (subtotal, extras, fee, free) => {
    const delivery = free > 0 && subtotal + extras >= free ? 0 : fee // same rule as the order route
    return subtotal + extras + delivery
  }
  assert.equal(priceFor(1, 69, [{ qty: 2, price: 120 }]) + 30, 99)
  assert.equal(priceFor(2, 69, [{ qty: 2, price: 120 }]) + 30, 150)
  assert.equal(total(69, 30, 15, 0), 114)
  // free delivery from 90: 69 alone pays delivery, 69 + pump reaches it
  assert.equal(total(69, 0, 15, 90), 84)
  assert.equal(total(69, 30, 15, 90), 99)
})

test('limited stock and sold out', () => {
  assert.equal(isLimited({ stock: 3 }), true)
  assert.equal(isLimited({ stock: null }), false)
  assert.equal(isLimited({}), false)
  assert.equal(soldOut({ stock: 0 }), true)
  assert.equal(soldOut({ stock: null }), false)
  assert.equal(addonMax({ maxQty: 3, stock: 2 }), 2)
  assert.equal(addonMax({ maxQty: 3 }), 3)
})

test('admin checks: names, prices, costs, max quantity, stock', () => {
  const ok = { name: { en: 'Electric pump' }, price: 30, cost: 18, maxQty: 1, stock: '' }
  assert.equal(addonsProblem({ addons: [ok] }), null)
  assert.equal(addonsProblem({}), null) // older products: nothing to check
  assert.match(addonsProblem({ addons: Array(6).fill(ok) }), /At most 5/)
  assert.match(addonsProblem({ addons: [{ ...ok, name: { en: ' ' } }] }), /English name/)
  assert.match(addonsProblem({ addons: [{ ...ok, price: -1 }] }), /selling price/)
  assert.match(addonsProblem({ addons: [{ ...ok, price: 30.555 }] }), /selling price/)
  assert.match(addonsProblem({ addons: [{ ...ok, cost: 'abc' }] }), /cost/)
  assert.match(addonsProblem({ addons: [{ ...ok, maxQty: 0 }] }), /maximum quantity/)
  assert.match(addonsProblem({ addons: [{ ...ok, maxQty: 1.5 }] }), /maximum quantity/)
  assert.match(addonsProblem({ addons: [{ ...ok, stock: -2 }] }), /stock/)
  assert.equal(addonsProblem({ addons: [{ ...ok, cost: 40 }] }), null) // cost above price: a warning in the form, not an error
})

test('cart: adding the same line twice adds the add-on up to its maximum', () => {
  assert.deepEqual(mergeAddons([{ id: 'a', qty: 1, max: 3 }], [{ id: 'a', qty: 1, max: 3 }]), [{ id: 'a', qty: 2, max: 3 }])
  assert.deepEqual(mergeAddons([{ id: 'a', qty: 1, max: 1 }], [{ id: 'a', qty: 1, max: 1 }]), [{ id: 'a', qty: 1, max: 1 }])
  assert.equal(mergeAddons(undefined, undefined), undefined)
})

test('Planner: take rate 0 changes nothing; 50% of orders take a QAR 30 pump costing 18', () => {
  const base = { units: 20, factoryPerUnit: 10, packagingPerUnit: 1, shippingTotal: 40, deliveryPerOrder: 20, deliveryRate: 80, targetPct: 70,
    packRows: [{ size: 1, price: 35, share: 70 }, { size: 3, price: 90, share: 20 }, { size: 5, price: 140, share: 10 }] }
  const r0 = calc(base)
  const rz = calc({ ...base, addonRate: 0, addonPrice: 30, addonCost: 18 })
  assert.deepEqual({ ...rz, addonRate: 0, addonRevenue: 0, addonProfit: 0 }, { ...r0, addonRate: 0, addonRevenue: 0, addonProfit: 0 })
  assert.equal(rz.main.breakEven, 6.48)
  const r = calc({ ...base, addonRate: 50, addonPrice: 30, addonCost: 18 })
  assert.equal(r.aov, 71.5) // 56.5 + 0.5 x 30
  assert.equal(r.main.breakEven, 11.28) // 6.48 + 0.8 x 0.5 x (30 - 18)
})

test('"Customer must choose": an order needs "with" or "without" for every such add-on of its products', async () => {
  const { missingChoice, choiceTexts } = await import('./addons.js')
  const pump = { _id: 'A1', name: { en: 'Electric pump', ar: 'مضخة كهربائية' }, price: 30, mustChoose: true }
  const bags = { _id: 'P1', name: { en: 'Bags', ar: 'أكياس' }, addons: [pump] }
  const other = { _id: 'P2', name: { en: 'Other' }, addons: [] }
  const m = missingChoice([{ product: bags, extras: [], declined: [] }])
  assert.match(m.en, /with or without Electric pump/)
  assert.match(m.ar, /مضخة كهربائية/)
  assert.equal(missingChoice([{ product: bags, extras: [{ a: pump, qty: 1 }], declined: [] }]), null) // with
  assert.equal(missingChoice([{ product: bags, extras: [], declined: [pump] }]), null) // without
  // another line of the same product answers it; a line of another product does not
  assert.equal(missingChoice([{ product: bags, extras: [], declined: [] }, { product: bags, extras: [], declined: [pump] }]), null)
  assert.ok(missingChoice([{ product: bags, extras: [], declined: [] }, { product: other, extras: [], declined: [] }]))
  // not asked: setting off (older add-ons), switched off, sold out
  for (const a of [{ ...pump, mustChoose: undefined }, { ...pump, active: false }, { ...pump, stock: 0 }]) {
    assert.equal(missingChoice([{ product: { ...bags, addons: [a] }, extras: [], declined: [] }]), null)
  }
  assert.deepEqual(choiceTexts({ addons: [{ name: 'Electric pump', price: 30, qty: 1 }], declined: [{ name: 'Gift wrap' }] }), ['With Electric pump + QAR 30', 'Without Gift wrap'])
  assert.deepEqual(choiceTexts({}), []) // older lines: nothing extra
})

test('cart: choosing again, the latest choice wins (with <-> without)', async () => {
  const { mergeChoices } = await import('../../../client/src/lib/addons.js')
  assert.deepEqual(mergeChoices({ addons: [{ id: 'a', qty: 1, max: 1 }] }, { declined: [{ id: 'a' }] }), { addons: undefined, declined: [{ id: 'a' }] })
  assert.deepEqual(mergeChoices({ declined: [{ id: 'a' }] }, { addons: [{ id: 'a', qty: 1, max: 1 }] }), { addons: [{ id: 'a', qty: 1, max: 1 }], declined: undefined })
  assert.deepEqual(mergeChoices({}, {}), { addons: undefined, declined: undefined })
})
