// PRODUCT VISIBILITY: the ONE place that says which products a customer may see. Every storefront list (shop,
// categories, home, search and suggestions, related, hero, best-seller chips, recent-order popup, latest reviews,
// sitemap) uses LISTED; a direct product link (and ordering) uses REACHABLE.
//
//   Visible            isActive true                     listed + direct link
//   Hidden (ads only)  isActive true  + adsOnly true     direct link only (noindex), orderable
//   Hidden             isActive false                    nowhere (as before)
//   Pending deletion   isActive false + lifecycle        nowhere: the direct link answers "not found"
//   Archived           isActive false + lifecycle        nowhere, for ever (kept for old orders and reports)
//
// Older products have no adsOnly / lifecycle field and behave exactly as before.

export const REACHABLE = Object.freeze({ isActive: true, lifecycle: { $exists: false } })
export const LISTED = Object.freeze({ isActive: true, adsOnly: { $ne: true }, lifecycle: { $exists: false } })

// a storefront list filter: your filter plus the listing rule (the rule always wins over the same keys)
export const listed = (filter = {}) => ({ ...filter, ...LISTED })
export const reachable = (filter = {}) => ({ ...filter, ...REACHABLE })

// the same rule on a product already loaded (populate results, lists built in memory)
export const isListed = (p) => !!p && p.isActive !== false && p.adsOnly !== true && !p.lifecycle
export const isReachable = (p) => !!p && p.isActive !== false && !p.lifecycle

// storefront caches that hold product lists: emptied whenever a product's visibility changes
const clearers = new Set()
export function onVisibilityChange(fn) { clearers.add(fn) }
export function visibilityChanged() {
  for (const fn of clearers) {
    try { fn() } catch { /* a cache that cannot be cleared expires by itself */ }
  }
}

// ADMIN REPORTS: an archived product keeps its name and pictures; its name is shown with "(archived)" everywhere the
// admin sees it (best seller, pieces by option, reports, Excel, ad spend, orders by product). Use on a lean list.
export const ARCHIVED_EN = ' (archived)'
export function archivedLabels(list) {
  return (list || []).map((p) => (p?.lifecycle === 'archived'
    ? { ...p, name: { ...(p.name || {}), en: `${p.name?.en || p.name?.ar || ''}${ARCHIVED_EN}`, ...(p.name?.ar ? { ar: `${p.name.ar} (مؤرشف)` } : {}) } }
    : p))
}
