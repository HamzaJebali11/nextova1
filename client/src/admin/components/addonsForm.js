// Product form <-> product data for the PAID ADD-ONS (see ProductAddons.jsx and server/src/utils/addons.js)

export const MAX_ADDONS = 5

const str = (v) => (v === undefined || v === null ? '' : String(v))

// form state from a saved product (older products: none)
export const addonsToForm = (list) => (list || []).map((a) => ({
  _id: a._id || '',
  name: { en: a.name?.en || '', ar: a.name?.ar || '' },
  description: { en: a.description?.en || '', ar: a.description?.ar || '' },
  image: a.image || '',
  images: a.images?.length ? [...a.images] : a.image ? [a.image] : [], // up to 3 (older add-ons: their one picture)
  price: str(a.price),
  cost: str(a.cost),
  maxQty: str(a.maxQty || 1),
  stock: typeof a.stock === 'number' ? String(a.stock) : '',
  active: a.active !== false,
  // older add-ons have none of these fields: they keep working as before (optional tick, after the packs, no note)
  mustChoose: a.mustChoose === true,
  position: a.position === 'before' ? 'before' : 'after',
  declineLabel: { en: a.declineLabel?.en || '', ar: a.declineLabel?.ar || '' },
  note: { en: a.note?.en || '', ar: a.note?.ar || '' },
  showNote: a.showNote === true,
}))

// a NEW add-on: the customer must choose, after the packs, with the "not included" note
export const blankAddon = () => ({
  _id: '', name: { en: '', ar: '' }, description: { en: '', ar: '' }, image: '', images: [], price: '', cost: '', maxQty: '1', stock: '', active: true,
  mustChoose: true, position: 'after', declineLabel: { en: '', ar: '' }, note: { en: '', ar: '' }, showNote: true,
})

const twoDec = (v) => Math.abs(Math.round(Number(v) * 100) - Number(v) * 100) < 1e-6

// a problem in the add-ons, or '' (the server checks the same rules)
export function addonsError(list) {
  for (const [i, a] of list.entries()) {
    const n = `Add-on ${i + 1}${a.name.en.trim() ? ` (${a.name.en.trim()})` : ''}`
    if (!a.name.en.trim()) return `${n}: enter an English name.`
    if (a.price === '' || !(Number(a.price) >= 0) || !twoDec(a.price)) return `${n}: the selling price must be 0 or more, with at most 2 decimals.`
    if (a.cost !== '' && (!(Number(a.cost) >= 0) || !twoDec(a.cost))) return `${n}: the cost must be 0 or more, with at most 2 decimals.`
    const max = Number(a.maxQty || 1)
    if (!Number.isInteger(max) || max < 1 || max > 20) return `${n}: maximum quantity per order must be a whole number from 1 to 20.`
    if (a.stock !== '' && !(Number.isInteger(Number(a.stock)) && Number(a.stock) >= 0)) return `${n}: stock must be empty (not limited) or a whole number of 0 or more.`
  }
  return ''
}

// what is sent to the server
export const addonsPayload = (list) => list.map((a) => ({
  ...(a._id ? { _id: a._id } : {}),
  name: { en: a.name.en.trim(), ar: a.name.ar.trim() || undefined },
  description: { en: a.description.en.trim() || undefined, ar: a.description.ar.trim() || undefined },
  image: a.images[0] || undefined,
  images: a.images.length ? a.images.slice(0, 3) : undefined,
  price: Number(a.price),
  cost: a.cost === '' ? undefined : Number(a.cost),
  maxQty: Number(a.maxQty || 1),
  stock: a.stock === '' ? null : Number(a.stock),
  active: a.active !== false,
  mustChoose: a.mustChoose === true,
  position: a.position === 'before' ? 'before' : 'after',
  declineLabel: { en: a.declineLabel.en.trim() || undefined, ar: a.declineLabel.ar.trim() || undefined },
  note: { en: a.note.en.trim() || undefined, ar: a.note.ar.trim() || undefined },
  showNote: a.showNote === true,
}))
