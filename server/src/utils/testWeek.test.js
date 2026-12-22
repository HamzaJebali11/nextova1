// Unit tests: weekly test products (week, slots, blue dot, delete rules), the Dashboard greeting (client helper,
// Qatar time whatever the machine's time zone), the visibility rule and the Cloudinary picture guard.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  weekStartOf, weekOf, weekLabel, weekCode, dayOfWeek, blueDot, visibilityOf, flagsFor, slotsOf, canDelete,
  deleteOrArchive, historyLine, testSettings,
} from './testWeek.js'
import { isListed, isReachable, listed, LISTED, archivedLabels } from './visibility.js'
import { assetOf, productMedia } from './cloudinary.js'
import { greeting, slotOf, firstName } from '../../../client/src/admin/lib/greeting.js'

const Q = (s) => new Date(`${s}+03:00`).getTime() // a Qatar wall-clock time
const iso = (d) => d.toISOString()

test('week: Saturday 23:59 Qatar is the old week, Sunday 00:00 the new one', () => {
  assert.equal(iso(weekStartOf(Q('2026-12-26T23:59:59'))), iso(new Date('2026-12-19T21:00:00Z'))) // Sun 20 Dec 00:00 Qatar
  assert.equal(iso(weekStartOf(Q('2026-12-27T00:00:00'))), iso(new Date('2026-12-26T21:00:00Z'))) // Sun 27 Dec 00:00 Qatar
  assert.equal(iso(weekStartOf(Q('2026-12-20T00:00:00'))), iso(new Date('2026-12-19T21:00:00Z')))
  // 21:00 UTC on Saturday is already Sunday in Qatar
  assert.equal(iso(weekStartOf(new Date('2026-12-26T21:00:00Z').getTime())), iso(new Date('2026-12-26T21:00:00Z')))
  assert.equal(iso(weekStartOf(new Date('2026-12-26T20:59:59Z').getTime())), iso(new Date('2026-12-19T21:00:00Z')))
  const w = weekOf(Q('2026-12-22T10:00:00'))
  assert.equal(w.end.getTime() + 1, w.next.getTime())
  assert.equal(w.next - w.start, 7 * 24 * 3600 * 1000)
})

test('week: another start day (Monday) and labels across months / years', () => {
  assert.equal(iso(weekStartOf(Q('2026-12-27T12:00:00'), 1)), iso(new Date('2026-12-20T21:00:00Z'))) // Mon 21 Dec
  assert.equal(weekLabel(weekStartOf(Q('2026-12-22T10:00:00'))), 'Week of 20 to 26 December')
  assert.equal(weekLabel(weekStartOf(Q('2026-12-29T10:00:00'))), 'Week of 27 December to 2 January')
  assert.equal(weekCode(weekStartOf(Q('2026-12-22T10:00:00'))), '2026-52')
  assert.equal(weekCode(weekStartOf(Q('2026-12-29T10:00:00'))), '2026-53') // Thu 31 Dec 2026 is ISO week 53
  assert.equal(weekCode(weekStartOf(Q('2027-01-05T10:00:00'))), '2027-01')
})

test('blue dot: grey before Thursday, blue from Thursday while fewer than 3 run, grey with 3', () => {
  assert.equal(dayOfWeek(Q('2026-12-20T00:00:00')), 0)
  assert.equal(blueDot(Q('2026-12-23T23:59:00'), 0), false) // Wednesday
  assert.equal(blueDot(Q('2026-12-24T00:00:00'), 2), true)  // Thursday
  assert.equal(blueDot(Q('2026-12-26T23:59:00'), 2), true)  // Saturday
  assert.equal(blueDot(Q('2026-12-24T09:00:00'), 3), false) // done
  assert.equal(blueDot(Q('2026-12-27T00:00:00'), 0), false) // a new week starts grey
  assert.equal(blueDot(Q('2026-12-22T09:00:00'), 1, { weekStartsOn: 0, blueDotDay: 2 }), true) // Tuesday setting
})

