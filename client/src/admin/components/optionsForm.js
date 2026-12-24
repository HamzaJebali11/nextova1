// Product form <-> product data for OPTION TYPES (Size, Color) and their combinations.
// Each combination is saved as one variant named with its English values joined by " / " ("100 ml / Black"),
// so stock, orders and every printout keep working by name, exactly like the older variants.
// Numbers are kept per combination name: adding or removing a value keeps what was typed for the others.

export const SEP = ' / '

const num = (v) => (v === '' || v === null || v === undefined ? '' : v)

// OPTION BUNDLES in the form: [{ k, qty, price, en, ar, allowHigher, descEn, descAr, pieces }] (text while typing; k = a
// stable row key). descEn / descAr / pieces are only used by bundle-only products (sold in bundles only).
let seq = 0
const str = (v) => (v === undefined || v === null ? '' : String(v))
export const packRow = (p = {}) => ({
  k: `b${++seq}`, qty: str(p.qty), price: str(p.price),
  en: p.badge?.en || p.en || '', ar: p.badge?.ar || p.ar || '', allowHigher: p.allowHigher === true,
  descEn: p.desc?.en || p.descEn || '', descAr: p.desc?.ar || p.descAr || '', pieces: str(p.pieces),
})
export const packsToForm = (packs) => (Array.isArray(packs) ? packs : []).map(packRow)
// what is sent: rows with something typed, as numbers ('' and text become invalid numbers the check refuses); none = undefined
// bundleOnly: also the description (en / ar) and "pieces included" (empty = the pack size)
export function packsPayload(rows, { bundleOnly = false } = {}) {
  const list = (rows || []).filter((r) => String(r.qty).trim() !== '' || String(r.price).trim() !== '')
  if (!list.length) return undefined
  const n = (v) => (String(v).trim() === '' ? NaN : Number(v))
  return list.map((r) => ({
    qty: n(r.qty), price: n(r.price),
    ...(r.en.trim() || r.ar.trim() ? { badge: { en: r.en.trim() || undefined, ar: r.ar.trim() || undefined } } : {}),
    ...(r.allowHigher && !bundleOnly ? { allowHigher: true } : {}),
    ...(bundleOnly && ((r.descEn || '').trim() || (r.descAr || '').trim()) ? { desc: { en: (r.descEn || '').trim() || undefined, ar: (r.descAr || '').trim() || undefined } } : {}),
    ...(bundleOnly && String(r.pieces ?? '').trim() !== '' ? { pieces: n(r.pieces) } : {}),
  }))
}

// form state from a saved product
export function optionsToForm(p) {
  const types = (p?.optionTypes || []).map((t) => ({
    name: { en: t.name?.en || '', ar: t.name?.ar || '' },
    values: (t.values || []).map((v) => ({ en: v.en || '', ar: v.ar || '', image: v.image || '', saved: true })),
  }))
  const combos = {}
  if (types.length) {
    for (const v of p.variants || []) {
      combos[v.name] = {
        stock: v.stock ?? 0, price: num(v.price), compareAtPrice: num(v.compareAtPrice), cost: num(v.cost),
        enabled: v.enabled !== false, sku: v.sku || '', saved: true, packs: packsToForm(v.packs),
      }
    }
  }
  return { optionTypes: types, combos }
}

// every combination of the values (one value of each type), in order
export function combinationsOf(types) {
  const lists = types.map((t) => t.values.map((v) => v.en.trim()).filter(Boolean))
  if (!lists.length || lists.some((l) => !l.length)) return []
  let out = [[]]
  for (const l of lists) out = out.flatMap((prefix) => l.map((v) => [...prefix, v]))
  return out.map((values) => ({ name: values.join(SEP), values }))
}

export const blankCombo = () => ({ stock: 0, price: '', compareAtPrice: '', cost: '', enabled: true, sku: '', packs: [] })

// the picture of a combination: the first of its values that has one
function imageOf(types, values) {
  for (let i = 0; i < types.length; i++) {
    const img = types[i].values.find((v) => v.en.trim() === values[i])?.image
    if (img) return img
  }
  return undefined
}

const optNum = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v))

// what is sent to the server: the option types and one variant per combination
export function optionsPayload(f) {
  const types = f.optionTypes
    .map((t) => ({
      name: { en: t.name.en.trim(), ar: t.name.ar.trim() || undefined },
      values: t.values.filter((v) => v.en.trim()).map((v) => ({ en: v.en.trim(), ar: v.ar.trim() || undefined, image: v.image || undefined })),
    }))
  const variants = combinationsOf(f.optionTypes).map(({ name, values }) => {
    const c = f.combos[name] || blankCombo()
    return {
      name,
      options: values.map((value, i) => ({ type: types[i].name.en, value })),
      stock: Math.max(0, Math.round(Number(c.stock) || 0)),
      price: optNum(c.price) > 0 ? optNum(c.price) : undefined, // empty = the product price
      compareAtPrice: optNum(c.compareAtPrice) > 0 ? optNum(c.compareAtPrice) : undefined,
      cost: optNum(c.cost), // empty = the product cost
      enabled: c.enabled === false ? false : undefined, // empty = on
      sku: c.sku || undefined,
      image: imageOf(types, values),
      packs: packsPayload(c.packs, { bundleOnly: f.bundleOnly === true }), // this combination's own bundles (none = not sent)
    }
  })
  return { optionTypes: types, variants }
}

// start option types from an older plain variant list: one type, the same names (so nothing is lost)
export function fromOldVariants(variants) {
  const combos = {}
  for (const v of variants) {
    if (!v.name.trim()) continue
    combos[v.name.trim()] = { ...blankCombo(), stock: v.stock ?? 0, price: num(v.price), saved: true, packs: v.packs || [] }
  }
  return {
    optionTypes: [{
      name: { en: 'Option', ar: '' },
      values: variants.filter((v) => v.name.trim()).map((v) => ({ en: v.name.trim(), ar: '', image: v.image || '', saved: true })),
    }],
    combos,
  }
}

// PRESELECTED BUNDLE (BundlePresets.jsx): form state from a saved product: { presetProduct: '0' | 'N', presetOptions: { [option name]: '' | '0' | 'N' } }
export function presetsToForm(p) {
  const legacy = p?.bundleOnly === true && Number(p.defaultQty) > 1 && (p.packs || []).some((b) => b.qty === p.defaultQty)
  return {
    // older products: what they open on today (their pack preselection), so saving changes nothing
    presetProduct: Number.isInteger(p?.presetBundle) ? String(p.presetBundle) : legacy ? String(p.defaultQty) : '0',
    presetOptions: Object.fromEntries((p?.variants || []).filter((v) => Number.isInteger(v.presetBundle)).map((v) => [v.name, String(v.presetBundle)])),
  }
}
