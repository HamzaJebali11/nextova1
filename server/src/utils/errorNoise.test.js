// Round 22: WebView noise is recognised, chunk errors are tagged "after a deploy", no personal data is kept
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNoise, tagOf, qatarDay, scrub } from './errorLog.js'

test('Android WebView noise is recognised (old pages still send it)', () => {
  assert.equal(isNoise('error: Error invoking postMessage: Java object is gone @ navigation_performance_logger_android:1'), true)
  assert.equal(isNoise('rejection: Java object is gone'), true)
  assert.equal(isNoise('error: Script error.'), true)
  assert.equal(isNoise('error: Cannot read properties of undefined'), false)
})

test('chunk and MIME errors are tagged as after a deploy', () => {
  assert.equal(tagOf("boundary: 'text/html' is not a valid JavaScript MIME type."), 'deploy')
  assert.equal(tagOf('error: Failed to fetch dynamically imported module: https://x/assets/ExitOffer-1.js'), 'deploy')
  assert.equal(tagOf('boundary: Importing a module script failed.'), 'deploy')
  assert.equal(tagOf('error: x is not a function'), '')
})

test('Qatar day and no personal data', () => {
  assert.equal(qatarDay(new Date('2027-01-01T21:30:00Z')), '2027-01-02')
  const s = scrub('Failed to fetch https://nextova.store/product/a?phone=97455123456&name=Ali call +974 5512 3456 a@b.qa')
  assert.ok(!/97455123456|5512 3456|a@b\.qa|name=Ali/.test(s), s)
})
