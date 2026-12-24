// Unit tests: delivery areas (one list, fee rule, strict check), the weekly ad spend split / amounts / weeks, and the
// delivery sheet "By area" order. Pure functions only (no database).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AREAS, MUNICIPALITIES, AREA_BY_KEY } from '../config/areas.js'
import { areaFee, areaList, groupedAreas, resolveArea, cleanAreaSettings, cleanOther, withArea } from './areas.js'
import { deliveryFeeFor } from './pricing.js'
import { routeSort, areaGroup } from './deliveryRoute.js'
import { splitWeek, parseAmount, shortWeekLabel, savableWeeks, tomorrowStart, keyOf } from '../modules/adspend/weekly.js'

test('areas: one list, unique keys, every area in one of the 8 municipalities, Arabic names present', () => {
  assert.equal(MUNICIPALITIES.length, 8)
  assert.equal(new Set(AREAS.map((a) => a.key)).size, AREAS.length)
  assert.ok(AREAS.length >= 90)
  for (const a of AREAS) {
    assert.ok(MUNICIPALITIES.some((m) => m.key === a.municipalityKey), a.key)
    assert.ok(a.nameEn && a.nameAr && /^[a-z0-9-]+$/.test(a.key), a.key)
  }
  assert.equal(AREA_BY_KEY.get('al-mansoura').nameAr, 'المنصورة')
  assert.equal(AREA_BY_KEY.get('lusail').municipalityKey, 'al-daayen')
  assert.ok(Object.isFrozen(AREAS) && Object.isFrozen(AREAS[0]))
})

test('areas: fee = the area fee you set, else the store fee (today\'s fee: nothing changes); threshold as before', () => {
  const s = { deliveryFee: 15, freeDeliveryThreshold: 200, areaSettings: [{ key: 'al-mansoura', enabled: true, fee: 10 }, { key: 'al-sadd', enabled: false }] }
  assert.equal(areaFee(s, 'al-mansoura'), 10)
  assert.equal(areaFee(s, 'al-sadd'), 15) // switched off, no own fee
  assert.equal(areaFee(s, 'west-bay'), 15)
  assert.equal(areaFee(s, 'other'), 15)
  assert.equal(areaFee(s, undefined), 15)
  assert.equal(areaFee({ deliveryFee: 15, areaSettings: [{ key: 'unknown-x', fee: 1 }] }, 'unknown-x'), 15)
  // the shared rule: free from the threshold whatever the area; older calls without an area fee are unchanged
  assert.equal(deliveryFeeFor(s, 150, 0, areaFee(s, 'al-mansoura')), 10)
  assert.equal(deliveryFeeFor(s, 200, 0, areaFee(s, 'al-mansoura')), 0)
  assert.equal(deliveryFeeFor(s, 150, 0), 15)
  assert.equal(deliveryFeeFor(s, 150, 0, undefined), 15)
  assert.equal(deliveryFeeFor(s, 150, 0, NaN), 15)
  assert.equal(deliveryFeeFor(s, 150, 0, -3), 15)
  assert.equal(deliveryFeeFor({ deliveryFee: 15 }, 1e6, 0, 0), 0) // an area fee of 0 = free
  const list = areaList(s)
  assert.equal(list.find((a) => a.key === 'al-sadd').enabled, false)
  assert.equal(list.find((a) => a.key === 'al-mansoura').ownFee, true)
  const g = groupedAreas(s)
  assert.ok(!g.flatMap((m) => m.areas).some((a) => a.key === 'al-sadd')) // off = gone from the storefront list
  assert.deepEqual(Object.keys(g[0].areas[0]).sort(), ['fee', 'key', 'nameAr', 'nameEn'])
  assert.ok(groupedAreas(s, { enabledOnly: false }).flatMap((m) => m.areas).some((a) => a.key === 'al-sadd'))
})

test('areas: strict check of what a browser sends (names from the list, never from the browser)', () => {
  const s = { areaSettings: [{ key: 'al-sadd', enabled: false }] }
  const a = resolveArea(s, 'al-mansoura')
  assert.deepEqual(a, { areaKey: 'al-mansoura', areaNameEn: 'Al Mansoura', areaNameAr: 'المنصورة', municipalityKey: 'doha', areaOther: undefined, area: 'Al Mansoura' })
  for (const bad of ['atlantis', '', 'AL-MANSOURA', '__proto__', 'constructor', { $ne: null }, ['al-mansoura'], 5, null]) {
    assert.throws(() => resolveArea(s, bad), (e) => e.status === 400, String(bad))
  }
  assert.throws(() => resolveArea(s, 'al-sadd'), (e) => e.status === 400 && !!e.messageAr) // switched off
  assert.equal(resolveArea(s, 'al-sadd', undefined, { keep: 'al-sadd' }).areaKey, 'al-sadd') // Edit order keeps its own
  assert.equal(resolveArea(s, 'other', '  Simaisma   north ').areaOther, 'Simaisma north')
  for (const t of ['', '   ', '<b>x</b>', 'a>b', 'x'.repeat(81), 'bell\u0007x', undefined, 12]) {
    assert.throws(() => resolveArea(s, 'other', t), (e) => e.status === 400, JSON.stringify(t))
  }
  assert.equal(cleanOther('x'.repeat(80)).length, 80)
  const c = withArea({ name: 'A', area: 'Fake', areaNameEn: 'Hacked', areaOther: 'old' }, a)
  assert.equal(c.area, 'Al Mansoura')
  assert.equal(c.areaNameEn, 'Al Mansoura')
  assert.equal('areaOther' in c, false)
})

