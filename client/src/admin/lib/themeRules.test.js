// node --test src/admin/lib/themeRules.test.js  (Round 22: the night mode rules)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanPref, inSchedule, qatarMinutes, resolveTheme, isThemedPath } from './themeRules.js'

// a Qatar time (UTC+3) on 1 Jan 2027
const q = (hhmm) => new Date(`2027-01-01T${hhmm}:00+03:00`)

test('unknown or missing choice: light (nothing changes on deploy)', () => {
  assert.deepEqual(cleanPref(null), { mode: 'light', from: '19:00', to: '06:00' })
  assert.equal(cleanPref({ mode: 'purple' }).mode, 'light')
  assert.equal(cleanPref({ mode: 'scheduled', from: '25:00', to: '6' }).from, '19:00')
  assert.equal(resolveTheme(cleanPref(null), q('23:00'), true), 'light')
})

test('Qatar minutes do not depend on the computer time zone', () => {
  assert.equal(qatarMinutes(new Date('2027-01-01T16:00:00Z')), 19 * 60)
  assert.equal(qatarMinutes(new Date('2027-01-01T21:30:00Z')), 30) // 00:30 the next day in Qatar
})

test('scheduled 19:00 -> 06:00 crosses midnight, boundaries exact', () => {
  const p = cleanPref({ mode: 'scheduled' })
  assert.equal(inSchedule(p, q('18:59')), false)
  assert.equal(inSchedule(p, q('19:00')), true)
  assert.equal(inSchedule(p, q('23:59')), true)
  assert.equal(inSchedule(p, q('00:00')), true)
  assert.equal(inSchedule(p, q('05:59')), true)
  assert.equal(inSchedule(p, q('06:00')), false)
  assert.equal(inSchedule(p, q('12:00')), false)
})

test('a daytime window and an empty window', () => {
  assert.equal(inSchedule({ from: '08:00', to: '17:00' }, q('08:00')), true)
  assert.equal(inSchedule({ from: '08:00', to: '17:00' }, q('17:00')), false)
  assert.equal(inSchedule({ from: '07:00', to: '07:00' }, q('07:00')), false)
})

test('modes', () => {
  assert.equal(resolveTheme({ mode: 'dark' }, q('12:00'), false), 'dark')
  assert.equal(resolveTheme({ mode: 'light' }, q('23:00'), true), 'light')
  assert.equal(resolveTheme({ mode: 'auto' }, q('12:00'), true), 'dark')
  assert.equal(resolveTheme({ mode: 'auto' }, q('23:00'), false), 'light')
})

test('only admin pages are themed (login yes, print slips and the shop no)', () => {
  for (const p of ['/admin', '/admin/login', '/admin/orders', '/admin/ads-costs/1']) assert.equal(isThemedPath(p), true, p)
  for (const p of ['/', '/shop', '/product/x', '/administrator', '/admin/print']) assert.equal(isThemedPath(p), false, p)
})
