// LIVE VISITORS SUMMARY (pure, no database): every block of the admin "Live now" card is computed here from the SAME
// rows (one query of the live visitors seen in the window) so the numbers always agree:
//   total = sum(byPage) = sum(byDevice) (as far as the device is known) and byPage.product = sum(viewing[].count).
// A product page is resolved to a product by its id, else by the slug of its link; a page that matches no product
// (deleted product, mistyped link, page opened before the product loaded on an old client) is still listed, as
// "Unknown product page" with its link, never hidden.

export const LIVE_PAGES = ['home', 'shop', 'category', 'product', 'cart', 'checkout', 'confirmation', 'other']
export const LIVE_DEVICES = ['phone', 'tablet', 'desktop']
export const MAX_VIEWING = 50 // rows in "Now viewing"; anything beyond is one "N other products" row (the sum still holds)

// rows: [{ page, device, product (id | null), slug (string | undefined) }]
// products: [{ _id, name: { en, ar }, slug, images: [{ url }], isActive }] (found by id or slug)
export function summarizeLive(rows, products = []) {
  const byPage = Object.fromEntries(LIVE_PAGES.map((p) => [p, 0]))
  const byDevice = Object.fromEntries(LIVE_DEVICES.map((d) => [d, 0]))
  const byId = new Map(products.map((p) => [String(p._id), p]))
  const bySlug = new Map(products.filter((p) => p.slug).map((p) => [p.slug, p]))
  const views = new Map()

  for (const v of rows) {
    const page = LIVE_PAGES.includes(v.page) ? v.page : 'other'
    byPage[page]++
    if (LIVE_DEVICES.includes(v.device)) byDevice[v.device]++
    if (page !== 'product') continue
    const slug = typeof v.slug === 'string' && v.slug ? v.slug : null
    const p = (v.product && byId.get(String(v.product))) || (slug && bySlug.get(slug)) || null
    const key = p ? `p:${p._id}` : `u:${slug || ''}`
    const row = views.get(key) || (p
      ? { key, id: String(p._id), name: p.name?.en || p.name?.ar || '(no name)', slug: p.slug, image: p.images?.[0]?.url || '', active: p.isActive !== false, count: 0 }
      : { key, id: null, name: 'Unknown product page', path: slug ? `/product/${slug}` : '/product/…', unknown: true, count: 0 })
    row.count++
    views.set(key, row)
  }

  // most viewers first; same count: known products before unknown pages, then by name (stable order between polls)
  const all = [...views.values()].sort((a, b) => b.count - a.count || Number(!!a.unknown) - Number(!!b.unknown) || a.name.localeCompare(b.name))
  const viewing = all.slice(0, MAX_VIEWING)
  const rest = all.slice(MAX_VIEWING)
  if (rest.length) {
    viewing.push({ key: 'others', id: null, name: `${rest.length} other product page${rest.length === 1 ? '' : 's'}`, others: true, count: rest.reduce((s, r) => s + r.count, 0) })
  }
  return { total: rows.length, byPage, byDevice, viewing }
}

// the products to look up for these rows (ids and slugs), for one query
export function lookupKeys(rows) {
  const ids = new Set(), slugs = new Set()
  for (const v of rows) {
    if (v.page !== 'product') continue
    if (v.product) ids.add(String(v.product))
    if (typeof v.slug === 'string' && v.slug) slugs.add(v.slug)
  }
  return { ids: [...ids], slugs: [...slugs] }
}
