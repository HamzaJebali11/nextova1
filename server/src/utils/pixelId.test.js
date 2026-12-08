// Unit tests: Meta Pixel ID cleaning and checking (server and client copies must agree). Run: cd server && npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanPixelId, pixelIdProblem } from './pixelId.js'
import * as client from '../../../client/src/lib/pixelId.js'

const ok = (raw, want) => {
  const id = cleanPixelId(raw)
  assert.equal(id, want, `clean ${JSON.stringify(raw)}`)
  assert.equal(pixelIdProblem(id), null, `valid ${JSON.stringify(raw)}`)
  assert.equal(client.cleanPixelId(raw), want, 'client copy cleans the same')
}
const bad = (raw, code) => {
  const p = pixelIdProblem(cleanPixelId(raw))
  assert.equal(p?.code, code, `problem ${JSON.stringify(raw)}`)
  assert.ok(p.en && p.ar)
  assert.deepEqual(client.pixelIdProblem(client.cleanPixelId(raw)), p)
}

test('valid IDs of 15, 16 and 17 digits, kept as strings (no rounding)', () => {
  ok('123456789012345', '123456789012345')
  ok('1234567890123456', '1234567890123456')
  ok('98765432109876543', '98765432109876543') // above Number.MAX_SAFE_INTEGER: a number would change it
})

test('spaces, line breaks, LRM / RLM and other invisible characters are removed', () => {
  ok('  1234567890123456 \n', '1234567890123456')
  ok('\u200E1234567890123456\u200F', '1234567890123456')
  ok('\u202B1234 5678 9012 3456\u202C\uFEFF', '1234567890123456')
  ok('\u20661234567890123456\u2069\u200B', '1234567890123456')
  ok('١٢٣٤٥٦٧٨٩٠١٢٣٤٥٦', '1234567890123456') // Arabic-Indic digits from the Arabic interface
})

test('a pasted label or base code gives the digits', () => {
  ok('Pixel ID: 1234567890123456', '1234567890123456')
  ok('Dataset ID 1234567890123456', '1234567890123456')
  ok("<script>!function(f,b,e,v,n,t,s){...}(window, document,'script','https://connect.facebook.net/en_US/fbevents.js');\n fbq('init', '1234567890123456');\n fbq('track', 'PageView');</script>", '1234567890123456')
})

test('letters, too short, too long and empty', () => {
  bad('12345abc67890123', 'letters')
  bad('1234567890123456"); alert(1); //', 'letters')
  bad('1234567', 'short')
  bad('1'.repeat(21), 'long')
  bad('x'.repeat(5000), 'letters')
  assert.equal(cleanPixelId(''), '')
  assert.equal(pixelIdProblem(''), null) // empty = the pixel is off
  assert.equal(cleanPixelId(null), '')
})
