// node --test src/lib/round22.test.js  (Round 22: safe storage and the chunk retry, without a browser)
import { test } from 'node:test'
import assert from 'node:assert/strict'

test('safe storage: storage that throws on every access never throws here (memory instead)', async () => {
  const denied = () => { throw new Error("Failed to read the 'localStorage' property from 'Window': Access is denied for this document") }
  globalThis.window = {}
  Object.defineProperty(globalThis.window, 'localStorage', { get: denied, configurable: true })
  Object.defineProperty(globalThis.window, 'sessionStorage', { get: denied, configurable: true })
  const { local, session, storageWorks } = await import('./safeStorage.js')
  assert.equal(local.get('nx_cart'), null)
  assert.equal(local.set('nx_cart', '[1]'), false) // not really saved...
  assert.equal(local.get('nx_cart'), '[1]') // ...but kept for this page
  assert.deepEqual(local.getJSON('nx_cart', []), [1])
  assert.equal(local.setJSON('x', { a: 1 }), false)
  assert.deepEqual(local.getJSON('x'), { a: 1 })
  local.remove('x')
  assert.equal(local.get('x'), null)
  assert.equal(session.get('nx_lead'), null)
  assert.equal(local.getJSON('bad', 'fallback'), 'fallback')
  assert.equal(storageWorks(), false)
})

test('safe storage: a working storage is used; broken JSON gives the fallback', async () => {
  const mem = new Map()
  const fake = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
  globalThis.window = { localStorage: fake, sessionStorage: fake }
  const { local } = await import(`./safeStorage.js?fresh=${Date.now()}`)
  assert.equal(local.set('k', 'v'), true)
  assert.equal(mem.get('k'), 'v')
  mem.set('j', '{oops')
  assert.equal(local.getJSON('j', 7), 7)
  const full = { ...fake, setItem: () => { throw new Error('QuotaExceededError') } }
  globalThis.window = { localStorage: full, sessionStorage: full }
  assert.equal(local.set('big', 'x'), false)
  assert.equal(local.get('big'), 'x')
})

test('chunk errors are recognised (all four browser messages)', async () => {
  const { isChunkError } = await import('./lazyWithRetry.js')
  for (const m of [
    'Failed to fetch dynamically imported module: https://x/assets/Home-AB12.js',
    'Importing a module script failed.',
    'error loading dynamically imported module: https://x/assets/Shop-1.js',
    "'text/html' is not a valid JavaScript MIME type.",
  ]) assert.equal(isChunkError(new TypeError(m)), true, m)
  assert.equal(isChunkError(new Error('Cannot read properties of undefined')), false)
})

test('a chunk that fails once is tried again after 500 ms and then loads', async () => {
  delete globalThis.window
  const { importWithRetry } = await import('./lazyWithRetry.js')
  let n = 0
  const t0 = Date.now()
  const mod = await importWithRetry(async () => { n++; if (n === 1) throw new TypeError('Failed to fetch dynamically imported module: /assets/Shop-1.js'); return { default: 'Shop' } })
  assert.equal(mod.default, 'Shop')
  assert.equal(n, 2)
  assert.ok(Date.now() - t0 >= 480)
})

test('a chunk that keeps failing (and no reload possible) reaches the error screen; other errors are not retried', async () => {
  const { importWithRetry } = await import('./lazyWithRetry.js')
  let n = 0
  await assert.rejects(importWithRetry(async () => { n++; throw new TypeError('Importing a module script failed.') }), /Importing a module script failed/)
  assert.equal(n, 2)
  let m = 0
  await assert.rejects(importWithRetry(async () => { m++; throw new Error('real bug') }), /real bug/)
  assert.equal(m, 1)
})
