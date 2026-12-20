import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { generateVapidKeys, vapidKey, vapidAuthorization, encryptPayload, decryptPayload, validKeys, validEndpoint, b64u, fromB64u } from './push.crypto.js'
import { deliver, orderMessage, sendOne } from './push.service.js'

// a browser's subscription keys (what PushManager.subscribe gives)
function fakeBrowser() {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  return { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(crypto.randomBytes(16)), priv: b64u(ecdh.getPrivateKey()) }
}

test('encryption round-trips (RFC 8291 aes128gcm), with a new key and salt every time', () => {
  const ua = fakeBrowser()
  const msg = JSON.stringify({ title: 'New order NX-1234', body: 'QAR 189, Doha', count: 3 })
  const a = encryptPayload(msg, ua), b = encryptPayload(msg, ua)
  assert.notDeepEqual(a, b)
  assert.equal(decryptPayload(a, { uaPrivate: ua.priv, uaPublic: ua.p256dh, auth: ua.auth }), msg)
  assert.equal(a.readUInt32BE(16), 4096)
  assert.equal(a[20], 65)
  assert.throws(() => decryptPayload(a, { uaPrivate: fakeBrowser().priv, uaPublic: ua.p256dh, auth: ua.auth }))
})

test('VAPID: keys are checked; the token verifies with the public key and has aud / exp / sub', () => {
  const k = generateVapidKeys()
  const key = vapidKey(k.publicKey, k.privateKey)
  assert.ok(key)
  assert.equal(vapidKey(k.publicKey, generateVapidKeys().privateKey), null) // not a pair
  assert.equal(vapidKey('short', k.privateKey), null)
  const h = vapidAuthorization({ endpoint: 'https://web.push.apple.com/abc', subject: 'mailto:a@b.co', publicKey: k.publicKey, key, now: 1_700_000_000_000 })
  const [, jwt, pub] = /^vapid t=([^,]+), k=(.+)$/.exec(h)
  assert.equal(pub, k.publicKey)
  const [hd, cl, sig] = jwt.split('.')
  const claims = JSON.parse(fromB64u(cl).toString())
  assert.deepEqual(claims, { aud: 'https://web.push.apple.com', exp: 1_700_000_000 + 12 * 3600, sub: 'mailto:a@b.co' })
  const p = fromB64u(k.publicKey)
  const pubKey = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33)) } })
  assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${cl}`), { key: pubKey, dsaEncoding: 'ieee-p1363' }, fromB64u(sig)))
})

test('subscription validation: only real push services, only valid keys', () => {
  const ua = fakeBrowser()
  assert.ok(validKeys(ua.p256dh, ua.auth))
  assert.equal(validKeys(ua.p256dh, b64u(crypto.randomBytes(8))), false)
  assert.equal(validKeys(b64u(Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)])), ua.auth), false) // not on the curve
  assert.equal(validKeys('not base64 !!', ua.auth), false)
  for (const ok of ['https://web.push.apple.com/QGx', 'https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://db5p.notify.windows.com/w/?token=x']) assert.ok(validEndpoint(ok), ok)
  for (const bad of ['http://web.push.apple.com/x', 'https://evil.example/x', 'https://web.push.apple.com.evil.example/x', 'https://web.push.apple.com:8443/x', 'https://user:pw@fcm.googleapis.com/x', 'javascript:alert(1)', 'https://127.0.0.1/x', '', 'x'.repeat(2000)]) assert.equal(validEndpoint(bad), false, bad)
})

test('the lock-screen message has the order number, total and city only', () => {
  const m = orderMessage({ _id: 'abc', orderNumber: 'NX-1234', total: 189.005, customer: { name: 'Sara', phone: '+97455123456', area: 'Doha', address: 'Street 5', zone: '55' } }, 3)
  assert.equal(m.title, 'New order NX-1234')
  assert.equal(m.body, 'QAR 189.01, Doha')
  assert.equal(m.count, 3)
  assert.ok(!JSON.stringify(m).includes('5512'))
  assert.ok(!/Sara|Street|55"/.test(JSON.stringify(m)))
})

test('deliver: 201 counts as sent, 404 / 410 remove the subscription, errors and timeouts never throw', async () => {
  const k = generateVapidKeys()
  process.env.VAPID_PUBLIC_KEY = k.publicKey
  process.env.VAPID_PRIVATE_KEY = k.privateKey
  process.env.VAPID_SUBJECT = 'mailto:test@example.com'
  delete process.env.PUSH_DRY_RUN
  const subs = ['a', 'b', 'c', 'd'].map((id) => ({ _id: id, endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, keys: fakeBrowser() }))
  const answers = { a: 201, b: 410, c: 404 }
  const removed = [], marked = []
  const fetchImpl = async (url, opts) => {
    assert.equal(opts.headers['Content-Encoding'], 'aes128gcm')
    assert.match(opts.headers.Authorization, /^vapid t=/)
    const id = url.split('/').pop()
    if (id === 'd') throw Object.assign(new Error('x'), { name: 'TimeoutError' })
    return { status: answers[id] }
  }
  const out = await deliver(subs, { title: 't', body: 'b', count: 0 }, { fetchImpl, remove: (id) => removed.push(id), mark: (id, s) => marked.push([id, s]) })
  assert.deepEqual(out, { sent: 1, removed: 2, failed: 1 })
  assert.deepEqual(removed.sort(), ['b', 'c'])
  // dry run: prepared, nothing sent
  process.env.PUSH_DRY_RUN = '1'
  let called = false
  assert.equal(await sendOne(subs[0], { t: 1 }, { fetchImpl: async () => { called = true; return { status: 201 } } }), 0)
  assert.equal(called, false)
  delete process.env.PUSH_DRY_RUN
  // a subscription to an address that is not a push service is never contacted
  assert.equal(await sendOne({ endpoint: 'https://evil.example/x', keys: fakeBrowser() }, {}, { fetchImpl: async () => { called = true; return { status: 201 } } }), 0)
  assert.equal(called, false)
})
