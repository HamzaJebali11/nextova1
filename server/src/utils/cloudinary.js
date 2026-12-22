import crypto from 'crypto'

// CLOUDINARY PICTURE DELETION (weekly test products that are deleted for good). Only pictures of THIS store's account,
// in the admin upload folder nextova/products/, can ever be removed; anything else (other accounts, review photos,
// links to other sites) is left alone. CLOUDINARY_DRY_RUN=1, or no Cloudinary keys, removes nothing (it only says
// what it would remove). Tests replace the remover with setRemover() and never call Cloudinary.
const FOLDER = 'nextova/products/'

function config() {
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: secret } = process.env
  return cloudName && apiKey && secret ? { cloudName, apiKey, secret } : null
}

// "https://res.cloudinary.com/<cloud>/image/upload/<transforms>/v123/nextova/products/abc.jpg"
//   -> { type: 'image', publicId: 'nextova/products/abc' } ; anything else -> null
export function assetOf(url, cloudName = config()?.cloudName) {
  if (typeof url !== 'string' || !cloudName) return null
  let u
  try { u = new URL(url) } catch { return null }
  if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com') return null
  const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] !== cloudName || !['image', 'video'].includes(parts[1]) || parts[2] !== 'upload') return null
  const rest = parts.slice(3)
  // the folder starts after the optional transformations and version (v123)
  const at = rest.findIndex((_, k) => rest.slice(k).join('/').startsWith(FOLDER))
  if (at < 0) return null
  const path = rest.slice(at).join('/')
  if (!path.startsWith(FOLDER) || path.includes('..')) return null
  return { type: parts[1], publicId: path.replace(/\.[a-z0-9]{2,5}$/i, '') }
}

async function destroy({ type, publicId }) {
  const c = config()
  const timestamp = Math.round(Date.now() / 1000)
  const signature = crypto.createHash('sha1').update(`public_id=${publicId}&timestamp=${timestamp}${c.secret}`).digest('hex')
  const body = new URLSearchParams({ public_id: publicId, timestamp: String(timestamp), api_key: c.apiKey, signature })
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(c.cloudName)}/${type}/destroy`, { method: 'POST', body })
  const d = await res.json().catch(() => ({}))
  return res.ok && (d.result === 'ok' || d.result === 'not found')
}

let remover = null // tests: a fake remover
export function setRemover(fn) { remover = fn }

// removes the given assets; returns { removed, failed, dryRun }
export async function removeAssets(assets) {
  const dryRun = !remover && (process.env.CLOUDINARY_DRY_RUN === '1' || !config())
  let removed = 0, failed = 0
  for (const a of assets) {
    if (dryRun) continue
    try { (await (remover || destroy)(a)) ? removed++ : failed++ } catch { failed++ }
  }
  return { removed, failed, dryRun }
}

// every picture / video link saved on a product (gallery, options, add-ons, ad angles, description pictures, video)
export function productMedia(p) {
  const urls = new Set()
  const add = (u) => { if (typeof u === 'string' && u) urls.add(u) }
  for (const i of p?.images || []) add(i?.url)
  for (const v of p?.variants || []) add(v?.image)
  for (const t of p?.optionTypes || []) for (const v of t?.values || []) add(v?.image)
  for (const a of p?.addons || []) { add(a?.image); for (const u of a?.images || []) add(u) }
  for (const a of p?.angles || []) add(a?.image)
  for (const k of ['en', 'ar']) for (const d of p?.descriptionImages?.[k] || []) add(d?.url)
  add(p?.video?.url)
  return [...urls]
}
