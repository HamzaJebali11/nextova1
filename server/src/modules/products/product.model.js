import mongoose from 'mongoose'
import { isDayKey } from '../../utils/dateRange.js'

// One sellable option (old products: a single list such as Red / Blue).
// With option types (see optionTypes below) each variant is ONE combination, e.g. "100 ml / Black":
// its name is the values joined with " / " (English), so stock, orders, waitlist and every printout
// keep working by name exactly as before. The new fields have no stored default: older documents are
// never rewritten and read as "switched on, product cost, product compare-at price".
const variantSchema = new mongoose.Schema({
  name: { type: String, required: true },
  sku: String,
  price: Number, // empty = the product price (and the pack offers)
  stock: { type: Number, default: 0 },
  image: String,
  // combination values in option-type order, English names: [{ type: 'Size', value: '100 ml' }, ...]
  options: { type: [{ type: { type: String }, value: String, _id: false }], default: undefined },
  enabled: Boolean, // false = switched off (not sold); empty = on
  compareAtPrice: Number, // optional "was" price of this combination
  cost: { type: Number, min: 0, select: false }, // private: own cost per unit; empty = the product cost
  // this option's OWN bundles (only with its own price): total price for that many pieces. Empty or missing = its price ×
  // quantity, exactly as before (the product packs are for the product price and never apply to it). No default: older
  // products are never rewritten. Checked by optionPacksProblem (utils/pricing.js) before saving.
  packs: {
    type: [new mongoose.Schema({
      // 2-100; a bundle-only product (bundleOnly) may also sell a bundle of 1 (checked by the routes)
      qty: { type: Number, required: true, min: 1, max: 100 },
      price: { type: Number, required: true, min: 0, max: 100000 },
      badge: { en: String, ar: String },
      allowHigher: Boolean, // you ticked "allow a higher price" (dearer than the pieces one by one)
      desc: { en: String, ar: String }, // bundle-only: your description, e.g. "3 locks + 1 lock" (max 120)
      pieces: Number, // bundle-only: pieces that leave the stock (empty = qty), e.g. 4 for "3 + 1"
    }, { _id: false })],
    default: undefined,
  },
  // bundle-only product: the bundle (its quantity) this option opens on. 0 = "First available"; missing = the product's
  // preselected bundle. Display only: the order is always priced from the real bundle on the server.
  presetBundle: { type: Number, min: 0, max: 100 },
})

// a PAID ADD-ON (for example an electric pump): the customer can tick it under the packs; it is added to the
// order at its own flat price (see utils/addons.js). Older products have no "addons" field and are never rewritten.
const addonSchema = new mongoose.Schema({
  name: { en: { type: String, required: true, trim: true }, ar: { type: String, trim: true } },
  description: { en: { type: String, trim: true }, ar: { type: String, trim: true } },
  image: String, // the card picture (= images[0] when there are several)
  images: { type: [String], default: undefined }, // up to 3: shown in the product gallery while the add-on is chosen
  price: { type: Number, required: true, min: 0 },
  cost: { type: Number, min: 0, select: false }, // private: your cost per unit
  maxQty: { type: Number, default: 1, min: 1, max: 20 }, // maximum quantity per order
  stock: { type: Number, min: 0 }, // empty = not limited; a number = limited (kept apart from the product stock)
  active: { type: Boolean, default: true },
  // the customer must answer "with" or "without" before ordering (new add-ons: on; older add-ons have no field = off)
  mustChoose: Boolean,
  position: { type: String, enum: ['before', 'after'] }, // product page: before or after the packs (empty = after)
  declineLabel: { en: { type: String, trim: true }, ar: { type: String, trim: true } }, // empty = "Without <name>"
  note: { en: { type: String, trim: true }, ar: { type: String, trim: true } }, // empty = "<name> not included"
  showNote: Boolean, // show the "not included" note under the price (older add-ons: no field = hidden)
})

// an option type (Size, Color) and its values, each with an optional picture
const optionTypeSchema = new mongoose.Schema({
  name: { en: { type: String, required: true, trim: true }, ar: { type: String, trim: true } },
  values: [{
    en: { type: String, required: true, trim: true },
    ar: { type: String, trim: true },
    image: String,
    _id: false,
  }],
}, { _id: false })

const angleSchema = new mongoose.Schema({
  slug: { type: String, required: true, lowercase: true, trim: true, match: [/^[a-z0-9][a-z0-9-]{0,29}$/, 'Slug: letters, numbers and - only'] },
  headline: { en: String, ar: String },
  subheadline: { en: String, ar: String },
  bullets: { en: [String], ar: [String] },
  image: String, // optional hero picture (shown first in the gallery)
}, { _id: false })

