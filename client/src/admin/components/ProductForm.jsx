import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Plus, Trash2, Star, X, Loader2 } from 'lucide-react'
import { api } from '../../lib/api'
import { toast } from '../lib/toast'
import { uploadImage } from '../../lib/upload'
import { optimizeImg } from '../../lib/image'
import ProductExtras from './ProductExtras'
import ProductOffers from './ProductOffers'
import ProductAngles from './ProductAngles'
import { anglesToForm, anglesToPayload } from './anglesForm'
import DescriptionImages from './DescriptionImages'
import ProductVideoField from './ProductVideo'
import ProductOptions from './ProductOptions'
import { optionsPayload, optionsToForm, packsPayload, packsToForm, presetsToForm } from './optionsForm'
import BundlePresets from './BundlePresets'
import OptionBundles from './OptionBundles'
import { bundleOnlyProblem, cheapestBundle, optionPacksProblem } from '../../lib/pricing'
import ProductAddons from './ProductAddons'
import PiecesByVariant from './PiecesByVariant'
import { SPRING } from '../lib/motion'
import { addonsToForm, addonsPayload, addonsError } from './addonsForm'
import { forgetBatch } from '../lib/useBatch'
import { forgetFirstDays } from '../useDateRange'

const blank = {
  name: { en: '', ar: '' },
  description: { en: '', ar: '' },
  benefit: { en: '', ar: '' },
  deliveryInfo: { en: '', ar: '' },
  returnsInfo: { en: '', ar: '' },
  descriptionImages: { en: [], ar: [] },
  video: { url: '', publicId: '' },
  videoPosition: 'second',
  category: '',
  price: '',
  compareAtPrice: '',
  costPrice: '',
  unitsPurchased: '',
  batchPurchasedOn: '', // Part 1c (optional): only picks the dates of "Since last restock" in product views
  purchaseCountsInCost: true, // Round 19: "Real purchase" (true) or "Test only" (false)
    defaultQty: 1,
  stock: 0,
  lowStockAlert: 5,
  sku: '',
  images: [],
  variants: [],
  optionTypes: [], // Size, Color (see ProductOptions)
  combos: {}, // numbers per combination name
  tags: '',
  isActive: true,
  // a NEW product: "New test product" ON and "Hidden (ads only)" (both changeable)
  visibility: 'ads',
  testProduct: true,
  visTouched: false,
  isFeatured: false,
  bestSeller: 'auto',
  faqs: [],
  comparison: [],
  packs: [],
  // SOLD IN BUNDLES ONLY (no single-piece price): the product bundles are edited as rows (optionsForm.js packRow)
  bundleOnly: false,
  bundleRows: [],
  presetProduct: '0',
  presetOptions: {},
  maxBundles: '', // this product's "Maximum bundles of the same pack per order" ('' = the store setting)
  freeGift: { enabled: false, product: '', minQty: 1, qty: 1 },
  angles: [],
  addons: [],
}

// the last 30 days, today included (Qatar time, UTC+3): the range of the small "Pieces sold by option" table
function last30Range() {
  const key = (ms) => new Date(ms + 3 * 3600000).toISOString().slice(0, 10)
  const to = key(Date.now())
  const from = key(Date.now() - 29 * 86400000)
  return { from, to, prev: null, query: `from=${from}&to=${to}` }
}

const cleanImages = (list) => (list || []).map(({ url, publicId, title, text }) => ({
  url,
  publicId,
  title: { en: title?.en || '', ar: title?.ar || '' },
  text: { en: text?.en || '', ar: text?.ar || '' },
}))

