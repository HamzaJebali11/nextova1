// "PRESELECTED BUNDLE" of a bundle-only product (product form, under its bundles), like "Preselected when a visitor
// opens the page" of the pack offers. One field for the product and one per option (from the option's own bundles, else
// the product's). Display only: the storefront never preselects a bundle that is out of stock (it takes the next one in
// stock), a deleted bundle falls back to the first available, and the server prices the order from the real bundle.

const sel = 'w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900 min-h-11'
const label = (r) => {
  const name = (r.descEn || '').trim() || (r.en || '').trim() || `${r.qty}-bundle`
  return `${name.slice(0, 60)}${String(r.price).trim() !== '' ? ` · QAR ${r.price}` : ''}`
}
// the bundle rows with a valid whole quantity, each size once
const sizes = (rows) => {
  const seen = new Set()
  return (rows || []).filter((r) => {
    const q = Number(r.qty)
    if (!Number.isInteger(q) || q < 1 || q > 100 || seen.has(q)) return false
    seen.add(q)
    return true
  })
}

export default function BundlePresets({ productRows, options, presetProduct, presetOptions, onProduct, onOption }) {
  const product = sizes(productRows)
  const own = options.map((o) => { const mine = sizes(o.rows); return { ...o, rows: mine.length ? mine : product, shared: !mine.length } }).filter((o) => o.rows.length)
  return (
    <div className="mt-3 rounded-xl bg-emerald-50 p-3" data-bundle-presets>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">Preselected bundle</span>
        <select className={sel} value={product.some((r) => String(Number(r.qty)) === presetProduct) ? presetProduct : '0'}
          onChange={(e) => onProduct(e.target.value)} data-preset-product>
          <option value="0">First available</option>
          {product.map((r) => <option key={r.k} value={String(Number(r.qty))}>{label(r)}</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs text-gray-600">
        Selected when a visitor opens the page, as for pack offers; the customer can change it. A bundle that is out of
        stock is never preselected (the next one in stock is). The ad link&apos;s <code>?pack=3</code> still wins.
      </p>
      {own.length > 0 && (
        <div className="mt-3 flex flex-col gap-2" data-preset-options>
          <div className="text-xs font-semibold text-gray-700">Per option</div>
          {own.map((o) => {
            const v = presetOptions[o.name] ?? ''
            return (
              <label key={o.name} className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:items-center">
                <span className="truncate text-sm">{o.name}{o.shared && <span className="ms-1 text-xs text-gray-500">(product bundles)</span>}</span>
                <select className={sel} value={v === '' || v === '0' || o.rows.some((r) => String(Number(r.qty)) === v) ? v : ''}
                  onChange={(e) => onOption(o.name, e.target.value)} data-preset-option={o.name}>
                  <option value="">Same as the product</option>
                  <option value="0">First available</option>
                  {o.rows.map((r) => <option key={r.k} value={String(Number(r.qty))}>{label(r)}</option>)}
                </select>
              </label>
            )
          })}
        </div>
      )}
    </div>
  )
}
