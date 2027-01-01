// UNIT TESTS, Round 21: the purchase edit rules (modules/adspend/purchaseEdit.js): stock by the difference only,
// never below 0, unit cost <-> total, the checks, Arabic digits, the version fingerprint
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as PE from './purchaseEdit.js'

const b = (units, addedToStock) => ({ units, addedToStock })

test('stock: an edit moves the stock by the DIFFERENCE only', () => {
  assert.equal(PE.editDelta(b(400, true), b(350, true)), -50, '400 -> 350: -50')
  assert.equal(PE.editDelta(b(400, true), b(450, true)), 50, '400 -> 450: +50')
  assert.equal(PE.editDelta(b(400, true), b(400, true)), 0, 'date / price / note: 0')
  assert.equal(PE.editDelta(b(400, true), b(400, false)), -400, '"added to stock" off: the whole batch once')
  assert.equal(PE.editDelta(b(400, false), b(400, true)), 400, '"added to stock" on: the whole batch once')
  assert.equal(PE.editDelta(b(400, false), b(350, false)), 0, 'never added: never moves')
  assert.equal(PE.editDelta(b(400, true), b(300, false)), -400, 'off + fewer units: what it had added comes off')
  assert.equal(PE.inStock(b(400, true)), 400)
  assert.equal(PE.inStock(b(400, undefined)), 0, 'an older batch without the flag added nothing')
})

test('stock: never below 0 (refused, or 0 when confirmed); the applied change is what really moved', () => {
  assert.deepEqual(PE.applyStock(120, -50), { stock: 70, applied: -50, clamped: false })
  assert.deepEqual(PE.applyStock(120, 30), { stock: 150, applied: 30, clamped: false })
  assert.deepEqual(PE.applyStock(120, -120), { stock: 0, applied: -120, clamped: false })
  assert.throws(() => PE.applyStock(20, -50), (e) => e.status === 409 && e.payload.code === 'stock_negative' && e.payload.stock === 20 && e.payload.delta === -50 && /below 0/.test(e.message))
  assert.deepEqual(PE.applyStock(20, -50, true), { stock: 0, applied: -20, clamped: true })
  assert.deepEqual(PE.applyStock(-5, 10), { stock: 10, applied: 10, clamped: false }, 'a stock below 0 (old data) reads as 0')
})

test('unit cost <-> total: the one typed decides; 3 decimals for the unit cost, 2 for the total; 0 needs a confirmation', () => {
  assert.deepEqual(PE.costOf({ units: 400, unitCost: '5.19' }), { unitCost: 5.19, total: 2076, edited: 'unitCost' })
  assert.deepEqual(PE.costOf({ units: 350, total: '1750' }), { unitCost: 5, total: 1750, edited: 'total' })
  assert.deepEqual(PE.costOf({ units: 3, total: '1000' }), { unitCost: 333.333, total: 1000, edited: 'total' }, '333.333 x 3 = 999.999 shown as 1000.00')
  assert.deepEqual(PE.costOf({ units: 7, unitCost: '1.125' }), { unitCost: 1.125, total: 7.88, edited: 'unitCost' })
  assert.equal(PE.costOf({ units: 5 }), null, 'neither sent: no change')
  assert.throws(() => PE.costOf({ units: 5, unitCost: '1', total: '5' }), /not both/)
  assert.throws(() => PE.costOf({ units: 5, unitCost: '1.2345' }), /3 decimals/)
  assert.throws(() => PE.costOf({ units: 5, total: '1.234' }), /2 decimals/)
  assert.throws(() => PE.costOf({ units: 5, unitCost: '-1' }), /0 or more/)
  assert.throws(() => PE.costOf({ units: 5, unitCost: '100001' }), /at most/)
  assert.throws(() => PE.costOf({ units: 5, unitCost: '0' }), (e) => e.payload.code === 'confirm_zero')
  assert.deepEqual(PE.costOf({ units: 5, unitCost: '0', confirmZero: true }), { unitCost: 0, total: 0, edited: 'unitCost' })
})

test('the checks: units, dates (Qatar day, not in the future), notes; Arabic digits are read as Western', () => {
  assert.equal(PE.parseUnits('٣٥٠'), 350)
  assert.equal(PE.parseUnits('1,200'), 1200)
  assert.equal(PE.parseUnits(12), 12)
  for (const v of ['0', '1.5', '-3', 'abc', '', '1000001', null, {}]) assert.throws(() => PE.parseUnits(v), /Units/, String(v))
  assert.equal(PE.parseMoney('٥٫١٩', 'Unit cost', { dp: 3 }), 5.19)
  assert.equal(PE.western('۱۲۳'), '123')
  assert.equal(PE.parseDay('2027-01-01', '2027-01-01'), '2027-01-01')
  assert.throws(() => PE.parseDay('2027-01-02', '2027-01-01'), /future/)
  assert.throws(() => PE.parseDay('2026-02-30', '2027-01-01'), /real date/)
  assert.throws(() => PE.parseDay('1999-12-31', '2027-01-01'), /not before/)
  assert.equal(PE.parseNote('  2nd Batch (1688+ATL Cargo) '), '2nd Batch (1688+ATL Cargo)')
  assert.throws(() => PE.parseNote('x'.repeat(301)), /300/)
  assert.throws(() => PE.parseNote(5), /text/)
})

test('version: changes with any saved value; an older record without the new fields has a stable one', () => {
  const x = { units: 400, unitCost: 5.19, purchasedOn: '2026-12-30', countsInCost: true, addedToStock: true, note: '2nd Batch' }
  const v = PE.versionOf(PE.batchValues(x))
  assert.equal(v, PE.versionOf(PE.batchValues({ ...x })))
  for (const k of ['units', 'unitCost', 'purchasedOn', 'countsInCost', 'addedToStock', 'note']) {
    const y = { ...x, [k]: k === 'purchasedOn' ? '2026-12-31' : typeof x[k] === 'boolean' ? !x[k] : typeof x[k] === 'number' ? x[k] + 1 : 'other' }
    assert.notEqual(PE.versionOf(PE.batchValues(y)), v, k)
  }
  const main = { costPrice: 5.12, unitsPurchased: 200 }
  assert.equal(PE.versionOf(PE.mainValues(main)), PE.versionOf(PE.mainValues({ ...main, purchaseCountsInCost: true })), 'real = no field')
  assert.deepEqual(PE.same(undefined), { $in: [null] })
  assert.equal(PE.same(5), 5)
})