function toForm(p) {
  if (!p) return blank
  return {
    name: { en: p.name?.en || '', ar: p.name?.ar || '' },
    description: { en: p.description?.en || '', ar: p.description?.ar || '' },
    benefit: { en: p.benefit?.en || '', ar: p.benefit?.ar || '' },
    deliveryInfo: { en: p.deliveryInfo?.en || '', ar: p.deliveryInfo?.ar || '' },
    returnsInfo: { en: p.returnsInfo?.en || '', ar: p.returnsInfo?.ar || '' },
    descriptionImages: {
      en: cleanImages(p.descriptionImages?.en),
      ar: cleanImages(p.descriptionImages?.ar),
    },
    video: { url: p.video?.url || '', publicId: p.video?.publicId || '' },
    videoPosition: ['first', 'second', 'last'].includes(p.videoPosition) ? p.videoPosition : 'second',
    category: p.category?._id || p.category || '',
    price: p.price ?? '',
    bundleOnly: p.bundleOnly === true,
    bundleRows: p.bundleOnly === true ? packsToForm(p.packs) : [],
    ...presetsToForm(p),
    maxBundles: Number.isInteger(p.maxBundles) ? String(p.maxBundles) : '',
    compareAtPrice: p.compareAtPrice ?? '',
    costPrice: p.costPrice ?? '',
    unitsPurchased: p.unitsPurchasedIsDefault === false ? p.unitsPurchased : '',
    batchPurchasedOn: p.batchPurchasedOn || '',
    purchaseCountsInCost: p.purchaseCountsInCost !== false, // no field = real
    purchaseCountsInCost0: p.purchaseCountsInCost !== false, // as loaded: sent only when changed here
    hadBatchDate: !!p.batchPurchasedOn,
        defaultQty: p.defaultQty || 1,
    stock: p.stock ?? 0,
    lowStockAlert: p.lowStockAlert ?? 5,
    sku: p.sku || '',
    images: p.images || [],
    // with option types the variants are the combinations (edited in Options), not this plain list
    variants: p.optionTypes?.length ? [] : (p.variants || []).map((v) => ({
      name: v.name, price: v.price ?? '', stock: v.stock ?? 0, image: v.image || '', cost: v.cost ?? '', packs: packsToForm(v.packs),
    })),
    ...optionsToForm(p),
    tags: (p.tags || []).join(', '),
    isActive: p.isActive ?? true,
    // Visible / Hidden (ads only) / Hidden; pending deletion and archived are shown, not chosen
    visibility: p.lifecycle === 'archived' ? 'archived' : p.lifecycle ? 'pending' : p.isActive === false ? 'hidden' : p.adsOnly === true ? 'ads' : 'visible',
    testProduct: p.isTest === true,
    visTouched: true,
    isFeatured: p.isFeatured ?? false,
    bestSeller: p.bestSeller || 'auto',
    faqs: (p.faqs || []).map((x) => ({
      q: { en: x.q?.en || '', ar: x.q?.ar || '' },
      a: { en: x.a?.en || '', ar: x.a?.ar || '' },
    })),
    comparison: (p.comparison || []).map((x) => ({
      feature: { en: x.feature?.en || '', ar: x.feature?.ar || '' },
      ours: { en: x.ours?.en || '', ar: x.ours?.ar || '' },
      theirs: { en: x.theirs?.en || '', ar: x.theirs?.ar || '' },
    })),
    packs: (p.packs || []).map((x) => ({
      qty: x.qty,
      price: x.price,
      badge: { en: x.badge?.en || '', ar: x.badge?.ar || '' },
    })),
    angles: anglesToForm(p.angles),
    addons: addonsToForm(p.addons),
    freeGift: {
      enabled: !!p.freeGift?.enabled,
      product: p.freeGift?.product?._id || p.freeGift?.product || '',
      minQty: p.freeGift?.minQty || 1,
      qty: p.freeGift?.qty || 1,
    },
  }
}

const inputCls =
  'w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-gray-900'

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  )
}

