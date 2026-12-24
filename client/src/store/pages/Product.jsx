
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Check, ShoppingBag, Zap } from 'lucide-react'
import { fetchOnce } from '../../lib/prefetch'
import { resolveAngle } from '../../lib/angle'
import { optimizeImg } from '../../lib/image'
import { track } from '../../lib/pixel'
import {
  MAX_LINE, bundleLimit, bundlesFor, cheapestBundle, cleanPacks, isBundleOnly, packLabel, packPlan, pieceLimit, priceSource, quantityProblem,
  repriceCart, stepQty,
} from '../../lib/pricing'
import { cartProblem } from '../../cart/cartLines'
import LimitNote from '../components/LimitNote'
import { bundleLineText, optionSellable, stockOf, presetSize, pickBundle } from '../../lib/bundles'
import BundlePicker from '../components/BundlePicker'
import { flyToCart } from '../../lib/flyToCart'
import { usePageMeta } from '../../lib/seo'
import { useStore } from '../storeContext'
import { useCart } from '../../cart/cartContext'
import QtyStepper from '../components/QtyStepper'
import OrderModal from '../components/OrderModal'
import Section, { SectionStack } from '../components/Section'
import { AlsoLikeRow, AllProductsGrid } from '../components/ProductLists'
import DeliveryEstimate from '../components/DeliveryEstimate'
import ProductAccordions from '../components/ProductAccordions'
import { Stars } from '../components/Stars'
import Reviews from '../components/Reviews'
import PackOffers from '../components/PackOffers'
import ProofBar from '../components/ProofBar'
import ProductCompare from '../components/ProductCompare'
import ProductFaq from '../components/ProductFaq'
import ProductGallery from '../components/ProductGallery'
import DescriptionStory from '../components/DescriptionStory'
import VariantPicker, { OptionPicker } from '../components/VariantPicker'
import { comboLabel, comboLabels, comboOf, compareAtOf, isOn, optionTypesOf, priceRange, unitPriceOf } from '../../lib/options'
import NotifyMe from '../components/NotifyMe'
import TrustInfo from '../components/TrustInfo'
import ShareButton from '../components/ShareButton'
import BestSellerChip from '../components/BestSellerChip'
import { liveProduct } from '../../lib/live'
import { WhatsAppIcon } from '../components/icons'
import AddonPicker, { AddonTotal } from '../components/AddonPicker'
import { activeAddons, addonMax, addonPictures, addonSoldOut, isMust, loadAddonChoice, noteOf, saveAddonChoice } from '../../lib/addons'
import { imgSrcSet } from '../../lib/image'
import { GALLERY_SIZES } from '../../lib/prefetch'

const r2 = (n) => Math.round(n * 100) / 100
// a new number each time a picture is asked for (the gallery shows it even if it is the same picture again)
let focusSeq = 0
const nextFocus = () => ++focusSeq

function countBy(list) {
  const out = {}

  for (const x of list) {
    out[x] = (out[x] || 0) + 1
  }

  return out
}

// One option per unit, never more than the stock of an option
function fit(variants, current, n) {
  const next = current.slice(0, n)
  const used = {}

  next.forEach((name) => {
    used[name] = (used[name] || 0) + 1
  })

  const free = (v) => (Number(v.stock) || 0) - (used[v.name] || 0)

  while (next.length < n) {
    const last = variants.find((v) => v.name === next[next.length - 1])

    const variant =
      last && free(last) > 0
        ? last
        : variants.find((v) => free(v) > 0) || variants[0]

    if (!variant) break

    next.push(variant.name)
    used[variant.name] = (used[variant.name] || 0) + 1
  }

  return next
}

// products with option types: one list of chosen values per unit (null = not chosen yet).
// One type works like the older variants (the first one in stock is chosen); with two types the customer chooses.
function fitParts(product, types, current, n) {
  const next = current.slice(0, n)
  const nameOf = (vals) => comboOf(product, vals)?.name
  const used = {}
  next.forEach((vals) => { const k = nameOf(vals); if (k) used[k] = (used[k] || 0) + 1 })
  const free = (v) => (Number(v.stock) || 0) - (used[v.name] || 0)
  while (next.length < n) {
    const last = next[next.length - 1]
    const lastV = last && comboOf(product, last)
    let vals
    if (lastV && free(lastV) > 0) vals = [...last]
    else if (types.length === 1) {
      const v = (product.variants || []).find((x) => isOn(x) && free(x) > 0)
      vals = [v ? v.options?.[0]?.value || v.name : null]
    } else vals = types.map(() => null)
    next.push(vals)
    const k = nameOf(vals)
    if (k) used[k] = (used[k] || 0) + 1
  }
  return next
}