test('settings: missing or broken values = the defaults', () => {
  assert.deepEqual(testSettings({}), { weekStartsOn: 0, blueDotDay: 4, reminderDays: 5, restoreDays: 7 })
  assert.deepEqual(testSettings({ testWeekStartsOn: '1', testBlueDotDay: 9, testResultReminderDays: 2.5, testRestoreDays: 0 }), { weekStartsOn: 0, blueDotDay: 4, reminderDays: 5, restoreDays: 7 })
  assert.deepEqual(testSettings({ testWeekStartsOn: 1, testBlueDotDay: 3, testResultReminderDays: 9, testRestoreDays: 14 }), { weekStartsOn: 1, blueDotDay: 3, reminderDays: 9, restoreDays: 14 })
})

test('slots: oldest first, 3 slots, the rest are extras (0 to 4 products)', () => {
  const p = (id, t) => ({ _id: id, testAddedAt: new Date(t) })
  assert.deepEqual(slotsOf([]).slots, [null, null, null])
  assert.equal(slotsOf([p('a', 1)]).slots.filter(Boolean).length, 1)
  const four = slotsOf([p('d', 4), p('b', 2), p('a', 1), p('c', 3)])
  assert.deepEqual(four.slots.map((x) => x._id), ['a', 'b', 'c'])
  assert.deepEqual(four.extras.map((x) => x._id), ['d'])
})

test('visibility: the flags and the admin labels', () => {
  assert.equal(visibilityOf({ isActive: true }), 'visible')
  assert.equal(visibilityOf({}), 'visible') // an older product
  assert.equal(visibilityOf({ isActive: true, adsOnly: true }), 'ads')
  assert.equal(visibilityOf({ isActive: false, adsOnly: true }), 'hidden')
  assert.equal(visibilityOf({ isActive: false, lifecycle: 'pending_delete' }), 'pending')
  assert.equal(visibilityOf({ isActive: false, lifecycle: 'archived' }), 'archived')
  assert.deepEqual(flagsFor('ads'), { isActive: true, adsOnly: true })
  assert.deepEqual(flagsFor('hidden'), { isActive: false })
  assert.deepEqual(flagsFor('visible'), { isActive: true })
  // the storefront rule
  assert.equal(isListed({ isActive: true }), true)
  assert.equal(isListed({ isActive: true, adsOnly: true }), false)
  assert.equal(isReachable({ isActive: true, adsOnly: true }), true)
  assert.equal(isReachable({ isActive: false, lifecycle: 'pending_delete' }), false)
  assert.equal(isListed(null), false)
  assert.deepEqual(listed({ isActive: false, category: 1 }), { category: 1, ...LISTED }) // the rule always wins
  const [a, b] = archivedLabels([{ name: { en: 'Lamp', ar: 'مصباح' }, lifecycle: 'archived' }, { name: { en: 'Mug' } }])
  assert.equal(a.name.en, 'Lamp (archived)')
  assert.equal(b.name.en, 'Mug')
})

test('delete rules: only a confirmed "Not winning" test product after its window', () => {
  const now = Date.UTC(2026, 11, 22)
  const base = { isTest: true, testResult: 'lose', lifecycle: 'pending_delete', deleteAfter: new Date(now - 1) }
  assert.equal(canDelete(base, now), true)
  assert.equal(canDelete({ ...base, lifecycle: 'deleting' }, now), true)
  assert.equal(canDelete({ ...base, deleteAfter: new Date(now + 1000) }, now), false) // window still open
  assert.equal(canDelete({ ...base, isTest: undefined }, now), false)                  // not a test product
  assert.equal(canDelete({ ...base, testResult: 'win' }, now), false)                  // a winner
  assert.equal(canDelete({ ...base, testResult: undefined }, now), false)              // never confirmed
  assert.equal(canDelete({ ...base, lifecycle: undefined }, now), false)
  assert.equal(canDelete({ ...base, lifecycle: 'archived' }, now), false)
  assert.equal(canDelete({ ...base, deleteAfter: '2020-01-01' }, now), false)          // not a real date
  assert.equal(canDelete(null, now), false)
  assert.equal(deleteOrArchive({ orders: 0, leads: 0, reviews: 0 }), 'delete')
  assert.equal(deleteOrArchive({ orders: 1, leads: 0 }), 'archive')
  assert.equal(deleteOrArchive({ orders: 0, waitingList: 2 }), 'archive')
})

