import mongoose from 'mongoose'
import Counter from './counter.model.js'
import { sendOrderWhatsApp } from '../../utils/whatsapp.js'

// 'returned' is the failed-delivery outcome (shown as "Failed / returned"); 'on_hold' = "Needs confirmation"
// (only used when Settings > "Put flagged orders on hold" is on)
export const ORDER_STATUSES = [
  'new', 'on_hold', 'confirmed', 'processing', 'out_for_delivery',
  'delivered', 'cancelled', 'returned',
]

// why a delivery failed (saved on the order when it is set to "Failed / returned")
export const FAIL_REASONS = ['refused', 'no_answer', 'wrong_address', 'changed_mind', 'other']

const itemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
  name: String,
  variantName: String, // the option as printed everywhere, e.g. "Red" or "100 ml / Black"
  // products with option types: the chosen value of each type, e.g. [{ type: 'Size', value: '100 ml' }].
  // Older orders only have variantName.
  options: { type: [{ type: { type: String }, value: String, _id: false }], default: undefined },
  variantNameAr: String, // the same option in Arabic (for Arabic texts), when the product has Arabic names
  price: Number,
  cost: { type: Number, default: 0 },   // your cost per unit, saved at the time of the order
  qty: { type: Number, min: 1 },
  // Part 3, "Register an order" only (no default: every other order stays exactly as it is):
  // autoPrice = the automatic price of the whole line (the storefront rules); priceOverride = the line total you
  // typed by hand instead (price above = priceOverride / qty)
  autoPrice: Number,
  pack: String, // the bundle(s) used for this line, as priced when the order was placed, e.g. "3-pack + 1 piece" (newer orders)
  priceOverride: Number,
  // a line of a BUNDLE-ONLY product (newer orders only): the bundle as it was when the order was placed (never
  // recalculated). qty above = pieces × count (what left the stock), price = the price per piece.
  bundle: {
    type: new mongoose.Schema({
      qty: Number, // the pack size the customer saw (e.g. 3)
      pieces: Number, // pieces included in ONE bundle (e.g. 4 for "3 + 1")
      count: Number, // number of bundles bought
      price: Number, // price of ONE bundle
      label: { en: String, ar: String },
      desc: { en: String, ar: String }, // e.g. "3 locks + 1 lock"
    }, { _id: false }),
    default: undefined,
  },
  gift: Boolean, // a free gift line added automatically (newer orders; older gift lines only have " (free gift)" in the name)
  image: String,
  // paid add-ons chosen with this line (see utils/addons.js). Older orders and lines without add-ons have none.
  addons: {
    type: [{
      addon: { type: mongoose.Schema.Types.ObjectId }, // the add-on id on the product
      name: String, // English name at the time of the order
      nameAr: String,
      price: Number, // flat price per add-on at the time of the order
      cost: { type: Number, default: 0 }, // your cost per add-on at the time of the order
      qty: { type: Number, min: 1 },
      tracked: Boolean, // its (limited) stock was taken: given back once when the order is closed
      _id: false,
    }],
    default: undefined,
  },
  // add-ons the customer explicitly said NO to ("Without electric pump"): no price, no cost, no stock effect
  declined: {
    type: [{ addon: { type: mongoose.Schema.Types.ObjectId }, name: String, nameAr: String, _id: false }],
    default: undefined,
  },
}, { _id: false })