function ProductView({ product }) {
  const { t, lang, pick, money, settings, event } = useStore()
  const { addMany, problemWith } = useCart()
  const [sp] = useSearchParams()

  // paid add-ons (for example a pump): unticked by default; the choice survives pack, option, quantity and
  // language changes, closing the order pop-up and a reload (kept for this tab, like the order form)
  const addonList = activeAddons(product)
  const [addonChoice, setAddonChoice] = useState(() => {
    if (!addonList.length) return {}
    const saved = loadAddonChoice(product._id)
    const out = {}
    for (const a of addonList) {
      // "Without" (must choose) is kept as an explicit choice: 'no'
      if (saved[a._id] === 'no' && isMust(a)) { out[a._id] = 'no'; continue }
      const q = Math.min(Math.floor(Number(saved[a._id]) || 0), addonMax(a))
      if (q > 0 && !addonSoldOut(a)) out[a._id] = q
    }
    return out
  })
  useEffect(() => { if (addonList.length) saveAddonChoice(product._id, addonChoice) }, [addonChoice, addonList.length, product._id])
  // "Customer must choose": add-ons not answered yet (Add to cart / Order now wait for them)
  const unanswered = addonList.filter((a) => isMust(a) && addonChoice[a._id] === undefined)
  const [addonAlert, setAddonAlert] = useState(false)
  const addonsBefore = addonList.filter((a) => a.position === 'before')
  const addonsAfter = addonList.filter((a) => a.position !== 'before')
  function ensureAddons() {
    if (!unanswered.length) return true
    setAddonAlert(true)
    const group = document.querySelector(`[data-addon-group="${unanswered[0]._id}"]`)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    group?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    group?.querySelector('input')?.focus({ preventScroll: true })
    return false
  }

  const variants = product.variants || []
  // option types (Size, Color): each variant is one combination; empty for older products
  const types = optionTypesOf(product)
  const grouped = types.length > 0
  const range = priceRange(product)
  const images = product.images || []
  const packs = (product.packs || []).map(({ qty, price }) => ({
    qty,
    price,
  }))
  const packOffers = product.packs || [] // with badges, only for display

  // Description pictures
  const sets = product.descriptionImages || {}
  const ownSet = sets[lang] || []
  const otherSet = sets[lang === 'ar' ? 'en' : 'ar'] || []
  const descImages = ownSet.length ? ownSet : otherSet

  const firstInStock =
    variants.find((v) => Number(v.stock) > 0)?.name ||
    variants[0]?.name ||
    ''

  // (combinations that are switched off are not for sale)
  const totalStock = variants.length
    ? variants.filter((v) => !grouped || isOn(v)).reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
    : Number(product.stock) || 0

  // Initial pack quantity
  const wanted =
    Number(sp.get('pack')) ||
    Number(product.defaultQty) ||
    1

  const startQty =
    wanted > 1 && packs.some((p) => Number(p.qty) === wanted)
      ? Math.min(wanted, MAX_LINE, Math.max(1, totalStock))
      : 1

  const [qty, setQty] = useState(startQty)
  const [picks, setPicks] = useState(() =>
    variants.length && !grouped ? fit(variants, [], startQty) : []
  )
  const [parts, setParts] = useState(() => (grouped ? fitParts(product, types, [], startQty) : []))
  const [missing, setMissing] = useState(() => new Set()) // "unit:type" groups to highlight

  // BUNDLE-ONLY products (no single-piece price): one option, one bundle, a number of bundles (lib/pricing.js)
  const bundleMode = isBundleOnly(product)
  const [bVariant, setBVariant] = useState(() => {
    if (!bundleMode || !variants.length) return ''
    // one option only: chosen straight away; several: the visitor chooses first (the cards follow the option)
    const sellable = variants.filter((v) => optionSellable(product, v))
    return sellable.length === 1 ? sellable[0].name : ''
  })
  // the preselected bundle (the ad link's ?pack= wins, as for pack offers), of the option chosen at once if any
  const [bSize, setBSize] = useState(() => Number(sp.get('pack')) || presetSize(product, variants.find((v) => v.name === bVariant) || null))
  const [bCount, setBCount] = useState(1)
  const [bAlert, setBAlert] = useState(false)
  const groupEls = useRef({})
  // the gallery picture to show; after a reload with an add-on chosen: that add-on's picture (as before the reload)
  const [focus, setFocus] = useState(() => {
    const a = addonList.find((x) => addonChoice[x._id] > 0 && !addonSoldOut(x) && addonPictures(x).length)
    return a ? { url: addonPictures(a)[0], n: nextFocus(), keep: true } : null
  })
  const [notifyFor, setNotifyFor] = useState(null)
  const [formOpen, setFormOpen] = useState(false)
  const closeForm = useCallback(() => setFormOpen(false), [])

  const bVariantObj = bundleMode ? variants.find((v) => v.name === bVariant) || null : null
  const bNeedOption = bundleMode && variants.length > 0 && !bVariantObj
  const bList = bundleMode && !bNeedOption ? bundlesFor(product, bVariantObj) : []
  const bStock = bundleMode ? stockOf(product, bVariantObj) : 0
  // the chosen bundle (else the first one in stock, as the pack cards preselect)
  const bChosen = pickBundle(bList, bSize, bStock)
  // a bundle-only product is sold out when no option can give its smallest bundle
  const bundleOut = bundleMode && !(variants.length ? variants.some((v) => optionSellable(product, v)) : optionSellable(product, null))
  const out = totalStock <= 0 || bundleOut
  // ANTI-SPAM QUANTITY RULE (lib/pricing.js, the same rule as the cart and the server): + adds loose pieces up to
  // "Maximum pieces per order"; your packs are always allowed (also above it), at most "Maximum bundles of the same
  // pack" of each; the stock (all switched-on options together, as before) always limits.
  const limit = pieceLimit(settings)
  const cap = bundleLimit(settings, product)
  const stockCap = Math.max(1, Math.min(MAX_LINE, totalStock))
  // the packs that price the pieces: the first chosen option's OWN packs (an option with its own price), else the product's
  const leadVariant = grouped ? comboOf(product, parts[0] || types.map(() => null)) || null
    : variants.length ? variants.find((v) => v.name === (picks[0] || firstInStock)) || null : null
  const leadSrc = leadVariant ? priceSource(product, leadVariant) : null
  const ruleSizes = (leadSrc && !leadSrc.pooled ? leadSrc.packs : cleanPacks(product.packs)).map((p) => p.qty)
  const pieceOk = (q) => q >= 1 && q <= stockCap && !quantityProblem({ groups: [{ qty: q, sizes: ruleSizes }] }, limit, cap)
  // why + cannot add one more piece: 'stock', or the rule ('pieces' | 'bundles')
  const whyUp = (q) => (q + 1 > stockCap ? (totalStock <= MAX_LINE ? 'stock' : '') : quantityProblem({ groups: [{ qty: q + 1, sizes: ruleSizes }] }, limit, cap))
  const safeQty = pieceOk(qty) ? qty : stepQty(Math.min(qty, stockCap) + 1, -1, pieceOk)
  const piecesStep = (v, dir) => stepQty(v, dir, pieceOk, stockCap)
  const upWhy = piecesStep(safeQty, 1) === safeQty ? whyUp(safeQty) : ''
  // the note after a + stopped by the rule (or Add to cart / Order now refused by it); cleared by any other change
  const [limitHit, setLimitHit] = useState('')
  const stockNote = upWhy === 'stock' && stockCap > 1
  const blockedByRule = upWhy === 'pieces' || upWhy === 'bundles' ? () => setLimitHit(upWhy) : undefined
  // most bundles (bundle-only): "Maximum bundles of the same pack" and the stock in pieces
  const bStockMax = bChosen ? Math.floor(bStock / bChosen.pieces) : 1
  const bMax = bChosen ? Math.max(1, Math.min(cap, bStockMax)) : 1
  const bCountSafe = Math.min(bCount, bMax)

  // One option per unit
  const unitParts = grouped
    ? Array.from({ length: safeQty }, (_, i) => parts[i] || types.map(() => null))
    : []
  const unitPicks = grouped
    ? unitParts.map((vals) => comboOf(product, vals)?.name || '')
    : variants.length
    ? Array.from(
        { length: safeQty },
        (_, i) => picks[i] || firstInStock
      )
    : []

  // Display selected variant image
  function showVariantPicture(name) {
    const variant = variants.find((item) => item.name === name)

    if (
      variant &&
      typeof variant.image === 'string' &&
      variant.image.trim() !== ''
    ) {
      setFocus({
        url: variant.image,
        n: nextFocus(),
      })
    } else {
      setFocus(null)
    }
  }

  function changeQty(n) {
    const want = Math.floor(Number(n) || 1)
    // a pack card (any of your packs) or a step of the + / − buttons: always an allowed quantity; anything else is ignored
    if (!pieceOk(want)) return
    const newQty = want
    setLimitHit('')

    setQty(newQty)

    if (grouped) setParts((current) => fitParts(product, types, current, newQty))
    else if (variants.length) {
      setPicks((current) => fit(variants, current, newQty))
    }
  }

  // products with option types: choose (or clear) one value of one type for one unit
  function pickPart(i, ti, value) {
    setNotifyFor(null)
    setLimitHit('') // another option can have other packs: the note of the last + no longer applies
    const vals = [...unitParts[i]]
    vals[ti] = value
    setParts(unitParts.map((x, j) => (j === i ? vals : x)))
    setMissing((m) => { if (!m.has(`${i}:${ti}`)) return m; const n = new Set(m); n.delete(`${i}:${ti}`); return n })
    // the value's own picture, else the combination's picture (as the older variant pictures)
    const img = value && types[ti].values.find((x) => x.en === value)?.image
    const combo = comboOf(product, vals)
    if (img) setFocus({ url: img, n: nextFocus() })
    else if (combo?.image) showVariantPicture(combo.name)
  }

  function samePartsForAll(first) {
    setParts(unitParts.map(() => [...first]))
    setNotifyFor(null)
    setMissing(new Set())
  }

  // before Add to cart / Order now: every type chosen for every unit, else scroll to the first missing group
  function ensureChosen() {
    if (bundleMode) {
      if (bChosen) return true
      setBAlert(true)
      const el = document.querySelector('[data-bundle-picker]')
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
      el?.querySelector('button:not([disabled])')?.focus({ preventScroll: true })
      return false
    }
    if (!grouped) return true
    const gaps = new Set()
    unitParts.forEach((vals, i) => vals.forEach((v, ti) => { if (!v) gaps.add(`${i}:${ti}`) }))
    if (!gaps.size) return true
    setMissing(gaps)
    const first = groupEls.current[[...gaps][0]]
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    first?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    first?.querySelector('button')?.focus({ preventScroll: true })
    return false
  }

  function pickVariant(i, name) {
    setNotifyFor(null)
    setLimitHit('') // another option can have other packs: the note of the last + no longer applies

    setPicks((current) => {
      const next = [...current]
      next[i] = name
      return next
    })

    showVariantPicture(name)
  }

  function sameForAll(name) {
    setLimitHit('') // another option can have other packs: the note of the last + no longer applies
    setPicks(unitPicks.map(() => name))
    showVariantPicture(name)
    setNotifyFor(null)
  }

  // Products being purchased (bundle-only: ONE line, qty = the number of bundles, price = one bundle)
  const bundleLines = bundleMode
    ? (bChosen ? [{
        productId: product._id, slug: product.slug, name: product.name,
        image: bVariantObj?.image || images[0]?.url,
        ...(bVariantObj ? { variantName: bVariantObj.name } : {}),
        ...(bVariantObj && grouped ? { variantLabel: comboLabels(product, bVariantObj.name) } : {}),
        qty: bCountSafe,
        bundle: { qty: bChosen.qty, pieces: bChosen.pieces, price: bChosen.price, ...(bChosen.desc ? { desc: bChosen.desc } : {}), ...(bChosen.badge ? { badge: bChosen.badge } : {}) },
        base: bChosen.price, price: bChosen.price, packs: [], poolable: false, gift: product.gift || null, ...(product.maxBundles ? { maxBundles: product.maxBundles } : {}),
      }] : [])
    : null
  const lines = bundleLines || (variants.length
    ? Object.entries(countBy(unitPicks)).map(([name, n]) => {
        if (grouped && !name) {
          // not chosen yet: display only (Add to cart and Order now first ask for the choice)
          return {
            productId: product._id, slug: product.slug, name: product.name, image: images[0]?.url, variantName: '',
            qty: n, base: range.min, price: range.min, packs: [], poolable: false, gift: product.gift || null, ...(product.maxBundles ? { maxBundles: product.maxBundles } : {}), incomplete: true,
          }
        }
        const variant = variants.find((v) => v.name === name)
        // lib/pricing.js priceSource: an option with its own price brings ITS OWN bundles (none = price × quantity)
        const src = priceSource(product, variant)

        return {
          productId: product._id,
          slug: product.slug,
          name: product.name,
          image: variant?.image || images[0]?.url,
          variantName: name,
          ...(grouped ? { variantLabel: comboLabels(product, name) } : {}),
          qty: n,
          base: src.base,
          price: src.base,
          packs: src.packs,
          poolable: src.pooled,
          gift: product.gift || null, ...(product.maxBundles ? { maxBundles: product.maxBundles } : {}),
        }
      })
    : [
        {
          productId: product._id,
          slug: product.slug,
          name: product.name,
          image: images[0]?.url,
          qty: safeQty,
          base: product.price,
          price: product.price,
          packs,
          poolable: true,
          gift: product.gift || null, ...(product.maxBundles ? { maxBundles: product.maxBundles } : {}),
        },
      ])

  const pricedProducts = repriceCart(lines)

  const total = r2(
    pricedProducts.reduce((sum, line) => sum + line.price * line.qty, 0)
  )

  // the ticked add-ons ride on the first line (flat price, once per order line, not per piece)
  const chosenAddons = addonList
    .filter((a) => addonChoice[a._id] > 0 && !addonSoldOut(a))
    .map((a) => ({ id: a._id, qty: addonChoice[a._id], price: a.price, name: a.name, image: addonPictures(a)[0], max: addonMax(a), ...(isMust(a) ? { must: true } : {}) }))
  // "Without <add-on>": an explicit answer, saved on the line (no price, no stock)
  const declinedAddons = addonList.filter((a) => isMust(a) && addonChoice[a._id] === 'no').map((a) => ({ id: a._id, name: a.name }))
  const priced = chosenAddons.length || declinedAddons.length
    ? pricedProducts.map((line, i) => (i === 0 ? {
      ...line, ...(chosenAddons.length ? { addons: chosenAddons } : {}), ...(declinedAddons.length ? { declined: declinedAddons } : {}),
    } : line))
    : pricedProducts
  const extrasTotal = r2(chosenAddons.reduce((s, a) => s + a.price * a.qty, 0))
  // product total + add-ons (shown on Order now and in the sticky bar; the value sent to the Pixel)
  const grandTotal = r2(total + extrasTotal)

  const gifts = priced.reduce(
    (sum, line) => sum + (line.giftQty || 0),
    0
  )

  const firstVariant = variants.find(
    (v) => v.name === unitPicks[0]
  )

  // products with option types: the chosen combination's own price and "was" price (else the product's)
  const choosing = grouped && unitPicks.some((n) => !n)
  const displayBase = grouped
    ? (firstVariant ? unitPriceOf(product, firstVariant) : range.min)
    : firstVariant?.price || product.price
  const compareAt = grouped ? (firstVariant ? compareAtOf(product, firstVariant) : 0) : product.compareAtPrice

  const off =
    compareAt > displayBase
      ? Math.round(
          (1 - displayBase / compareAt) * 100
        )
      : 0
  // pack cards = what the server charges (lib/pricing.js priceSource): the chosen option's OWN bundles when it has its own
  // price (none: no cards, only the quantity and the total), otherwise the product packs as they are
  const cardSrc = firstVariant ? priceSource(product, firstVariant) : null
  const cardBase = cardSrc ? cardSrc.base : Number(product.price) || 0
  const cardPacks = cardSrc && !cardSrc.pooled
    ? [...(firstVariant.packs || [])].filter((x) => cardSrc.packs.some((c) => c.qty === Number(x.qty))).sort((a, b) => a.qty - b.qty)
    : packOffers
  const fromText = bundleMode ? t('bundlesFrom').replace('{amt}', money(cheapestBundle(product) || product.price))
    : t('fromPrice').replace('{amt}', money(range.min))
  const showFrom = bundleMode ? !bChosen : choosing && range.min !== range.max

  // Product gallery images plus variant images
  const extra = [
    ...new Set(
      [...variants.map((v) => v.image), ...types.flatMap((ty) => ty.values.map((x) => x.image))].filter(Boolean)
    ),
  ].filter(
    (url) => !images.some((image) => image.url === url)
  )

  // Ad angle (?angle=slug or ?a=slug): only the title block and the first picture change
  const angle = useMemo(() => resolveAngle(product, sp.toString()), [product, sp])
  const angleBullets = angle
    ? ((angle.bullets?.[lang]?.length ? angle.bullets[lang] : angle.bullets?.en) || []).filter((b) => b && b.trim())
    : []

  // the gallery: the angle picture first, the product pictures, the pictures of the CHOSEN add-ons (only while chosen,
  // named after the add-on), then the variant pictures (every picture once)
  const galleryOf = (choice) => {
    const own = [...(angle?.image ? [{ url: angle.image }] : []), ...images.filter((im) => im.url !== angle?.image)]
    const seen = new Set(own.map((im) => im.url))
    const add = []
    for (const a of addonList) {
      if (!(choice[a._id] > 0) || addonSoldOut(a)) continue
      for (const url of addonPictures(a)) if (!seen.has(url)) { seen.add(url); add.push({ url, alt: pick(a.name) }) }
    }
    return [...own, ...add, ...extra.filter((url) => !seen.has(url)).map((url) => ({ url }))]
  }
  const galleryImages = galleryOf(addonChoice)

  // choosing "With <add-on>" shows its picture (the variant mechanism); "Without" / unticking goes back to the
  // picture shown before, else the variant picture, else the first picture
  const shownUrl = useRef(null)
  const restoreUrl = useRef(null)
  const onShow = useCallback((url) => { shownUrl.current = url }, [])
  function changeAddons(next) {
    const had = (a) => addonChoice[a._id] > 0 && !addonSoldOut(a)
    const has = (a) => next[a._id] > 0 && !addonSoldOut(a)
    const added = addonList.find((a) => has(a) && !had(a) && addonPictures(a).length)
    const removed = addonList.some((a) => had(a) && !has(a) && addonPictures(a).length)
    setAddonChoice(next)
    if (added) {
      if (restoreUrl.current === null) restoreUrl.current = shownUrl.current
      setFocus({ url: addonPictures(added)[0], n: nextFocus(), keep: true })
    } else if (removed) {
      const urls = new Set(galleryOf(next).map((im) => im.url))
      const variantPic = variants.find((v) => v.name === unitPicks[0])?.image
      const target = [restoreUrl.current, variantPic, galleryOf(next)[0]?.url].find((u) => u && urls.has(u))
      if (!addonList.some((a) => has(a) && addonPictures(a).length)) restoreUrl.current = null
      if (target) setFocus({ url: target, n: nextFocus(), keep: true })
    }
  }
  // the first picture of each add-on is loaded as soon as the card is on the page, so the switch is instant
  const preload = addonList.map((a) => addonPictures(a)[0]).filter(Boolean).join('|')
  useEffect(() => {
    if (!preload) return
    const links = preload.split('|').map((url) => {
      const l = document.createElement('link')
      l.rel = 'preload'; l.as = 'image'; l.setAttribute('imagesrcset', imgSrcSet(url)); l.setAttribute('imagesizes', GALLERY_SIZES)
      document.head.appendChild(l)
      return l
    })
    return () => links.forEach((l) => l.remove())
  }, [preload])

  // Saving shown once, on the main picture (display only; no price is changed here)
  // (bundle-only: the bundle cards ARE the offer: no separate price line or piece quantity)
  const hasPacks = bundleMode || cardPacks.length > 0
  const oldUnit = compareAt > displayBase ? compareAt : displayBase
  const oldTotal = oldUnit * safeQty
  const bCompare = Number(bVariantObj?.compareAtPrice) > 0 ? Number(bVariantObj.compareAtPrice) : Number(product.compareAtPrice) || 0
  const bOld = bChosen && bCompare > 0 ? bCompare * bChosen.pieces : 0
  const savePct = bundleMode
    ? (bChosen && bOld > bChosen.price ? Math.round((1 - bChosen.price / bOld) * 100) : 0)
    : oldTotal > 0 && total < oldTotal ? Math.round((1 - total / oldTotal) * 100) : 0

  // Short description: first paragraph of the description, trimmed
  const fullText = (pick(product.description) || '').trim()
  const firstPara = fullText.split(/\n/)[0].trim()
  const shortText =
    firstPara.length > 180
      ? `${firstPara.slice(0, 180).replace(/\s+\S*$/, '')}…`
      : firstPara
  // short benefit line under the title (its own field, or the first line of the description)
  const benefit = pick(product.benefit) || shortText
  const headline = (angle && pick(angle.headline)) || pick(product.name)
  const subline = (angle && pick(angle.subheadline)) || benefit

  // title, description and share picture; angle pages are variants of the same product page: noindex.
  // Hidden (ads only): the page works from its link (ads) but search engines must not index it (the API also sends
  // X-Robots-Tag); the canonical link is the plain product address (no ad parameters).
  usePageMeta({
    title: `${pick(product.name)} | ${settings.storeName || 'Nextova'}`,
    description: shortText || pick(product.benefit),
    image: product.images?.[0]?.url ? optimizeImg(product.images[0].url, 1200) : undefined,
    robots: product.adsOnly === true ? 'noindex, nofollow' : angle ? 'noindex' : undefined,
    type: 'product',
    canonical: `${window.location.origin}/product/${encodeURIComponent(product.slug)}`,
  })

  // the sticky order bar (all screen sizes) shows whenever the main Order now button is NOT on screen
  // The sticky Order now bar shows ONLY once the visitor has scrolled PAST the main Order now button: the button is
  // off screen AND above it (its bottom edge above the top of the screen). Before reaching the button, or while it
  // is (even partly) on screen, the bar is hidden. IntersectionObserver only (no scroll listener); its first answer
  // comes straight away, so a page that loads already scrolled (anchor, back button, reload) is right at once.
  const ctaRef = useRef(null)
  const [pastCta, setPastCta] = useState(false)
  useEffect(() => {
    const el = ctaRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => {
      const top = entry.rootBounds ? entry.rootBounds.top : 0
      setPastCta(!entry.isIntersecting && entry.boundingClientRect.bottom <= top)
    }, { threshold: 0 })
    io.observe(el)
    return () => io.disconnect()
  }, [product._id])

  const barCanShow = !out
  useEffect(() => {
    if (!barCanShow) return
    const prev = document.body.style.paddingBottom
    document.body.style.paddingBottom = 'calc(84px + env(safe-area-inset-bottom))'
    return () => { document.body.style.paddingBottom = prev }
  }, [barCanShow])

  // live visitors: which product this visitor is looking at (anonymous heartbeat, lib/live.js)
  useEffect(() => {
    liveProduct(product._id)
    return () => liveProduct(null)
  }, [product._id])

  // Facebook Pixel: ViewContent
  useEffect(() => {
    track('ViewContent', {
      content_ids: [product._id],
      content_name: product.name?.en || '',
      content_type: 'product',
      // option types: the lowest price until one is chosen; bundle-only: the cheapest bundle (never 0)
      value: bundleMode ? (cheapestBundle(product) || product.price) : grouped ? range.min : product.price,
      currency: 'QAR',
    })
  }, [product, product._id, product.name, product.price, grouped, range.min, bundleMode])


  function addToCart(e) {
    if (!ensureChosen()) return
    if (!ensureAddons()) return
    // the anti-spam rule over the cart as it will be (e.g. a 4th 12-pack, or a pack + loose pieces above the limit)
    const tooMany = problemWith(priced)
    if (tooMany) { setLimitHit(tooMany.code); return }
    const lines = priced
    const button = e?.currentTarget

    // Fly from the picture on screen; if it is scrolled away, from the button
    const shown = document.querySelector('[data-gallery-active="true"] img')
    const rect = shown?.getBoundingClientRect()
    const visible = rect && rect.bottom > 0 && rect.top < window.innerHeight
    const src = visible ? shown.currentSrc || shown.src : optimizeImg(lines[0]?.image, 300)
    const from = visible ? rect : button?.getBoundingClientRect()

    // The count updates when the picture lands; the cart stays closed
    flyToCart({ src, from, onLand: () => addMany(lines) })

    track('AddToCart', {
      content_ids: [product._id],
      content_name: product.name?.en || '',
      content_type: 'product',
      value: grandTotal,
      currency: 'QAR',
    })
  }

  // rating link: smooth scroll to the reviews (scroll-margin leaves room for the header), then focus their heading
  const reviewsHeading = useRef(null)
  function goToReviews() {
    const h = reviewsHeading.current
    const section = document.getElementById('reviews')
    if (!section) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    setTimeout(() => h?.focus({ preventScroll: true }), reduce ? 0 : 450)
  }

  // InitiateCheckout once per product page view (closing and re-opening the form does not count again)
  const checkoutTracked = useRef(null)
  function openForm() {
    if (out) return
    if (!ensureChosen()) return
    if (!ensureAddons()) return // the sticky bar button comes here too: it scrolls to the choice
    // Order now orders only this page's lines: the same rule on them (options of different prices above the limit)
    const tooMany = cartProblem(priced, settings)
    if (tooMany) { setLimitHit(tooMany.code); return }
    setFormOpen(true)

    if (checkoutTracked.current === product._id) return
    checkoutTracked.current = product._id
    track('InitiateCheckout', {
      content_ids: [product._id],
      content_type: 'product',
      value: grandTotal,
      num_items: priced.reduce((n, line) => n + line.qty * (line.bundle ? line.bundle.pieces : 1), 0),
      currency: 'QAR',
    })
  }

  const waHref = settings.whatsappNumber
    ? `https://wa.me/${settings.whatsappNumber}?text=${encodeURIComponent(
        `${t('whatsappAsk')} ${pick(product.name)} ${window.location.href}`
      )}`
    : null

  const benefits = angleBullets.slice(0, 3)
  const textDescription = descImages.length === 0 ? pick(product.description) : ''
  const about = pick(product.benefit) || shortText
  // stock bar: only when the REAL stock is at or below the admin number (default 15)
  const stockMax = Number(settings.stockBarMax) || 15
  const showStockBar = !out && totalStock <= stockMax

  return (
    <div className="nx-page pb-10 pt-2 md:pt-8">
      {/* top: gallery (left) + buy box (right) on wide screens; stacked on phones */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-10 lg:grid-cols-[minmax(0,1fr)_clamp(420px,32vw,560px)] lg:gap-16">
        <ProductGallery
          images={galleryImages}
          video={product.video}
          videoPosition={product.videoPosition}
          alt={pick(product.name)}
          focus={focus}
          onShow={onShow}
          keepThumbs={addonList.some((x) => !addonSoldOut(x) && addonPictures(x).length > 0)}
          badge={
            savePct > 0 || event ? (
              <div className="absolute start-3 top-3 z-[var(--z-content)] flex max-w-[70%] flex-wrap gap-2">
                {savePct > 0 && (
                  <span className="rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-white" aria-live="polite">
                    {t('youSave').replace('{amt}', `${savePct}%`)}
                  </span>
                )}
                {/* sales event label: display only, the price is the product's own price */}
                {event && (
                  <span className="truncate rounded-full bg-white px-3 py-1.5 text-xs font-bold text-ink shadow-e1">
                    {pick(event.name)}
                  </span>
                )}
              </div>
            ) : null
          }
        />

        {/* Buy box: glass card (radius 24, sheen), no inner scroll, not sticky. Groups 24px apart, 8px inside a group. */}
        <div className="glass glass-sheen flex min-w-0 flex-col gap-3 self-start rounded-[20px] p-3 md:gap-6 md:rounded-[24px] md:p-6">
          {/* 1. heading */}
          <div className="flex flex-col gap-1.5 md:gap-2">
            <nav aria-label={t('breadcrumb')} className="truncate text-xs text-gray-500 max-md:hidden">
              <Link to="/shop" className="tap-44 transition duration-150 hover:text-ink hover:underline">{t('shop')}</Link>
              {product.category && (
                <>{' / '}<Link to={`/shop?category=${product.category.slug}`} className="tap-44 transition duration-150 hover:text-ink hover:underline">{pick(product.category.name)}</Link></>
              )}
              {' / '}<span aria-current="page">{pick(product.name)}</span>
            </nav>

            <span className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-xs font-semibold ${
                out ? 'bg-gray-200 text-gray-800' : 'bg-accent text-white'
              }`}>
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                {out ? t('outOfStock') : t('inStockLabel')}
              </span>
              {product.isBestSeller && <BestSellerChip />}
            </span>

            <h1 className="font-display text-[22px] font-bold leading-tight md:text-[28px]">{headline}</h1>
            {subline && <p className="text-sm text-gray-600">{subline}</p>}

            {/* rating (tap: scroll to the reviews) */}
            {product.ratingCount > 0 && (
              <button type="button" onClick={goToReviews}
                className="flex min-h-11 items-center gap-1.5 self-start rounded-full text-sm text-ink transition duration-150">
                <Stars value={product.ratingAvg} size={16} />
                <span className="font-semibold text-ink">{Number(product.ratingAvg).toFixed(1)}</span>
                <span className="underline-offset-2 hover:underline">({t('reviewsN').replace('{n}', product.ratingCount)})</span>
              </button>
            )}

          </div>

          {/* 1b. secondary info: phones after the actions (order-1), desktop right under the heading */}
          <div className="flex flex-col gap-2 empty:hidden max-md:order-1 md:-mt-4">
            {/* ad angle: up to 3 short benefits */}
            {benefits.length > 0 && (
              <ul className="space-y-1 text-sm">
                {benefits.map((b) => (
                  <li key={b} className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{b}</li>
                ))}
              </ul>
            )}

            {/* social proof (real data only) */}
            <ProofBar slug={product.slug} />

            {/* delivery estimate (real Qatar-time countdown to the admin cut-off) */}
            {!out && <DeliveryEstimate />}
          </div>

          {/* 2. the offer: price or packs, options per item, notify, free gift */}
          <div className="flex flex-col gap-4 empty:hidden">
            {/* bundle-only: option, bundle cards, number of bundles (replaces the price line, packs and quantity) */}
            {bundleMode && !out && (
              <BundlePicker product={product} types={types} variantName={bVariant}
                onVariant={(name) => { setBVariant(name); if (name !== bVariant) setBSize(presetSize(product, variants.find((v) => v.name === name) || null)); setBAlert(false); setNotifyFor(null); if (name) showVariantPicture(name) }}
                size={bChosen?.qty} onSize={(n) => { setBSize(n); setBAlert(false); setLimitHit('') }}
                count={bCountSafe} onCount={(n) => { setBCount(Math.max(1, Math.min(Number(n) || 1, bMax))); setLimitHit('') }} maxCount={bMax} alert={bAlert}
                onCountBlocked={cap <= bStockMax ? () => setLimitHit('bundles') : undefined}
                note={limitHit ? <LimitNote kind={limitHit} n={limitHit === 'bundles' ? cap : limit} name={pick(product.name)} /> : null} />
            )}
            {/* price line only when there are no packs (with packs, prices show only in the pack cards) */}
            {!hasPacks && (
              <div className="flex flex-wrap items-baseline gap-x-2.5">
                <span className="text-[26px] font-extrabold leading-none md:text-[32px]">{showFrom ? fromText : money(displayBase)}</span>
                {off > 0 && !showFrom && <s className="text-gray-500">{money(compareAt)}</s>}
              </div>
            )}
            {/* the chosen combination, e.g. "100 ml / Black" (with packs and nothing chosen: the from-price) */}
            {grouped && !out && !bundleMode && (firstVariant || (hasPacks && showFrom)) && (
              <p className="-mt-2 text-sm text-gray-600" aria-live="polite">
                {firstVariant ? t('optionChosen').replace('{v}', comboLabel(product, firstVariant.name, lang)) : fromText}
              </p>
            )}

            {/* "not included" notes under the price / pack prices (the place stays when hidden: no jump) */}
            {!out && !hasPacks && addonList.some((a) => a.showNote) && (
              <div className="-mt-2 flex flex-col gap-0.5" data-addon-notes>
                {addonList.filter((a) => a.showNote).map((a) => (
                  <p key={a._id} className={`text-sm font-medium text-gray-700 ${addonChoice[a._id] > 0 ? 'invisible' : ''}`} aria-hidden={addonChoice[a._id] > 0}>
                    {noteOf(a, lang)}
                  </p>
                ))}
              </div>
            )}

            {/* add-ons placed before the pack cards */}
            {!out && addonsBefore.length > 0 && (
              <AddonPicker addons={addonsBefore} choice={addonChoice} onChange={changeAddons} alert={addonAlert} showTotal={false} />
            )}

            {!out && !bundleMode && (
              <PackOffers base={cardBase} compareAt={grouped ? compareAt : product.compareAtPrice}
                packs={cardPacks}
                qty={safeQty} max={stockCap} onPick={changeQty} />
            )}
            {/* "not included" notes under the pack prices (the place stays when hidden: no jump) */}
            {!out && hasPacks && addonList.some((a) => a.showNote) && (
              <div className="-mt-2 flex flex-col gap-0.5" data-addon-notes>
                {addonList.filter((a) => a.showNote).map((a) => (
                  <p key={a._id} className={`text-sm font-medium text-gray-700 ${addonChoice[a._id] > 0 ? 'invisible' : ''}`} aria-hidden={addonChoice[a._id] > 0}>
                    {noteOf(a, lang)}
                  </p>
                ))}
              </div>
            )}


            {/* more than the largest pack: any number of pieces (priced by the pack rule, lib/pricing.js priceFor) */}
            {!out && hasPacks && !bundleMode && (() => {
              const sizes = [1, ...cardPacks.map((p) => Number(p.qty))]
              // pieces with DIFFERENT options are priced per option: then no single pack plan describes the total
              const mixed = new Set(unitPicks).size > 1
              const plan = sizes.includes(safeQty) || mixed ? null : packPlan(safeQty, cardBase, cardPacks)
              const partText = (p) => (p.size === 1 ? packLabel(p.count, lang) : `${p.count > 1 ? `${p.count} × ` : ''}${packLabel(p.size, lang)}`)
              return (
                <div className="flex flex-col gap-2 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:justify-between max-md:gap-x-3 max-md:gap-y-1" data-more-qty>
                  <span className="text-sm font-semibold">{t('needMore')}</span>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <QtyStepper value={safeQty} onChange={changeQty} max={stockCap} step={piecesStep} onBlocked={blockedByRule} />
                    {!sizes.includes(safeQty) && (
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm" aria-live="polite">
                        <span className="text-ink">
                          {plan ? `${packLabel(safeQty, lang)} = ${plan.map(partText).join(' + ')}` : packLabel(safeQty, lang)}
                        </span>
                        <span className="font-bold text-ink">{showFrom ? fromText : money(total)}</span>
                        {!showFrom && (
                          <span className="rounded-md bg-accent px-1.5 py-0.5 text-[12px] font-bold text-white">
                            {t('eachPrice').replace('{amt}', money(r2(total / safeQty)))}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  {stockNote && <LimitNote kind="stock" n={stockCap} />}
                  {limitHit && <LimitNote kind={limitHit} n={limitHit === 'bundles' ? cap : limit} name={pick(product.name)} />}
                </div>
              )
            })()}

            {/* option for each item */}
            {grouped && !out && !bundleMode && (
              <OptionPicker product={product} types={types} parts={unitParts} onPart={pickPart} onSame={samePartsForAll}
                onSoldOut={setNotifyFor} missing={missing} groupRef={(i, ti, el) => { groupEls.current[`${i}:${ti}`] = el }} />
            )}
            {variants.length > 0 && !grouped && !out && !bundleMode && (
              <VariantPicker variants={variants} picks={unitPicks} onPick={pickVariant} onSame={sameForAll} onSoldOut={setNotifyFor} />
            )}

            {/* sold-out notifications */}
            {out && <NotifyMe key="all" productId={product._id} />}
            {!out && notifyFor && <NotifyMe key={notifyFor} productId={product._id} variantName={notifyFor} />}

            {/* free gift */}
            {product.gift && !out && (
              <div className="glass flex items-center gap-3 rounded-2xl p-4">
                {product.gift.image && (
                  <img src={optimizeImg(product.gift.image, 120)} alt="" loading="lazy" width={56} height={56}
                    className="h-14 w-14 shrink-0 rounded-xl object-cover" />
                )}
                <div className="text-sm">
                  <div className="font-bold text-ink">🎁 {t('freeGift')}</div>
                  <div className="text-ink">
                    {t('giftLine')
                      .replace('{n}', product.gift.minQty)
                      .replace('{gift}', `${product.gift.qty > 1 ? `${product.gift.qty} × ` : ''}${pick(product.gift.name)}`)}
                  </div>
                  {gifts > 0 && <div className="mt-1 text-xs font-semibold text-ink">✓ {t('giftIncluded')}</div>}
                </div>
              </div>
            )}
          </div>

          {/* paid add-ons: under the packs and options, above Order now (the total line always stays here) */}
          {!out && addonsAfter.length > 0 && (
            <AddonPicker addons={addonsAfter} choice={addonChoice} onChange={changeAddons} alert={addonAlert}
              productTotal={showFrom ? 0 : total} extraTotal={extrasTotal} />
          )}
          {!out && addonList.length > 0 && !addonsAfter.length && <AddonTotal productTotal={showFrom ? 0 : total} extra={extrasTotal} />}

          {/* 3. actions */}
          <div className="flex flex-col gap-2">
            {/* quantity + Add to cart: with packs, the packs ARE the quantity (no separate selector) */}
            {!out && (
              <div className="flex items-center gap-2">
                {!hasPacks && <QtyStepper value={safeQty} onChange={changeQty} max={stockCap} step={piecesStep} onBlocked={blockedByRule} />}
                <button onClick={addToCart}
                  className="glass-btn min-h-11 flex-1 px-4 text-[15px] md:min-h-12">
                  <ShoppingBag size={19} /> {t('addToCart')}
                </button>
              </div>
            )}
            {!out && !hasPacks && stockNote && <LimitNote kind="stock" n={stockCap} />}
            {!out && !hasPacks && limitHit && <LimitNote kind={limitHit} n={limitHit === 'bundles' ? cap : limit} name={pick(product.name)} />}

            {/* main Order now button: the biggest thing in the buy box */}
            {/* phones: the main Order now comes first (above Add to cart); desktop keeps its place */}
            <button ref={ctaRef} onClick={openForm} disabled={out}
              className="btn-primary-glass min-h-12 w-full px-4 py-3 text-[16px] max-md:order-first md:min-h-14 md:py-4 md:text-[17px]">
              <Zap size={20} aria-hidden="true" />
              {out ? t('outOfStock') : `${t('orderShort')} · ${showFrom ? fromText : money(grandTotal)}`}
            </button>

            {waHref && (
              <a href={waHref} target="_blank" rel="noreferrer"
                className="glass-btn text-sm">
                <WhatsAppIcon size={18} /> {t('askWhatsapp')}
              </a>
            )}

            {/* stock bar: only when the real stock is low */}
            {showStockBar && (
              <div className="pt-2">
                <span className="text-xs font-medium text-gray-600">{t('onlyLeftStock').replace('{n}', totalStock)}</span>
                <div className="mt-2 h-1.5 rounded-full bg-gray-200" role="presentation">
                  <div className="h-1.5 rounded-full bg-ink" style={{ width: `${Math.max(4, Math.min(100, (totalStock / stockMax) * 100))}%` }} />
                </div>
              </div>
            )}
          </div>

          {/* 4. trust row  5. accordions */}
          <div className="flex flex-col gap-4 max-md:order-2 md:gap-6">
            <TrustInfo />
            <ShareButton product={product} />
            <ProductAccordions product={product} about={about} />
          </div>
        </div>
      </div>

      {/* below: full width, each its own rounded container (the video now lives in the gallery) */}
      <SectionStack className="mt-7 flex flex-col gap-6 md:mt-16 md:gap-8">
        {descImages.length > 0 && (
          <Section title={t('description')}>
            <DescriptionStory images={descImages} alt={pick(product.name)} />
          </Section>
        )}
        {textDescription && (
          <Section title={t('description')}>
            <p className="max-w-[72ch] whitespace-pre-line leading-relaxed text-gray-700">{textDescription}</p>
          </Section>
        )}
        <Reviews productId={product._id} headingRef={reviewsHeading} />
        <ProductFaq faqs={product.faqs} />
        <ProductCompare rows={product.comparison} />
        <AlsoLikeRow product={product} />
        <AllProductsGrid product={product} />
      </SectionStack>

      {/* Order form pop-up */}
      {!out && <OrderModal open={formOpen} onClose={closeForm} lines={priced} />}

      {/* Sticky Order now bar, every screen size: shows only after scrolling PAST the main Order now button (see
          pastCta); hidden while the order form, the cart, the drawer or a picture is open (CSS, index.css), and not
          shown for sold-out products (as before). Slides up / fades in; never takes space or focus when hidden. */}
      {!out && (
        <div
          data-show={pastCta && !formOpen ? 'true' : undefined}
          aria-hidden={!(pastCta && !formOpen)}
          inert={!(pastCta && !formOpen)}
          className="nx-sticky-bar nx-page fixed inset-x-0 bottom-0 z-[var(--z-sticky-bar)] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2"
        >
          <div className="nx-sticky-inner glass glass-float flex items-center gap-3 rounded-2xl p-1.5 ps-3 md:p-2.5 md:ps-4">
            <div className="min-w-0 leading-tight">
              <div className="truncate text-xs text-gray-600">{bundleMode ? (priced[0]?.bundle ? `${bundleLineText(priced[0], pick, t)} · ` : '') : (hasPacks && safeQty > 1 ? `${packLabel(safeQty, lang)} · ` : '')}{chosenAddons.length ? `+ ${chosenAddons.map((a) => pick(a.name)).join(', ')} · ` : ''}{t('total')}</div>
              <div className="text-lg font-extrabold">{showFrom ? fromText : money(grandTotal)}</div>
            </div>
            <button onClick={openForm}
              className="btn-primary-glass ms-auto flex-1 px-5 sm:max-w-xs">
              {t('orderShort')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Product() {
  const { slug } = useParams()

  const [state, setState] = useState({
    slug: null,
    product: null,
    related: [],
    missing: false,
  })

  useEffect(() => {
    let cancelled = false

    fetchOnce(`/products/${slug}`)
      .then((data) => {
        if (!cancelled) {
          // Preserve the original API response structure
          setState({
            slug,
            ...data,
            missing: false,
          })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({
            slug,
            product: null,
            related: [],
            missing: true,
          })
        }
      })

    return () => {
      cancelled = true
    }
  }, [slug])

  if (state.slug !== slug) {
    return (
      <div className="nx-page grid animate-pulse gap-10 py-8 md:grid-cols-2">
        <div className="aspect-square rounded-3xl bg-gray-200" />

        <div className="space-y-4">
          <div className="h-8 w-2/3 rounded bg-gray-200" />
          <div className="h-8 w-1/3 rounded bg-gray-200" />
          <div className="h-24 rounded bg-gray-200" />
        </div>
      </div>
    )
  }

  if (state.missing || !state.product) return <MissingProduct />

  return (
    <ProductView
      key={state.product._id}
      product={state.product}
    />
  )
}

// unknown product: noindex, and the same minimum height as the loading skeleton so the footer does not jump
function MissingProduct() {
  const { t, settings } = useStore()
  usePageMeta({ title: `${t('notFound')} | ${settings.storeName || 'Nextova'}`, robots: 'noindex' })
  return (
      <div className="min-h-[70vh] px-4 py-24 text-center">
        <h1 className="mb-4 text-lg font-normal text-gray-600">
          {t('notFound')}
        </h1>

        <Link
          to="/shop"
          className="btn-primary-glass px-6"
        >
          {t('backToShop')}
        </Link>
      </div>
  )
}