test('history: weeks with 3 running among the last 12 (this week not counted)', () => {
  const cur = new Date('2026-12-19T21:00:00Z')
  const wk = (i) => cur.getTime() - i * 7 * 24 * 3600 * 1000
  const m = new Map([[wk(1), 3], [wk(2), 4], [wk(3), 2], [wk(12), 3], [wk(13), 3], [cur.getTime(), 3]])
  assert.deepEqual(historyLine(m, cur, 12), { full: 3, of: 12 })
})

test('cloudinary: only this account\'s nextova/products pictures can be removed', () => {
  const c = 'demo'
  assert.deepEqual(assetOf('https://res.cloudinary.com/demo/image/upload/v17/nextova/products/abc.jpg', c), { type: 'image', publicId: 'nextova/products/abc' })
  assert.deepEqual(assetOf('https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1/nextova/products/x/y.webp', c), { type: 'image', publicId: 'nextova/products/x/y' })
  assert.deepEqual(assetOf('https://res.cloudinary.com/demo/video/upload/v1/nextova/products/clip.mp4', c), { type: 'video', publicId: 'nextova/products/clip' })
  assert.equal(assetOf('https://res.cloudinary.com/other/image/upload/v1/nextova/products/abc.jpg', c), null) // another account
  assert.equal(assetOf('https://res.cloudinary.com/demo/image/upload/v1/nextova/reviews/abc.jpg', c), null)  // review photos
  assert.equal(assetOf('http://res.cloudinary.com/demo/image/upload/v1/nextova/products/abc.jpg', c), null)  // not https
  assert.equal(assetOf('https://evil.com/demo/image/upload/nextova/products/abc.jpg', c), null)
  assert.equal(assetOf('https://res.cloudinary.com/demo/image/upload/nextova/products/../settings/logo.png', c), null)
  assert.equal(assetOf(undefined, c), null)
  assert.equal(assetOf('https://res.cloudinary.com/demo/image/upload/v1/nextova/products/abc.jpg', undefined), null) // not configured
  const media = productMedia({
    images: [{ url: 'a' }, { url: 'b' }], variants: [{ image: 'c' }], optionTypes: [{ values: [{ image: 'd' }] }],
    addons: [{ image: 'e', images: ['e', 'f'] }], angles: [{ image: 'g' }], descriptionImages: { en: [{ url: 'h' }], ar: [{ url: 'i' }] }, video: { url: 'j' },
  })
  assert.deepEqual(media.sort(), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'])
})

test('greeting: every slot boundary in Qatar time (mocked clock)', () => {
  const at = (hm) => Q(`2026-12-22T${hm}:00`)
  const cases = [['04:59', 'night'], ['05:00', 'morning'], ['11:59', 'morning'], ['12:00', 'afternoon'], ['16:59', 'afternoon'],
    ['17:00', 'evening'], ['20:59', 'evening'], ['21:00', 'night'], ['23:59', 'night'], ['00:00', 'night']]
  for (const [hm, slot] of cases) assert.equal(greeting(at(hm), 'Hamza Jebali').slot, slot, hm)
  assert.equal(greeting(at('05:00'), 'Hamza Jebali').text, 'Good morning, Hamza')
  assert.equal(greeting(at('12:00'), '').text, 'Good afternoon')
  assert.equal(greeting(at('17:00'), 'x@y.com').text, 'Good evening') // never an e-mail
  assert.equal(greeting(at('21:00'), '64b7f0c2a1b2c3d4e5f60718').text, 'Good night') // never an id
  assert.equal(greeting(at('09:00'), 'Hamza').date, 'Tuesday, 22 December')
  // midnight in Qatar is still the evening before in UTC: the date is the Qatar date
  assert.equal(greeting(Q('2026-12-23T00:30:00'), '').date, 'Wednesday, 23 December')
  assert.equal(greeting(at('09:00'), 'حمزة', 'ar').text, 'صباح الخير، حمزة')
  assert.equal(slotOf(4), 'night')
  assert.equal(firstName('  <b>Hamza</b> J '), '<b>Hamza</b>') // shown as text (React escapes it), never as HTML
})

test('greeting: the machine time zone does not matter', () => {
  const ms = Q('2026-12-22T11:59:00')
  const before = process.env.TZ
  for (const tz of ['America/New_York', 'Asia/Tokyo', 'UTC']) {
    process.env.TZ = tz
    assert.equal(greeting(ms, 'Hamza').slot, 'morning', tz)
  }
  process.env.TZ = before
})