test('areas: Settings › Delivery areas body is checked strictly; only changed areas are stored', () => {
  assert.deepEqual(cleanAreaSettings([{ key: 'al-sadd', enabled: true, fee: null }, { key: 'lusail', enabled: false, fee: null }, { key: 'al-mansoura', enabled: true, fee: 12.5 }]),
    [{ key: 'lusail', enabled: false }, { key: 'al-mansoura', enabled: true, fee: 12.5 }])
  for (const bad of [null, {}, 'x', [{ key: 'nope', enabled: true }], [{ key: 'al-sadd', enabled: 'yes' }], [{ key: 'al-sadd', enabled: true, fee: -1 }],
    [{ key: 'al-sadd', enabled: true, fee: 10001 }], [{ key: 'al-sadd', enabled: true, fee: 1.005 }], [{ key: 'al-sadd', enabled: true, fee: '5' }],
    [{ key: 'al-sadd', enabled: true, x: 1 }], [{ key: 'al-sadd', enabled: true }, { key: 'al-sadd', enabled: false }], [{ key: { $gt: '' }, enabled: true }]]) {
    assert.throws(() => cleanAreaSettings(bad), (e) => e.status === 400, JSON.stringify(bad))
  }
})

test('delivery sheet "By area": municipality (list order), then area A-Z, "other" after, no area last; zone route inside', () => {
  const o = (id, c, t = 0) => ({ _id: id, createdAt: new Date(1e12 + t), customer: c })
  const list = [
    o('none', { zone: '1' }),
    o('other', { areaKey: 'other', areaOther: 'Simaisma', zone: '2' }),
    o('lusail', { areaKey: 'lusail', areaNameEn: 'Lusail', municipalityKey: 'al-daayen', zone: '69' }),
    o('sadd-b', { areaKey: 'al-sadd', areaNameEn: 'Al Sadd', municipalityKey: 'doha', zone: '38' }),
    o('mans', { areaKey: 'al-mansoura', areaNameEn: 'Al Mansoura', municipalityKey: 'doha', zone: '25' }),
    o('sadd-a', { areaKey: 'al-sadd', areaNameEn: 'Al Sadd', municipalityKey: 'doha', zone: '10' }),
  ]
  const out = routeSort(list, { mode: 'area', muniOrder: MUNICIPALITIES.map((m) => m.key) }).map((x) => x._id)
  assert.deepEqual(out, ['mans', 'sadd-a', 'sadd-b', 'lusail', 'other', 'none'])
  assert.deepEqual(areaGroup(list[0]), { muni: '~none', area: '' })
  // the older modes are unchanged
  assert.deepEqual(routeSort(list, { mode: 'oldest' }).map((x) => x._id), list.map((x) => x._id))
})

test('weekly ad spend: 7 daily parts in whole fils that add up EXACTLY (leftover on the last day)', () => {
  for (const amt of [0, 0.01, 0.06, 0.07, 1, 10, 99.99, 100, 123.45, 1234.56, 99999.99, 100000]) {
    const parts = splitWeek(amt)
    assert.equal(parts.length, 7)
    const fils = parts.map((p) => Math.round(p * 100))
    assert.ok(parts.every((p, i) => Math.abs(p * 100 - fils[i]) < 1e-6), `whole fils for ${amt}`)
    assert.equal(fils.reduce((a, b) => a + b, 0), Math.round(amt * 100), `sum of ${amt}`)
    assert.ok(fils.slice(0, 6).every((f) => f === fils[0]) && fils[6] >= fils[0] && fils[6] - fils[0] < 7)
  }
  assert.deepEqual(splitWeek(100), [14.28, 14.28, 14.28, 14.28, 14.28, 14.28, 14.32])
})

test('weekly ad spend: amounts (numbers only, 0 or more, 2 decimals, at most 100,000)', () => {
  for (const ok of ['0', '0.5', '12.34', '100000', 7, 7.5]) assert.notEqual(parseAmount(ok), null, String(ok))
  for (const bad of ['10000000', '100000.01', '-1', '1e3', '12.345', 'abc', '', ' ', '1,000', '0x10', 'NaN', 'Infinity', null, undefined, {}, [], '01']) {
    assert.equal(parseAmount(bad), null, String(bad))
  }
})

test('weekly ad spend: weeks (Qatar time, Sunday to Saturday), due from Sunday 00:00 for the previous week, "tomorrow"', () => {
  // Saturday 20 Dec 2026 23:59 Qatar = 20:59 UTC: the week 13-19 Dec is the last completed one
  const sat = Date.parse('2026-12-19T20:59:00Z')
  assert.equal(savableWeeks(sat, 0)[0].key, '2026-12-06')
  // Sunday 20 Dec 00:00 Qatar (= Saturday 21:00 UTC): the week 13-19 Dec just ended and is due
  const sun = Date.parse('2026-12-19T21:00:00Z')
  const w = savableWeeks(sun, 0)
  assert.equal(w[0].key, '2026-12-13')
  assert.equal(w.length, 8)
  assert.equal(w[7].key, '2026-10-25')
  assert.equal(shortWeekLabel(w[0].start), 'Sun 13 Dec - Sat 19 Dec')
  assert.equal(shortWeekLabel(new Date(Date.parse('2026-12-26T21:00:00Z'))), 'Sun 27 Dec - Sat 2 Jan')
  assert.equal(keyOf(w[0].start), '2026-12-13')
  // "Remind me tomorrow": the next Qatar midnight, also late in the evening (Qatar date already tomorrow in UTC terms)
  assert.equal(tomorrowStart(Date.parse('2026-12-20T05:00:00Z')).toISOString(), '2026-12-20T21:00:00.000Z')
  assert.equal(tomorrowStart(Date.parse('2026-12-20T22:30:00Z')).toISOString(), '2026-12-21T21:00:00.000Z')
})