const orderSchema = new mongoose.Schema({
  orderNumber: { type: String, unique: true },
  customer: {
    name: { type: String, required: true },
    phone: { type: String, required: true, index: true },
    area: String, // the area as text (newer orders: the English name of the area, or the typed text for "other")
    // DELIVERY AREA (config/areas.js), a snapshot: renaming an area later never changes an order. Older orders have none
    // of these and show "Not set". areaKey "other" = "My area is not listed" (areaOther = what the customer typed).
    areaKey: { type: String, index: true },
    areaNameEn: String,
    areaNameAr: String,
    municipalityKey: String,
    areaOther: String,
    zone: { type: String, index: true },
    street: String,
    building: String,
    address: String,   // landmark / extra details (older orders: the full address)
    notes: String,
  },
  items: [itemSchema],
  subtotal: Number, // the products (add-ons are not in it)
  addonsTotal: Number, // paid add-ons (only on orders that have some): total = subtotal - discount + addonsTotal + deliveryFee
  discount: { type: Number, default: 0 },
  deliveryFee: { type: Number, default: 0 },
  total: Number,
  couponCode: String,

  shippingCost: { type: Number, default: 0 },   // what delivery costs YOU
  // Part 3: set only when a price was changed by hand on "Register an order" (lines or the whole total). The order
  // shows a "Manual price" flag; autoTotal = what the storefront rules gave; reason = your short reason (also in the note).
  manualPrice: { type: new mongoose.Schema({ on: Boolean, reason: String, autoTotal: Number, totalOverride: Number }, { _id: false }), default: undefined },
  deliveredAt: Date,
  stockTaken: { type: Boolean, default: true }, // false for past sales you enter by hand
  // true while the order's units are back in stock (cancelled / failed with "return the units to stock").
  // Older orders do not have it: a closed older order counts as "units back in stock".
  stockReleased: Boolean,

  // failed delivery: why, when and who (set with the status "Failed / returned")
  failure: {
    reason: { type: String, enum: FAIL_REASONS },
    note: String,
    at: Date,
    by: String,
    restocked: Boolean, // the units were returned to stock
  },

  // checks made when the order was created (never shown to the customer, never block the order)
  flags: {
    failedBefore: { type: Number, default: 0 }, // failed orders already on this phone number
    duplicate: { type: Boolean, default: false }, // another order from this phone in the last 24 hours
    duplicateOf: String,                        // its order number
    blocked: { type: Boolean, default: false },  // the phone is on your block list
    held: { type: Boolean, default: false },     // put on "Needs confirmation" because of the flags
  },

  // the automatic WhatsApp message: sent | delivered | read | failed
  whatsapp: {
    messageId: String,
    status: String,
    error: String,
    sentAt: Date,
  },
  // the customer's location, received by WhatsApp
  location: {
    lat: Number,
    lng: Number,
    url: String,
    name: String,
    receivedAt: Date,
  },

  paymentMethod: { type: String, default: 'cod' },
  status: { type: String, enum: ORDER_STATUSES, default: 'new', index: true },
  statusHistory: [{
    status: String,
    note: String,
    by: String, // admin who changed it
    at: { type: Date, default: Date.now },
  }],

  source: { type: String, default: 'website' },
  utm: { source: String, medium: String, campaign: String },
  // where the customer came from: first ad landing in the last 30 days (see client/src/lib/utm.js).
  // Names come from the ad's URL parameters: campaign = utm_campaign, ad set = utm_term, ad = utm_content.
  // Older orders do not have it and are left as they are.
  attribution: {
    source: String,      // utm_source
    medium: String,      // utm_medium
    campaign: String,    // utm_campaign (campaign name)
    content: String,     // utm_content (ad name)
    term: String,        // utm_term (ad set name)
    campaignId: String,  // campaign_id
    adsetId: String,     // adset_id
    adId: String,        // ad_id
    fbclid: String,      // Meta click id (not an ad id)
    ttclid: String,      // TikTok click id
    fbp: String,         // _fbp cookie (Meta browser id)
    fbc: String,         // _fbc cookie (Meta click cookie)
    landing: String,     // first page opened
    referrer: String,    // site the visitor came from
    firstSeenAt: Date,   // when the first touch was saved
  },
  visitorId: String,     // anonymous browser id used by the visitor counter
  // the sales event that was live when the order was placed (a label only: prices are never changed by events)
  event: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesEvent' },
    name: String,
  },
  // the ad angle page the customer ordered from (?angle=<slug>); older orders do not have it
  angle: {
    slug: String,
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
  },
  adminNotes: String,
  ip: String,

  // EDIT ORDER (no default: orders never edited have neither field and show nothing extra)
  // editVersion: +1 on every edit; an edit (or a status change) based on an older version is refused ("reload")
  editVersion: Number,
  editLog: {
    type: [{
      at: Date,
      by: String,      // admin name or e-mail
      reason: String,  // optional reason typed with the edit
      changes: [{ field: String, before: String, after: String, _id: false }],
      _id: false,
    }],
    default: undefined,
  },
  // CONVERTED FROM AN UNFINISHED CHECKOUT ("Convert to order" on Unfinished orders). source = 'recovered'.
  recovered: {
    type: new mongoose.Schema({ lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' }, at: Date, by: String, checkoutTotal: Number }, { _id: false }),
    default: undefined,
  },
}, { timestamps: true })

orderSchema.index({ createdAt: -1 })
orderSchema.index({ source: 1, createdAt: -1 })
orderSchema.index({ 'items.product': 1, createdAt: -1 }) // Orders page: filter by product
orderSchema.index({ status: 1, deliveredAt: -1 }) // reports: delivered in a period
orderSchema.index({ status: 1, 'failure.at': -1 })  // reports: failed in a period
orderSchema.index({ status: 1, createdAt: -1 }) // pieces by variant: open orders placed in a period
orderSchema.index({ 'failure.reason': 1, createdAt: -1 }, { partialFilterExpression: { 'failure.reason': { $exists: true } } }) // filter by failed reason
orderSchema.index({ 'recovered.at': -1 }, { partialFilterExpression: { 'recovered.at': { $exists: true } } }) // Insights: recovered orders

orderSchema.pre('save', async function () {
  this.$locals.wasNew = this.isNew
  if (this.isNew) {
    const counter = await Counter.findByIdAndUpdate(
      'order', { $inc: { seq: 1 } }, { returnDocument: 'after', upsert: true }
    )
    this.orderNumber = `NX-${1000 + counter.seq}`
    this.statusHistory.push({ status: this.status, note: 'Order created' })
  }
})

// after a NEW order is saved: close the customer's unfinished-order lead and send the automatic WhatsApp message
orderSchema.post('save', async function (doc) {
  if (!doc.$locals?.wasNew) return
  try {
    // a lead converted by hand keeps "Converted" (it links to its order)
    await mongoose.model('Lead').updateMany({ phone: doc.customer.phone, status: { $ne: 'converted' } }, { status: 'ordered' })
  } catch {
    // leads are optional: never block an order because of them
  }
  if (doc.$locals?.skipNotify) return // orders you register yourself do not send the automatic message
  sendOrderWhatsApp(doc).catch((e) => console.error('WhatsApp error:', e.message))
})

export default mongoose.model('Order', orderSchema)