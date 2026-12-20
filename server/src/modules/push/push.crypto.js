// WEB PUSH with Node's built-in crypto only (no package): VAPID (RFC 8292) and the "aes128gcm" payload encryption
// (RFC 8291 + RFC 8188). Pure functions: no network, no database, no logging (keys are never printed).
import crypto from 'node:crypto'

export const b64u = (buf) => Buffer.from(buf).toString('base64url')
export const fromB64u = (s) => Buffer.from(String(s), 'base64url')

// a new VAPID key pair: { publicKey (65-byte uncompressed point), privateKey (32-byte scalar) } as base64url
export function generateVapidKeys() {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) }
}

// checks the VAPID keys from the environment; returns a KeyObject for signing, or null when they are missing / wrong
export function vapidKey(publicKey, privateKey) {
  try {
    const pub = fromB64u(publicKey), d = fromB64u(privateKey)
    if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32) return null
    const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } })
    // the public key must belong to the private key
    const check = crypto.createECDH('prime256v1')
    check.setPrivateKey(d)
    if (!check.getPublicKey().equals(pub)) return null
    return key
  } catch {
    return null
  }
}

// VAPID header for one push service (aud = its origin), valid 12 hours
export function vapidAuthorization({ endpoint, subject, publicKey, key, now = Date.now() }) {
  const aud = new URL(endpoint).origin
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }))
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' })
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`
}

// a browser's subscription keys: p256dh = 65-byte uncompressed P-256 point, auth = 16 bytes
export function validKeys(p256dh, auth) {
  try {
    const p = fromB64u(p256dh), a = fromB64u(auth)
    if (p.length !== 65 || p[0] !== 4 || a.length !== 16) return false
    // throws when the point is not on the curve
    crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33, 65)) } })
    return true
  } catch {
    return false
  }
}

const hkdf = (ikm, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len))

// encrypts one message for one subscription (RFC 8291). Returns the request body (one record).
// asKeys / salt can be given for a test; normally a new key pair and salt are made for every message.
export function encryptPayload(payload, { p256dh, auth }, { asKeys, salt } = {}) {
  const ua = fromB64u(p256dh), secret = fromB64u(auth)
  const ecdh = crypto.createECDH('prime256v1')
  if (asKeys) ecdh.setPrivateKey(asKeys.privateKey)
  else ecdh.generateKeys()
  const asPublic = ecdh.getPublicKey()
  const shared = ecdh.computeSecret(ua)
  const ikm = hkdf(shared, secret, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPublic]), 32)
  const s = salt || crypto.randomBytes(16)
  const cek = hkdf(ikm, s, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(ikm, s, Buffer.from('Content-Encoding: nonce\0'), 12)
  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]) // 0x02 = last (and only) record, no padding
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce)
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  const rs = Buffer.alloc(4)
  rs.writeUInt32BE(4096)
  return Buffer.concat([s, rs, Buffer.from([asPublic.length]), asPublic, body])
}

// the receiving side (what the browser does), used by the tests to prove the encryption round-trips
export function decryptPayload(body, { uaPrivate, uaPublic, auth }) {
  const salt = body.subarray(0, 16)
  const idlen = body[20]
  const asPublic = body.subarray(21, 21 + idlen)
  const data = body.subarray(21 + idlen)
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.setPrivateKey(fromB64u(uaPrivate))
  const shared = ecdh.computeSecret(asPublic)
  const ua = fromB64u(uaPublic)
  const ikm = hkdf(shared, fromB64u(auth), Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPublic]), 32)
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce)
  d.setAuthTag(data.subarray(data.length - 16))
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()])
  if (plain[plain.length - 1] !== 2) throw new Error('bad padding')
  return plain.subarray(0, plain.length - 1).toString('utf8')
}

// push services a subscription may point to (the server only ever sends to these: no request to any other address)
export const PUSH_HOSTS = [
  /^web\.push\.apple\.com$/, // Safari / iPhone (iOS 16.4+)
  /^fcm\.googleapis\.com$/, // Chrome, Edge (Android, desktop)
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^[a-z0-9-]+\.notify\.windows\.com$/, // Edge on Windows (older)
]
export function validEndpoint(endpoint) {
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((rx) => rx.test(u.hostname)) && String(endpoint).length <= 1000
  } catch {
    return false
  }
}
