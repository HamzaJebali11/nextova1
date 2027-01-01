import { useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Plus, Trash2, Upload, X } from 'lucide-react'
import { uploadImage } from '../../lib/upload'
import { optimizeImg } from '../../lib/image'
import { MAX_ADDONS, blankAddon } from './addonsForm'

// PAID ADD-ONS (for example "Electric pump + QAR 30"): not the free gift. The customer ticks it under the packs,
// pays its flat price and it is packed with the order. At most 5 per product. Cost is private.
const inputCls = 'w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900'

export default function ProductAddons({ list, onChange, photos = [] }) {
  const [uploading, setUploading] = useState(-1)
  const [error, setError] = useState('')
  const setOne = (i, patch) => onChange(list.map((a, j) => (j === i ? { ...a, ...patch } : a)))
  const setLang = (i, k, lang, v) => setOne(i, { [k]: { ...list[i][k], [lang]: v } })

  async function upload(i, e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(i)
    setError('')
    try {
      const img = await uploadImage(file)
      setOne(i, { images: [...list[i].images, img.url].slice(0, 3) })
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(-1)
    }
  }

  return (
    <section data-addons-section>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="font-semibold">Add-ons <span className="text-xs font-normal text-gray-500">(paid extras, at most {MAX_ADDONS})</span></h3>
        <button type="button" disabled={list.length >= MAX_ADDONS} onClick={() => onChange([...list, blankAddon()])}
          className="flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-gray-100 disabled:opacity-40"><Plus size={16} /> Add add-on</button>
      </div>
      <p className="mb-2 text-xs text-gray-500">
        The customer can tick an add-on under the packs (for example “Electric pump + QAR 30”). It is added to the order at its own
        price: pack prices, discounts and sales events never change it, and it counts toward free delivery. Not the free gift.
      </p>
      {error && <p className="mb-2 rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
      {list.map((a, i) => {
        const costHigh = a.cost !== '' && a.price !== '' && Number(a.cost) > Number(a.price)
        return (
          <div key={a._id || `new-${i}`} className={`mb-3 space-y-2 rounded-xl border p-3 ${a.active ? '' : 'bg-gray-50'}`} data-addon-row>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold">Add-on {i + 1}</span>
              <div className="flex items-center gap-3">
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={a.active} onChange={(e) => setOne(i, { active: e.target.checked })} /> On sale
                </label>
                <button type="button" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label={`Remove add-on ${i + 1}`}
                  className="grid h-11 w-11 place-items-center rounded-lg text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input className={inputCls} placeholder="Name (English) *" value={a.name.en} maxLength={80} onChange={(e) => setLang(i, 'name', 'en', e.target.value)} />
              <input dir="rtl" className={inputCls} placeholder="الاسم (Arabic)" value={a.name.ar} maxLength={80} onChange={(e) => setLang(i, 'name', 'ar', e.target.value)} />
              <input className={inputCls} placeholder="Short description (English, optional)" value={a.description.en} maxLength={140} onChange={(e) => setLang(i, 'description', 'en', e.target.value)} />
              <input dir="rtl" className={inputCls} placeholder="وصف قصير (Arabic, optional)" value={a.description.ar} maxLength={140} onChange={(e) => setLang(i, 'description', 'ar', e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Selling price (QAR) *</span>
                <input type="number" min="0" step="0.01" className={inputCls} value={a.price} onChange={(e) => setOne(i, { price: e.target.value })} /></label>
              <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Cost per unit (QAR, private)</span>
                <input type="number" min="0" step="0.01" className={inputCls} value={a.cost} onChange={(e) => setOne(i, { cost: e.target.value })} /></label>
              <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Maximum quantity per order</span>
                <input type="number" min="1" max="20" step="1" className={inputCls} value={a.maxQty} onChange={(e) => setOne(i, { maxQty: e.target.value })} /></label>
              <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Stock (empty = not limited)</span>
                <input type="number" min="0" step="1" className={inputCls} value={a.stock} placeholder="not limited" onChange={(e) => setOne(i, { stock: e.target.value })} /></label>
            </div>
            {costHigh && <p className="text-xs font-semibold text-red-600" role="status">Warning: the cost is higher than the selling price.</p>}
            {/* how the customer sees it */}
            <div className="space-y-2 rounded-lg bg-gray-50 p-2" data-addon-settings>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={a.mustChoose} onChange={(e) => setOne(i, { mustChoose: e.target.checked })} /> Customer must choose
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">Position on the product page
                  <select className="rounded-lg border bg-a-card px-2 py-1.5 text-sm" value={a.position} onChange={(e) => setOne(i, { position: e.target.value })}>
                    <option value="after">After the packs (above Order now)</option>
                    <option value="before">Before the pack cards</option>
                  </select>
                </label>
              </div>
              <p className="text-[11px] text-gray-500">
                {a.mustChoose
                  ? 'Two cards, nothing pre-selected: “With …” and “Without …”. Add to cart and Order now wait until the customer chooses.'
                  : 'Optional tick box, unticked by default (as before).'}
              </p>
              {a.mustChoose && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Label for declining (English)</span>
                    <input className={inputCls} maxLength={120} placeholder={`Without ${a.name.en.trim() || '<add-on name>'}`} value={a.declineLabel.en} onChange={(e) => setLang(i, 'declineLabel', 'en', e.target.value)} /></label>
                  <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Label for declining (Arabic)</span>
                    <input dir="rtl" className={inputCls} maxLength={120} placeholder={`بدون ${a.name.ar.trim() || a.name.en.trim() || '<اسم الإضافة>'}`} value={a.declineLabel.ar} onChange={(e) => setLang(i, 'declineLabel', 'ar', e.target.value)} /></label>
                </div>
              )}
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={a.showNote} onChange={(e) => setOne(i, { showNote: e.target.checked })} /> Show the “not included” note under the price
              </label>
              {a.showNote && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Not included note (English)</span>
                    <input className={inputCls} maxLength={120} placeholder={`${a.name.en.trim() || '<add-on name>'} not included`} value={a.note.en} onChange={(e) => setLang(i, 'note', 'en', e.target.value)} /></label>
                  <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Not included note (Arabic)</span>
                    <input dir="rtl" className={inputCls} maxLength={120} placeholder={`${a.name.ar.trim() || a.name.en.trim() || '<اسم الإضافة>'} غير مشمول`} value={a.note.ar} onChange={(e) => setLang(i, 'note', 'ar', e.target.value)} /></label>
                </div>
              )}
            </div>
            <div data-addon-pictures>
              <div className="mb-1 text-[11px] text-gray-500">
                Pictures (optional, up to 3): the first is the card picture and the one the product gallery switches to when the customer
                chooses the add-on; the others are extra slides while it is chosen. Upload, or click a product photo (click again to remove).
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {a.images.map((url, k) => (
                  <div key={url} className="relative" data-addon-picture>
                    <img src={optimizeImg(url, 120)} alt="" width={64} height={64} className={`h-16 w-16 rounded-lg border-2 object-cover ${k === 0 ? 'border-emerald-500' : 'border-gray-200'}`} />
                    {k === 0 && <span className="absolute start-1 top-1 rounded bg-gray-900 px-1 text-[9px] text-white">Main</span>}
                    <div className="mt-0.5 flex justify-between">
                      <button type="button" disabled={k === 0} aria-label={`Move picture ${k + 1} left`} onClick={() => setOne(i, { images: a.images.map((u, j) => (j === k - 1 ? url : j === k ? a.images[k - 1] : u)) })}
                        className="grid h-6 w-6 place-items-center rounded hover:bg-gray-100 disabled:opacity-30"><ChevronLeft size={14} /></button>
                      <button type="button" aria-label={`Remove picture ${k + 1}`} onClick={() => setOne(i, { images: a.images.filter((_, j) => j !== k) })}
                        className="grid h-6 w-6 place-items-center rounded text-red-600 hover:bg-red-50"><X size={14} /></button>
                      <button type="button" disabled={k === a.images.length - 1} aria-label={`Move picture ${k + 1} right`} onClick={() => setOne(i, { images: a.images.map((u, j) => (j === k + 1 ? url : j === k ? a.images[k + 1] : u)) })}
                        className="grid h-6 w-6 place-items-center rounded hover:bg-gray-100 disabled:opacity-30"><ChevronRight size={14} /></button>
                    </div>
                  </div>
                ))}
                {a.images.length < 3 && (
                  <label className="flex h-12 cursor-pointer items-center gap-1 rounded-lg border px-3 text-xs hover:bg-gray-100">
                    {uploading === i ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Upload
                    <input type="file" accept="image/*" hidden disabled={uploading !== -1} onChange={(e) => upload(i, e)} />
                  </label>
                )}
                {photos.map((img) => {
                  const on = a.images.includes(img.url)
                  return (
                    <button type="button" key={img.url} disabled={!on && a.images.length >= 3}
                      onClick={() => setOne(i, { images: on ? a.images.filter((u) => u !== img.url) : [...a.images, img.url] })}
                      className={`h-12 w-12 overflow-hidden rounded-lg border-2 disabled:opacity-30 ${on ? 'border-emerald-500' : 'border-transparent opacity-70 hover:opacity-100'}`}>
                      <img src={optimizeImg(img.url, 100)} alt="" className="h-full w-full object-cover" />
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )
      })}
    </section>
  )
}