export default function ProductForm({ product, categories, onClose, onSaved, focus = '' }) {
  const [f, setF] = useState(() => toForm(product))
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // unsaved changes: closing asks first, and the browser warns before leaving the page
  const [startJson] = useState(() => JSON.stringify(f))
  const dirty = JSON.stringify(f) !== startJson
  const sending = useRef(false) // one save at a time (a double click sends one request)
  // opened on the Visibility box (a draft test product's "Set visibility"): scrolled to it, its choice focused
  const visBox = useRef(null)
  useEffect(() => {
    if (focus !== 'visibility') return undefined
    const t = setTimeout(() => {
      const el = visBox.current
      if (!el) return
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      ;(el.querySelector('input:checked') || el.querySelector('input'))?.focus({ preventScroll: true })
    }, 350)
    return () => clearTimeout(t)
  }, [focus])
  useEffect(() => {
    if (!dirty) return
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const close = () => {
    if (dirty && !window.confirm('You have unsaved changes. Close without saving?')) return
    onClose()
  }

  const set = (k, v) => setF((s) => ({ ...s, [k]: v }))
  const setLang = (k, lang, v) => setF((s) => ({ ...s, [k]: { ...s[k], [lang]: v } }))
  const setVariant = (i, k, v) =>
    setF((s) => ({ ...s, variants: s.variants.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }))

  async function addFiles(e) {
    const files = [...e.target.files]
    e.target.value = ''
    if (!files.length) return
    setUploading(true)
    setError('')
    try {
      const uploaded = []
      for (const file of files) uploaded.push(await uploadImage(file))
      setF((s) => ({ ...s, images: [...s.images, ...uploaded] }))
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(false)
    }
  }

  const makeMain = (i) =>
    setF((s) => ({ ...s, images: [s.images[i], ...s.images.filter((_, j) => j !== i)] }))
  const removeImage = (i) =>
    setF((s) => ({ ...s, images: s.images.filter((_, j) => j !== i) }))

  async function submit(e) {
    e.preventDefault()
    if (sending.current) return
    sending.current = true
    setSaving(true)
    setError('')
    try { await save() } finally { sending.current = false }
  }

  async function save() {

    const grouped = f.optionTypes.length > 0
    if (grouped && f.optionTypes.some((t) => !t.name.en.trim() || !t.values.some((v) => v.en.trim()))) {
      setError('Each option type needs an English name and at least one value.')
      setSaving(false)
      return
    }
    // variant costs: 0 or more, at most 2 decimals (the server checks it too)
    const badCost = (grouped ? Object.entries(f.combos).map(([name, c]) => ({ name, cost: c.cost })) : f.variants)
      .find((v) => v.cost !== '' && v.cost !== undefined && v.cost !== null
        && (!(Number(v.cost) >= 0) || Math.abs(Math.round(Number(v.cost) * 100) - Number(v.cost) * 100) > 1e-6))
    if (badCost) {
      setError(`Cost per unit of "${badCost.name}": enter an amount of 0 or more with at most 2 decimals (or leave it empty).`)
      setSaving(false)
      return
    }
    const addonProblem = addonsError(f.addons)
    if (addonProblem) {
      setError(addonProblem)
      setSaving(false)
      return
    }
    const opts = grouped ? optionsPayload(f) : null
    const variantsRaw = grouped ? opts.variants : f.variants
      .filter((v) => v.name.trim())
      .map((v) => ({
        name: v.name.trim(),
        price: v.price === '' ? undefined : Number(v.price),
        stock: Number(v.stock) || 0,
        image: v.image || undefined,
        // private cost per unit of this variant (empty = the product cost; then not sent, so nothing changes)
        cost: v.cost === '' || v.cost === undefined || v.cost === null ? undefined : Number(v.cost),
        packs: packsPayload(v.packs, { bundleOnly: f.bundleOnly }), // this option's own bundles (none = not sent)
      }))
    // bundle-only: each option's preselected bundle (only when set and the option has bundles of its own)
    const variants = variantsRaw.map((v) => {
      const pv = f.presetOptions?.[v.name]
      return f.bundleOnly && pv !== undefined && pv !== '' ? { ...v, presetBundle: Number(pv) } : v // its own bundles or the product's
    })
    // option bundles: the same check as the server (lib/pricing.js optionPacksProblem; bundle-only: bundleOnlyProblem)
    const productBundles = f.bundleOnly ? packsPayload(f.bundleRows, { bundleOnly: true }) || [] : null
    const badPacks = f.bundleOnly
      ? bundleOnlyProblem({ bundleOnly: true, packs: productBundles, variants })
      : variants.map((v) => optionPacksProblem(v.name, v.price, v.packs)).find(Boolean)
    const mb = String(f.maxBundles ?? '').trim()
    if (mb !== '' && !(/^\d+$/.test(mb) && Number(mb) >= 1 && Number(mb) <= 20)) {
      setError('Maximum bundles of the same pack: a whole number from 1 to 20, or empty for the store setting.')
      setSaving(false)
      return
    }
    if (badPacks) {
      setError(badPacks)
      setSaving(false)
      return
    }

    const locked = f.visibility === 'pending' || f.visibility === 'archived'
    const payload = {
      name: f.name,
      description: f.description,
      benefit: f.benefit,
      deliveryInfo: f.deliveryInfo,
      returnsInfo: f.returnsInfo,
      descriptionImages: f.descriptionImages,
      video: f.video.url ? f.video : { url: '', publicId: '' },
      videoPosition: f.videoPosition,
      category: f.category || null,
      // bundle-only: the price is the cheapest bundle (the server sets it again); otherwise the price you typed
      price: f.bundleOnly ? cheapestBundle({ bundleOnly: true, packs: productBundles, variants }) : Number(f.price),
      // sent when on, or to switch it off on a product that had it: other products are saved exactly as before
      ...(f.bundleOnly || product?.bundleOnly ? { bundleOnly: f.bundleOnly } : {}),
      // bundle-only: the preselected bundle (0 = first available); cleared when the product is no longer bundle-only
      ...(f.bundleOnly ? { presetBundle: Number(f.presetProduct) || 0 } : Number.isInteger(product?.presetBundle) ? { presetBundle: null } : {}),
      // sent only when set (or to clear one that was set): other products are saved exactly as before
      ...(mb !== '' || Number.isInteger(product?.maxBundles) ? { maxBundles: mb === '' ? null : Number(mb) } : {}),
      compareAtPrice: f.compareAtPrice === '' ? null : Number(f.compareAtPrice),
      costPrice: Number(f.costPrice) || 0,
      // empty = not set (stock + sold is used); 0 is not allowed as a divisor
      unitsPurchased: Number(f.unitsPurchased) > 0 ? Math.round(Number(f.unitsPurchased)) : null,
      // sent only when set (or to clear one that was set): products without a date are saved exactly as before
      ...(f.batchPurchasedOn || f.hadBatchDate ? { batchPurchasedOn: f.batchPurchasedOn || '' } : {}),
      // only when changed in this form (a form opened earlier never undoes a switch made on Product costs meanwhile)
      ...(f.purchaseCountsInCost0 === undefined ? (f.purchaseCountsInCost === false ? { purchaseCountsInCost: false } : {}) : f.purchaseCountsInCost !== f.purchaseCountsInCost0 ? { purchaseCountsInCost: f.purchaseCountsInCost !== false } : {}),
            defaultQty: (f.bundleOnly ? f.bundleRows : f.packs).some((x) => Number(x.qty) === Number(f.defaultQty)) ? Number(f.defaultQty) : 1,
      stock: variants.length ? variants.reduce((sum, v) => sum + v.stock, 0) : Number(f.stock) || 0,
      lowStockAlert: Number(f.lowStockAlert) || 0,
      sku: f.sku,
      images: f.images,
      variants,
      // only sent when the product has (or had) option types: older products are saved exactly as before
      ...(grouped || product?.optionTypes?.length ? { optionTypes: grouped ? opts.optionTypes : [] } : {}),
      tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
      // visibility: Visible = isActive true; Hidden (ads only) = isActive true + adsOnly true; Hidden = isActive false.
      // Pending deletion / archived: not sent (the server keeps them hidden; Restore is on the Dashboard).
      ...(locked ? {} : {
        isActive: f.visibility !== 'hidden',
        // adsOnly only when chosen, or to switch it off on a product that had it: other products are saved as before
        ...(f.visibility === 'ads' ? { adsOnly: true } : product?.adsOnly !== undefined ? { adsOnly: false } : {}),
      }),
      // "New test product": always sent for a new product; when editing, only when you changed it
      ...(!product ? { testProduct: f.testProduct } : f.testProduct !== (product.isTest === true) ? { testProduct: f.testProduct } : {}),
      isFeatured: f.isFeatured,
      bestSeller: f.bestSeller,
      faqs: f.faqs.filter((x) => x.q.en.trim() && x.a.en.trim()),
      comparison: f.comparison.filter((x) => x.feature.en.trim()),
      packs: f.bundleOnly ? productBundles : f.packs
        .filter((x) => Number(x.qty) >= 2 && x.price !== '' && Number(x.price) >= 0)
        .map((x) => ({ qty: Number(x.qty), price: Number(x.price), badge: x.badge })),
      angles: anglesToPayload(f.angles),
      // only sent when the product has (or had) add-ons: other products are saved exactly as before
      ...(f.addons.length || product?.addons?.length ? { addons: addonsPayload(f.addons) } : {}),
      freeGift: {
        enabled: !!(f.freeGift.enabled && f.freeGift.product),
        product: f.freeGift.product || undefined,
        minQty: Number(f.freeGift.minQty) || 1,
        qty: Number(f.freeGift.qty) || 1,
      },
    }

    try {
      if (product) await api(`/products/${product._id}`, { method: 'PUT', body: payload })
      else await api('/products', { method: 'POST', body: payload })
      toast('Product saved')
      forgetBatch(); forgetFirstDays() // the cost / units purchased / purchase date may have changed (Round 17)
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const grouped = f.optionTypes.length > 0
  const hasVariants = f.variants.length > 0 || grouped
  // "Not winning" products (pending deletion, archived): their visibility and test switch are not edited here
  const lockedNow = f.visibility === 'pending' || f.visibility === 'archived'
  const testDecided = !!product?.testResult || lockedNow
  // stock of every option (combinations: from the Options table)
  const variantStock = grouped
    ? Object.entries(f.combos).filter(([k]) => optionsPayload(f).variants.some((v) => v.name === k)).reduce((s, [, c]) => s + (Number(c.stock) || 0), 0)
    : f.variants.reduce((s, v) => s + (Number(v.stock) || 0), 0)

  return (
    <motion.div className="fixed inset-0 z-50 flex justify-end bg-black/40"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close}>
      <motion.form onSubmit={submit} onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-[var(--a-modal-shadow)]"
        initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
        transition={SPRING}>
        <div className="flex items-center justify-between border-b p-5">
          <h2 className="text-xl font-bold">{product ? 'Edit product' : 'Add product'}</h2>
          <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-2 hover:bg-gray-100"><X size={18} /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</div>}

          <section className="grid gap-4 sm:grid-cols-2">
            <Field label="Name (English) *">
              <input required className={inputCls} value={f.name.en} onChange={(e) => setLang('name', 'en', e.target.value)} />
            </Field>
            <Field label="Name (Arabic)">
              <input dir="rtl" className={inputCls} value={f.name.ar} onChange={(e) => setLang('name', 'ar', e.target.value)} />
            </Field>
          </section>

          <section className="grid gap-4 sm:grid-cols-2">
            <Field label="Short benefit line (English)" hint="One short line under the title, e.g. “Cold water for 24 hours”. Empty = first line of the description.">
              <input maxLength={90} className={inputCls} value={f.benefit.en} onChange={(e) => setLang('benefit', 'en', e.target.value)} />
            </Field>
            <Field label="Short benefit line (Arabic)">
              <input dir="rtl" maxLength={90} className={inputCls} value={f.benefit.ar} onChange={(e) => setLang('benefit', 'ar', e.target.value)} />
            </Field>
          </section>

          <details className="rounded-xl border p-3">
            <summary className="cursor-pointer text-sm font-medium">Delivery / Returns text for this product only (optional)</summary>
            <p className="mt-1 text-xs text-gray-500">Empty = the text from Settings › Product page is used.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Delivery information (English)">
                <textarea rows={2} className={inputCls} value={f.deliveryInfo.en} onChange={(e) => setLang('deliveryInfo', 'en', e.target.value)} />
              </Field>
              <Field label="Delivery information (Arabic)">
                <textarea dir="rtl" rows={2} className={inputCls} value={f.deliveryInfo.ar} onChange={(e) => setLang('deliveryInfo', 'ar', e.target.value)} />
              </Field>
              <Field label="Returns (English)">
                <textarea rows={2} className={inputCls} value={f.returnsInfo.en} onChange={(e) => setLang('returnsInfo', 'en', e.target.value)} />
              </Field>
              <Field label="Returns (Arabic)">
                <textarea dir="rtl" rows={2} className={inputCls} value={f.returnsInfo.ar} onChange={(e) => setLang('returnsInfo', 'ar', e.target.value)} />
              </Field>
            </div>
          </details>

          {/* SOLD IN BUNDLES ONLY: no single-piece price; the customer picks a bundle and a number of bundles */}
          <section className="rounded-xl border p-3" data-bundle-only-section>
            <label className="flex items-start gap-2 text-sm font-semibold">
              <input type="checkbox" className="mt-0.5" checked={f.bundleOnly} data-bundle-only-toggle
                onChange={(e) => setF((s) => ({ ...s, bundleOnly: e.target.checked,
                  // switching on: start from the pack offers you already had (as bundles)
                  bundleRows: e.target.checked && !s.bundleRows.length ? packsToForm(s.packs.filter((x) => String(x.qty).trim() !== '').map((x) => ({ qty: x.qty, price: x.price, badge: x.badge }))) : s.bundleRows }))} />
              <span>Sold in bundles only (no single-piece price)
                <span className="block text-xs font-normal text-gray-600">The customer chooses a bundle (and an option first if the product has options) and a number of bundles. Price = bundle price × number of bundles. At least one bundle is needed.</span>
              </span>
            </label>
            {f.bundleOnly && (
              <div className="mt-3">
                <OptionBundles bundleOnly open title="Product bundles" name="Product bundles" cost={f.costPrice} rows={f.bundleRows}
                  onChange={(rows) => set('bundleRows', rows)} />
                <p className="mt-1 text-xs text-gray-500">Options without bundles of their own use these. "Pieces included" is what leaves the stock and what the cost and the sold counters use ("3 + 1" = pack size 3, 4 pieces included).</p>
                <BundlePresets productRows={f.bundleRows}
                  options={f.optionTypes.length
                    ? Object.entries(f.combos).filter(([, c]) => c.enabled !== false).map(([name, c]) => ({ name, rows: c.packs }))
                    : f.variants.filter((v) => v.name.trim()).map((v) => ({ name: v.name.trim(), rows: v.packs }))}
                  presetProduct={f.presetProduct} presetOptions={f.presetOptions}
                  onProduct={(v) => set('presetProduct', v)} onOption={(name, v) => set('presetOptions', { ...f.presetOptions, [name]: v })} />
              </div>
            )}
          </section>

          <section className="grid gap-4 sm:grid-cols-3">
            {!f.bundleOnly && (
            <Field label="Price (QAR) *">
              <input required type="number" min="0" step="0.01" className={inputCls} value={f.price} onChange={(e) => set('price', e.target.value)} />
            </Field>
            )}
            <Field label={f.bundleOnly ? 'Old price per piece' : 'Old price'} hint={f.bundleOnly ? 'Optional: shows the saving on each bundle' : 'Shows as a discount'}>
              <input type="number" min="0" step="0.01" className={inputCls} value={f.compareAtPrice} onChange={(e) => set('compareAtPrice', e.target.value)} />
            </Field>
            <Field label="SKU">
              <input className={inputCls} value={f.sku} onChange={(e) => set('sku', e.target.value)} />
            </Field>
            <Field label="Stock" hint={hasVariants ? 'Calculated from variants' : undefined}>
              <input type="number" min="0" disabled={hasVariants} className={`${inputCls} disabled:bg-gray-100`}
                value={hasVariants ? variantStock : f.stock}
                onChange={(e) => set('stock', e.target.value)} />
            </Field>
            <Field label="Low-stock alert at">
              <input type="number" min="0" className={inputCls} value={f.lowStockAlert} onChange={(e) => set('lowStockAlert', e.target.value)} />
            </Field>
            <Field label="Category">
              <select className={inputCls} value={f.category} onChange={(e) => set('category', e.target.value)}>
                <option value="">No category</option>
                {categories.map((c) => <option key={c._id} value={c._id}>{c.name.en}</option>)}
              </select>
            </Field>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-semibold">Photos <span className="text-xs font-normal text-gray-500">(gallery at the top of the page)</span></h3>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm nx-btn-primary">
                {uploading ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                {uploading ? 'Uploading…' : 'Add photos'}
                <input type="file" accept="image/*" multiple hidden onChange={addFiles} disabled={uploading} />
              </label>
            </div>
            {f.images.length === 0 && <p className="text-sm text-gray-500">No photos yet. The first photo is the main one.</p>}
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {f.images.map((img, i) => (
                <div key={img.url} className="group relative">
                  <img src={optimizeImg(img.url, 300)} alt="" className="aspect-square w-full rounded-xl object-cover" />
                  {i === 0 && <span className="absolute left-1 top-1 rounded bg-gray-900 px-1.5 py-0.5 text-[10px] text-white">Main</span>}
                  <div className="absolute bottom-1 right-1 flex gap-1">
                    {i !== 0 && (
                      <button type="button" onClick={() => makeMain(i)} title="Make main"
                        className="rounded bg-white/90 p-1 shadow hover:bg-white"><Star size={14} /></button>
                    )}
                    <button type="button" onClick={() => removeImage(i)} title="Remove"
                      className="rounded bg-white/90 p-1 text-red-600 shadow hover:bg-white"><Trash2 size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <ProductVideoField video={f.video} onChange={(v) => set('video', v)} />
          {f.video.url && (
            <Field label="Video position in the gallery" hint="The video is one slide of the product gallery, with a “See it in action” thumbnail.">
              <select className={inputCls} value={f.videoPosition} onChange={(e) => set('videoPosition', e.target.value)}>
                <option value="first">First</option>
                <option value="second">Second (default)</option>
                <option value="last">Last</option>
              </select>
            </Field>
          )}

          <section className="space-y-3">
            <div>
              <h3 className="font-semibold">Description pictures</h3>
              <p className="text-xs text-gray-500">
                These pictures are the description on the product page, shown as a mosaic of square pictures, all the same size:
                a picture with text sits next to its text tile (sides alternate), pictures without text sit two side by side. The text tile shows only the Title and Text you write next
                to each picture (empty = no tile). The first 6 show, then "Show more".
                Visitors see the set for their language, or the other set if one is empty.
                Tip: square pictures, 1200 px or more, under 8 MB each, one idea per picture.
              </p>
            </div>
            <DescriptionImages title="English pictures" images={f.descriptionImages.en}
              onChange={(list) => setLang('descriptionImages', 'en', list)} />
            <DescriptionImages title="Arabic pictures (الصور بالعربية)" images={f.descriptionImages.ar}
              onChange={(list) => setLang('descriptionImages', 'ar', list)} />

            <details className="rounded-xl border p-3">
              <summary className="cursor-pointer text-sm font-medium">Text description (shown only when there are no description pictures)</summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <Field label="Description (English)">
                  <textarea rows={4} className={inputCls} value={f.description.en} onChange={(e) => setLang('description', 'en', e.target.value)} />
                </Field>
                <Field label="Description (Arabic)">
                  <textarea dir="rtl" rows={4} className={inputCls} value={f.description.ar} onChange={(e) => setLang('description', 'ar', e.target.value)} />
                </Field>
              </div>
            </details>
          </section>

          <ProductOptions f={f} setF={setF} productId={product?._id} images={f.images} basePrice={f.price} baseCost={f.costPrice} bundleOnly={f.bundleOnly} />

          {!grouped && <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-semibold">Variants <span className="text-xs font-normal text-gray-500">(colors, sizes… optional)</span></h3>
              <button type="button" onClick={() => set('variants', [...f.variants, { name: '', price: '', stock: 0, image: '', cost: '', packs: [] }])}
                className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-gray-100"><Plus size={16} /> Add variant</button>
            </div>

            {f.variants.map((v, i) => (
              <div key={i} className="mb-3 rounded-xl border p-3">
                <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_6rem_6rem_7rem_auto]">
                  <label className="col-span-2 block sm:col-span-1"><span className="mb-0.5 block text-[11px] text-gray-500">Name</span>
                    <input placeholder="Name (e.g. Red)" className={inputCls} value={v.name} onChange={(e) => setVariant(i, 'name', e.target.value)} /></label>
                  {f.bundleOnly ? <div className="hidden sm:block" /> : (
                  <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Price</span>
                    <input placeholder="Price" type="number" min="0" step="0.01" className={inputCls} value={v.price} onChange={(e) => setVariant(i, 'price', e.target.value)} /></label>
                  )}
                  <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Stock</span>
                    <input placeholder="Stock" type="number" min="0" className={inputCls} value={v.stock} onChange={(e) => setVariant(i, 'stock', e.target.value)} /></label>
                  <label className="block"><span className="mb-0.5 block text-[11px] text-gray-500">Cost per unit (QAR)</span>
                    <input type="number" min="0" step="0.01" placeholder="product" aria-label={`${v.name || 'Variant'} cost per unit`}
                      data-variant-cost className={inputCls} value={v.cost ?? ''} onChange={(e) => setVariant(i, 'cost', e.target.value)} /></label>
                  <button type="button" onClick={() => set('variants', f.variants.filter((_, j) => j !== i))}
                    className="rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
                </div>

                <div className="mt-2">
                  <OptionBundles name={v.name || `Variant ${i + 1}`} unit={v.price} cost={v.cost !== '' && v.cost !== undefined ? v.cost : f.costPrice}
                    rows={v.packs || []} onChange={(packs) => setVariant(i, 'packs', packs)} bundleOnly={f.bundleOnly}
                    others={[...(f.bundleOnly && f.bundleRows.length ? [{ name: 'Product bundles', rows: f.bundleRows }] : []),
                      ...f.variants.filter((_, j) => j !== i).map((o, j) => ({ name: o.name || `Variant ${j + 1}`, rows: o.packs || [] }))]} />
                </div>

                <div className="mt-2">
                  <div className="mb-1 text-xs text-gray-500">
                    Picture for this option: customers see it when they choose it. Click a photo to choose it (click again to remove).
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {f.images.map((img) => (
                      <button type="button" key={img.url}
                        onClick={() => setVariant(i, 'image', v.image === img.url ? '' : img.url)}
                        className={`h-12 w-12 overflow-hidden rounded-lg border-2 transition ${
                          v.image === img.url ? 'border-emerald-500' : 'border-transparent opacity-70 hover:opacity-100'
                        }`}>
                        <img src={optimizeImg(img.url, 100)} alt="" className="h-full w-full object-cover" />
                      </button>
                    ))}
                    {f.images.length === 0 && <span className="text-xs text-gray-400">Add the product photos above first.</span>}
                  </div>
                </div>
              </div>
            ))}

            {hasVariants && <p className="text-xs text-gray-500">Variant price is optional. Leave it empty to use the main price (and the product packs); with its own price a variant can have its own bundles. Cost per unit is private. Empty = product cost.</p>}
          </section>}

          <section className="grid gap-4 sm:grid-cols-2">
            <Field label="Tags" hint="Comma separated, used by search">
              <input className={inputCls} value={f.tags} onChange={(e) => set('tags', e.target.value)} />
            </Field>
            <div className="flex flex-col justify-end gap-2 text-sm">
              <fieldset ref={visBox} className={`rounded-xl border p-3 ${focus === 'visibility' ? 'border-[#2563EB] ring-2 ring-[#2563EB]/20' : ''}`} data-visibility-box>
                <legend className="px-1 text-xs font-semibold text-gray-600">Visibility</legend>
                {lockedNow ? (
                  <p className="text-sm text-gray-600" data-visibility-locked>
                    {f.visibility === 'archived' ? 'Archived: hidden for good, kept for old orders and reports.' : 'Pending deletion: hidden. Restore it on the Dashboard (weekly test card) if this was a mistake.'}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Visibility">
                    {[
                      ['visible', 'Visible in the store', 'In the shop, categories, search and Google.'],
                      ['ads', 'Hidden (ads only)', 'Opens from its link (your ads) and can be ordered. Not in the shop, search or Google.'],
                      ['hidden', 'Hidden', 'Nobody can open or order it.'],
                    ].map(([v, label, help]) => (
                      <label key={v} className="flex cursor-pointer items-start gap-2" data-visibility-option={v}>
                        <input type="radio" name="nx-visibility" className="mt-1" checked={f.visibility === v}
                          onChange={() => setF((s) => ({ ...s, visibility: v, visTouched: true }))} />
                        <span><span className="font-medium">{label}</span><span className="block text-xs text-gray-500">{help}</span></span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
              {/* directly under the Visibility box: the weekly test switch */}
              <div className="flex items-start justify-between gap-3 rounded-xl border p-3" data-test-switch-box>
                <span>
                  <span className="block font-medium" id="nx-test-switch-label">New test product</span>
                  <span className="block text-xs text-gray-500">
                    {testDecided && f.testProduct ? 'This test has a result, so it stays a test product.' : "Counts as one of this week's 3 test products."}
                  </span>
                </span>
                <button type="button" role="switch" aria-checked={f.testProduct} aria-labelledby="nx-test-switch-label" data-test-switch
                  disabled={testDecided && f.testProduct}
                  onClick={() => setF((s) => ({
                    ...s, testProduct: !s.testProduct,
                    // a new product follows the switch until you choose a visibility yourself
                    ...(!product && !s.visTouched ? { visibility: s.testProduct ? 'visible' : 'ads' } : {}),
                  }))}
                  className="grid h-11 w-14 shrink-0 place-items-center disabled:opacity-50">
                  <span className={`relative h-6 w-11 rounded-full transition-colors duration-150 ${f.testProduct ? 'bg-[#2563EB]' : 'bg-gray-300'}`}>
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-150 ${f.testProduct ? 'start-[1.375rem]' : 'start-0.5'}`} />
                  </span>
                </button>
              </div>
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.isFeatured} onChange={(e) => set('isFeatured', e.target.checked)} /> Featured on the home page</label>
              <label className="flex flex-wrap items-center gap-2">“Best seller” chip
                <select value={f.bestSeller} onChange={(e) => set('bestSeller', e.target.value)} className="min-w-0 max-w-full rounded-lg border bg-white px-2 py-1 text-sm">
                  <option value="auto">Auto (top 5 by units sold in 30 days, at least 5 units)</option>
                  <option value="always">Always show</option>
                  <option value="never">Never show</option>
                </select>
              </label>
            </div>
          </section>

          <ProductOffers f={f} set={set} selfId={product?._id} bundleOnly={f.bundleOnly} />
          <ProductAddons list={f.addons} onChange={(list) => set('addons', list)} photos={f.images} />
          <ProductAngles angles={f.angles} onChange={(list) => set('angles', list)} productSlug={product?.slug} photos={f.images} />
          <ProductExtras f={f} set={set}
            adSpendTotal={product?.adSpendTotal || 0}
            batch={product?.batch}
            defaultUnits={(hasVariants ? variantStock : Number(f.stock) || 0) + (product?.soldCount || 0)} />
          {/* Part 2: this product's pieces by option, the last 30 days (Qatar time); read only */}
          {product?._id && <PiecesByVariant range={last30Range()} product={product._id} compact title="Pieces sold by option (last 30 days)" />}
        </div>

        <div className="flex justify-end gap-2 border-t p-4">
          <button type="button" onClick={close} className="rounded-lg border px-4 py-2 hover:bg-gray-100">Cancel</button>
          <button disabled={saving || uploading} className="rounded-lg px-5 py-2 bg-accent font-bold text-white hover:bg-accent-hover disabled:opacity-60">
            {saving ? 'Saving…' : 'Save product'}
          </button>
        </div>
      </motion.form>
    </motion.div>
  )
}