// THE conversion rate (utils/conversion.js): all orders placed (not cancelled) ÷ unique visitors, by order date.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rateOf, summarize, parseSources, sourceKey, SOURCES, conversionSheetRows } from './conversion.js'

const rows = (list) => list.map(([day, source, n]) => ({ _id: { day, source }, n }))

test('rateOf: one decimal, n/a without visitors, never NaN / infinity / negative, may pass 100', () => {
  assert.equal(rateOf(3, 10), 30)
  assert.equal(rateOf(2, 10), 20)
  assert.equal(rateOf(1, 3), 33.3)
  assert.equal(rateOf(0, 10), 0)
  assert.equal(rateOf(5, 0), null)
  assert.equal(rateOf(0, 0), null)
  assert.equal(rateOf(12, 10), 120)
  assert.equal(rateOf(NaN, 10), null)
  assert.equal(rateOf(-1, 10), null)
  assert.equal(rateOf(1, Infinity), null)
})

test('a day with 10 visitors, 2 website orders and 1 manual order: 30% (website only 20%)', () => {
  const c = summarize('2026-12-01', '2026-12-01', rows([['2026-12-01', 'website', 2], ['2026-12-01', 'whatsapp', 1]]), 10, { '2026-12-01': 10 })
  assert.equal(c.rate, 30)
  assert.equal(c.allRate, 30)
  assert.equal(c.websiteRate, 20)
  assert.deepEqual(c.breakdown, { website: 2, manual: 1, recovered: 0 })
  assert.equal(c.days[0].rate, 30)
  assert.equal(c.days[0].websiteRate, 20)
})

test('switch off (website only) gives the website number; chosen sources only', () => {
  const r = rows([['2026-12-01', 'website', 2], ['2026-12-01', 'whatsapp', 1], ['2026-12-01', 'phone', 1], ['2026-12-01', 'recovered', 1]])
  assert.equal(summarize('2026-12-01', '2026-12-01', r, 10, {}, ['website']).rate, 20)
  assert.equal(summarize('2026-12-01', '2026-12-01', r, 10, {}, ['website', 'whatsapp']).rate, 30)
  assert.equal(summarize('2026-12-01', '2026-12-01', r, 10, {}).rate, 50)
  // a recovered order counts once (one order, its own source)
  assert.equal(summarize('2026-12-01', '2026-12-01', r, 10, {}).bySource.recovered, 1)
})

test('older orders: no source = website; an unknown source = other (manual)', () => {
  assert.equal(sourceKey(undefined), 'website')
  assert.equal(sourceKey(null), 'website')
  assert.equal(sourceKey('whatsapp'), 'whatsapp')
  assert.equal(sourceKey('fax'), 'other')
  const c = summarize('2026-12-01', '2026-12-01', rows([['2026-12-01', null, 1], ['2026-12-01', 'fax', 1]]), 4, {})
  assert.equal(c.bySource.website, 1)
  assert.equal(c.bySource.other, 1)
  assert.equal(c.rate, 50)
})

test('zero visitors: n/a; more orders than visitors: the real number (shown 100%+)', () => {
  const z = summarize('2026-12-01', '2026-12-01', rows([['2026-12-01', 'whatsapp', 3]]), 0, {})
  assert.equal(z.rate, null)
  assert.equal(z.websiteRate, null)
  const m = summarize('2026-12-01', '2026-12-01', rows([['2026-12-01', 'whatsapp', 5]]), 2, {})
  assert.equal(m.rate, 250)
  const sheet = conversionSheetRows(m, z)
  assert.match(String(sheet[0][1]), /100%\+/)
  assert.match(String(sheet[0][2]), /n\/a/)
})

test('orders are placed on their own Qatar day; days outside the range are ignored', () => {
  const c = summarize('2026-12-01', '2026-12-03', rows([['2026-12-01', 'website', 1], ['2026-12-03', 'whatsapp', 2], ['2026-12-09', 'website', 7]]), 6, { '2026-12-01': 2, '2026-12-03': 4 })
  assert.deepEqual(c.days.map((d) => [d.day, d.orders, d.visitors]), [['2026-12-01', 1, 2], ['2026-12-02', 0, 0], ['2026-12-03', 2, 4]])
  assert.equal(c.days[1].rate, null)
})

test('parseSources is strict', () => {
  assert.deepEqual(parseSources(undefined), SOURCES)
  assert.deepEqual(parseSources('all'), SOURCES)
  assert.deepEqual(parseSources(''), SOURCES)
  assert.deepEqual(parseSources('whatsapp,website'), ['website', 'whatsapp']) // fixed order
  assert.deepEqual(parseSources('website'), ['website'])
  for (const bad of [['website'], { $ne: 1 }, 'website,$where', 'nope', ',', 5, 'x'.repeat(200)]) {
    assert.throws(() => parseSources(bad), (e) => e.status === 400)
  }
})