const productSchema = new mongoose.Schema({
  name: { en: { type: String, required: true }, ar: String },
  slug: { type: String, required: true, unique: true, lowercase: true },
  description: { en: String, ar: String },
  // short benefit line shown under the title on the product page (first screen on phones)
  benefit: { en: String, ar: String },
  // optional per-product text for the "Delivery information" / "Returns" accordions (else the Settings text)
  deliveryInfo: { en: String, ar: String },
  returnsInfo: { en: String, ar: String },
  // pictures that replace the text description on the product page (one set per language)
  // each picture can have an optional caption (shown in the white card beside it)
  descriptionImages: {
    en: [{ url: String, publicId: String, title: { en: String, ar: String }, text: { en: String, ar: String } }],
    ar: [{ url: String, publicId: String, title: { en: String, ar: String }, text: { en: String, ar: String } }],
  },
  // optional vertical (TikTok-format) video: how to use it / see it in action
  video: { url: String, publicId: String },
  // where the video sits in the product gallery: first, second (default) or last slide
  videoPosition: { type: String, enum: ['first', 'second', 'last'], default: 'second' },
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', index: true },
  images: [{ url: String, publicId: String }],

  price: { type: Number, required: true, min: 0 },
  compareAtPrice: Number,
  costPrice: { type: Number, min: 0, default: 0, select: false }, // private: never sent to customers
  // units bought for the current batch: product ad spend is spread over these (see utils/realCost.js).
  // No default on purpose: when it is empty, stock + soldCount is used, so existing products need no migration.
  unitsPurchased: { type: Number, min: 0, select: false },
  // Part 1 (optional): the day the current batch was bought (Qatar day YYYY-MM-DD). It ONLY selects the dates of the
  // "Since last restock" range in product views; no profit or cost definition uses it. No default: old products stay as they are.
  batchPurchasedOn: { type: String, select: false, validate: [(v) => v === '' || isDayKey(v), 'Batch purchased on must be a date (YYYY-MM-DD)'] },
  // Round 19: "Real purchase (money spent)" / "Test only (no money spent)" for the purchase above (unit cost x units
  // purchased). No default on purpose: an older product without the field is a REAL purchase (utils/realCost.js counts()).
  purchaseCountsInCost: { type: Boolean, select: false },
  // Round 19: purchases added on the Product costs page ("Add purchase"), each real or test only. Together with the purchase
  // above they make the current batch: only the real ones count in base cost and units purchased (utils/realCost.js).
  // No default: older products have no such list and are read exactly as before.
  purchases: {
    type: [{
      units: { type: Number, required: true, min: 1 },
      unitCost: { type: Number, required: true, min: 0 },
      purchasedOn: { type: String, required: true, validate: [(v) => isDayKey(v), 'Purchase date must be a date (YYYY-MM-DD)'] },
      countsInCost: { type: Boolean, default: true },
      addedToStock: Boolean, // its units were added to the stock when it was recorded
      note: { type: String, maxlength: 300 },
      by: { type: String, maxlength: 120 },
      at: { type: Date, default: Date.now },
    }],
    select: false,
    default: undefined,
  },
  // Round 21: a purchase removed on the Product costs page is MOVED here whole (same _id), with when, who and the stock it
  // took off, so it can be restored (Undo, or Deleted entries for 30 days) exactly once. Never read by a cost function
  // (they read purchases only), so a removed purchase is in no total. No default: older products have no such list.
  deletedPurchases: { type: [mongoose.Schema.Types.Mixed], select: false, default: undefined },
  // Round 21: the label of the main purchase (for example "1st batch (supplier)"). No default.
  purchaseNote: { type: String, maxlength: 300, select: false },
  sku: String,
  stock: { type: Number, default: 0, min: 0 },
  lowStockAlert: { type: Number, default: 5 },
  variants: [variantSchema],
  // up to 2 option types (Size, Color). Empty or missing = the plain variant list above (older products).
  optionTypes: {
    type: [optionTypeSchema],
    default: undefined,
    validate: { validator: (list) => !list || list.length <= 2, message: 'At most 2 option types' },
  },

  // paid add-ons (at most 5). Empty or missing = none (older products).
  addons: {
    type: [addonSchema],
    default: undefined,
    validate: { validator: (list) => !list || list.length <= 5, message: 'At most 5 add-ons per product' },
  },

  // pack offers: price is the TOTAL for that many units (qty 1 is the normal price)
  packs: [{
    qty: { type: Number, required: true, min: 1 }, // 2 or more (routes); 1 only on a bundle-only product
    price: { type: Number, required: true, min: 0 },
    badge: { en: String, ar: String },
    desc: { en: String, ar: String }, // bundle-only: your description, e.g. "3 locks + 1 lock" (max 120)
    pieces: Number, // bundle-only: pieces that leave the stock (empty = qty), e.g. 4 for "3 + 1"
  }],
  // SOLD IN BUNDLES ONLY (no single-piece price): the customer picks a bundle and a number of bundles (utils/pricing.js).
  // `price` is then set by the server to the cheapest bundle (cards, sorting, "From QAR X"). No default: older
  // products have no field and work exactly as before.
  bundleOnly: Boolean,
  // "Maximum bundles of the same pack per order" for THIS product (1-20). No default: empty = the store's number.
  maxBundles: { type: Number, min: 1, max: 20, validate: { validator: (v) => v === null || v === undefined || Number.isInteger(v), message: 'Maximum bundles of the same pack: a whole number from 1 to 20' } },

  // "buy this, get another product free"
  freeGift: {
    enabled: { type: Boolean, default: false },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    minQty: { type: Number, default: 1, min: 1 },
    qty: { type: Number, default: 1, min: 1 },
  },
    defaultQty: { type: Number, default: 1, min: 1, max: 20 }, // pack preselected when the page opens (1 = none)
  // bundle-only product: the bundle (its quantity) preselected when the page opens, like defaultQty for pack offers.
  // 0 = "First available". No default: older products have no field and open exactly as before (defaultQty).
  presetBundle: { type: Number, min: 0, max: 100 },

  attributes: { type: Map, of: String },
  tags: [String],

  faqs: [{ q: { en: String, ar: String }, a: { en: String, ar: String } }],
  comparison: [{
    feature: { en: String, ar: String },
    ours: { en: String, ar: String },
    theirs: { en: String, ar: String },
  }],

  // AD ANGLES: one landing variant per ad message, opened with ?angle=<slug> (or ?a=<slug>).
  // Only the title block (headline, sub-headline, bullets, hero picture) changes; price, packs and the
  // order form stay identical.
  angles: {
    type: [angleSchema],
    validate: [
      { validator: (list) => list.length <= 10, message: 'Maximum 10 ad angles per product' },
      { validator: (list) => new Set(list.map((a) => a.slug)).size === list.length, message: 'Each ad angle needs its own slug' },
    ],
  },

  isActive: { type: Boolean, default: true, index: true },
  // "Hidden (ads only)": the page opens from its direct link (Meta ads) and can be ordered, but the product is in no
  // list, search or sitemap and the page says noindex (utils/visibility.js). No default: older products have no field.
  adsOnly: Boolean,
  // WEEKLY TEST PRODUCTS (utils/testWeek.js). All optional, no defaults: older products have none of them and are
  // never rewritten. Hidden from customers (select: false) and changed only by the /test-products routes.
  isTest: { type: Boolean, select: false },
  testWeekStart: { type: Date, select: false },   // the moment (Qatar midnight) the week it was added starts
  testAddedAt: { type: Date, select: false },     // when it took its slot (oldest first)
  testFrom: { type: String, enum: ['catalog'], select: false }, // chosen from the catalog (not created for the test)
  adsRunning: { type: Boolean, select: false },
  adsRunningAt: { type: Date, select: false },
  testResult: { type: String, enum: ['win', 'lose'], select: false },
  testResultAt: { type: Date, select: false },
  testResultBy: { type: String, maxlength: 120, select: false }, // the admin who confirmed it (audit log)
  prevVisibility: { type: String, enum: ['visible', 'ads', 'hidden'], select: false }, // given back by Undo / Restore
  // "Not winning": pending_delete (hidden, restorable until deleteAfter), deleting (the cleanup is working on it),
  // archived (kept for ever, hidden, because orders / reviews / ... refer to it). No field = a normal product.
  lifecycle: { type: String, enum: ['pending_delete', 'deleting', 'archived'] },
  deleteAfter: Date,
  deletingAt: Date,
  archivedAt: Date,
  isFeatured: { type: Boolean, default: false },
  soldCount: { type: Number, default: 0 },
  // "Best seller" chip: auto = top sellers of the last 30 days (see utils/bestSellers.js), or always / never
  bestSeller: { type: String, enum: ['auto', 'always', 'never'], default: 'auto' },
  ratingAvg: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },

  seo: { title: String, description: String },
  extra: mongoose.Schema.Types.Mixed,
}, { timestamps: true })

productSchema.index({ 'name.en': 'text', 'name.ar': 'text', tags: 'text' })
// weekly test card: this week's slots, the "waiting for a result" list and the history (sparse: only test products)
productSchema.index({ isTest: 1, testWeekStart: 1, adsRunning: 1 }, { partialFilterExpression: { isTest: true } })
// the cleanup of "Not winning" products whose restore window has ended
productSchema.index({ lifecycle: 1, deleteAfter: 1 }, { partialFilterExpression: { lifecycle: { $exists: true } } })

export default mongoose.model('Product', productSchema)