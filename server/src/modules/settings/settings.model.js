import mongoose from 'mongoose'
import { isDayKey } from '../../utils/dateRange.js'

const settingsSchema = new mongoose.Schema({
  key: { type: String, default: 'main', unique: true },
  storeName: { type: String, default: 'Nextova' },
  legalName: String,
  crNumber: String,
  logoUrl: String,
  currency: { type: String, default: 'QAR' },
  whatsappNumber: String,
  deliveryFee: { type: Number, default: 0 },
  freeDeliveryThreshold: { type: Number, default: 0 },
  // DELIVERY AREAS (config/areas.js): only the areas you changed in Settings › Delivery areas. No default: missing =
  // every area on, at the delivery fee above. fee empty = the delivery fee above.
  areaSettings: {
    type: [new mongoose.Schema({
      key: { type: String, required: true, maxlength: 60 },
      enabled: { type: Boolean, default: true },
      fee: { type: Number, min: 0, max: 10000 },
    }, { _id: false })],
    default: undefined,
  },
  shippingCostPerOrder: { type: Number, default: 0 },
  salesPopup: { type: Boolean, default: true },
  // the "before you leave" percentage offer (off until you switch it on)
  exitOffer: {
    enabled: { type: Boolean, default: false },
    percent: { type: Number, default: 10, min: 1, max: 50 },
  },
  // rotating top bar: one message at a time (EN/AR), each can be switched off
  announcements: [{
    en: { type: String, trim: true, maxlength: 140 },
    ar: { type: String, trim: true, maxlength: 140 },
    active: { type: Boolean, default: true },
  }],
  announcementSeconds: { type: Number, default: 4, min: 2, max: 30 },
  // older single message (still shown when the list above is empty)
  announcementBar: {
    enabled: { type: Boolean, default: false },
    en: String,
    ar: String,
  },
  social: { facebook: String, instagram: String, tiktok: String },
  pixelId: String,
    trust: {
    delivery: { en: String, ar: String },
    payment: { en: String, ar: String },
    returns: { en: String, ar: String },
    support: { en: String, ar: String },
  },
    clarityId: String,
  // social proof bar on product pages: hidden until a product has at least this many units bought
  proofMinBought: { type: Number, default: 5, min: 1, max: 100000 },
  // product page: "Order within 3h 12m and get it within 2 working days" (Qatar time cut-off, HH:MM)
  deliveryCountdown: { type: Boolean, default: true },
  deliveryCutoff: { type: String, default: '17:00', match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  // most pieces of ONE product a customer adds himself (storefront quantity and server check); 0 = only the stock limits it.
  // Your packs / bundles are always allowed above it (see maxBundlesPerPack).
  maxPerOrder: { type: Number, default: 10, min: 0, max: 100 },
  // Dashboard greeting: the name used when the logged-in admin has no name (empty = "Good morning" alone)
  greetingName: { type: String, trim: true, maxlength: 40 },
  // WEEKLY TEST PRODUCTS (utils/testWeek.js). No defaults: missing = Sunday, Thursday, 5 days, 7 days.
  testWeekStartsOn: { type: Number, min: 0, max: 6, validate: { validator: (v) => v == null || Number.isInteger(v), message: 'Week starts on: a day of the week' } },
  testBlueDotDay: { type: Number, min: 0, max: 6, validate: { validator: (v) => v == null || Number.isInteger(v), message: 'Blue dot starts on: a day of the week' } },
  testResultReminderDays: { type: Number, min: 1, max: 60, validate: { validator: (v) => v == null || Number.isInteger(v), message: 'Result reminder after: a whole number of days from 1 to 60' } },
  // WEEKLY AD SPEND REMINDER (modules/adspend/weekly.js). No defaults: missing = off / not snoozed.
  adSpendRemindFrom: Date,   // the first week that can be due (set once, on the first visit: older weeks are never listed)
  adSpendSnoozeUntil: Date,  // "Remind me tomorrow": not due before this moment (tomorrow 00:00 Qatar time)
  adSpendPush: Boolean,      // Sunday 10:00 (Qatar) phone reminder while ad spend is due (needs web push)
  testRestoreDays: { type: Number, min: 1, max: 30, validate: { validator: (v) => v == null || Number.isInteger(v), message: 'Restore window: a whole number of days from 1 to 30' } },

  // most bundles of the SAME pack in one order (your packs are allowed above maxPerOrder, at most this many of each).
  // No default here (older settings stay as they are): missing = 3 (utils/pricing.js bundleLimit). Whole number 1-20.
  maxBundlesPerPack: { type: Number, min: 1, max: 20, validate: { validator: (v) => v === null || v === undefined || Number.isInteger(v), message: 'Maximum bundles of the same pack: a whole number from 1 to 20' } },
  // product page: "Only N left in stock" bar shows when the real stock is at or below this number
  stockBarMax: { type: Number, default: 15, min: 1, max: 1000 },
  // product page accordions (a product can override them)
  deliveryInfo: { en: String, ar: String },
  returnsInfo: { en: String, ar: String },
  // admin: play a soft sound when a new website order arrives
  orderSound: { type: Boolean, default: false },
  // web push switched OFF for the whole store (Settings › Notifications). Missing = on (when the server has VAPID keys).
  pushOff: Boolean,
  // new orders with a flag (failed before, duplicate, blocked phone) get the status "Needs confirmation"
  holdFlagged: { type: Boolean, default: false },
  // Reports (cash view): what one delivery costs you, and what a failed delivery costs you
  deliveryCostPerOrder: { type: Number, default: 0, min: 0 },
  // Part 1 (optional, no default): last restock date (Qatar day YYYY-MM-DD) for the "Since last restock" range. Dates only.
  lastRestockDate: { type: String, validate: [(v) => v === '' || isDayKey(v), 'Last restock date must be a date (YYYY-MM-DD)'] },
  failedDeliveryCost: { type: Number, default: 0, min: 0 },
  // Product scorecard rules (Round 18, Settings -> Scorecard rules). No defaults stored: an empty value = the default of
  // utils/scorecard.js RULES (the only place they are written). Saved only by PUT /settings/scorecard-rules (validated).
  scorecardRules: {
    stopSpendMultiple: { type: Number, min: 0.5, max: 20 },
    returnRateStop: { type: Number, min: 1, max: 100 },
    minOrders: { type: Number, min: 1, max: 1000 },
    restockDays: { type: Number, min: 1, max: 365 },
    returnRateOk: { type: Number, min: 1, max: 100 },
    adCostShare: { type: Number, min: 1, max: 100 },
  },
  // weekly (Sunday 08:00) and monthly (day 1, 08:00) profit report by email, Qatar time
  reportEmail: {
    to: { type: String, trim: true, maxlength: 200 },
    weekly: { type: Boolean, default: false },
    monthly: { type: Boolean, default: false },
  },
  // error and "no orders" alerts by email (at most one email per kind per hour, never customer details)
  alerts: {
    enabled: { type: Boolean, default: false },
    email: { type: String, trim: true, maxlength: 200 },
    noOrderHours: { type: Number, default: 0, min: 0, max: 720 }, // 0 = off
  },
  // Insights (Task 6): low-stock rule, in-admin alerts (e-mail off by default), daily summary e-mail (off by default)
  insights: {
    lowStockDays: { type: Number, default: 7, min: 1, max: 90 }, // low stock = fewer days left than this...
    lowStockUnits: { type: Number, default: 5, min: 0, max: 100000 }, // ...or fewer units than this
    alertsOn: { type: Boolean, default: true }, // alerts in the admin
    alertEmail: { type: Boolean, default: false }, // also by e-mail (to Settings > Alerts address)
    failRate: { type: Number, default: 25, min: 1, max: 100 }, // failed-delivery rate over 7 days above this %
    stockDays: { type: Number, default: 3, min: 1, max: 60 }, // a product with fewer days of stock left (or sold out)
    dailySummary: { type: Boolean, default: false },
    dailyTime: { type: String, default: '08:00', match: /^([01]\d|2[0-3]):[0-5]\d$/ }, // Qatar time
  },
  // WhatsApp message prefilled on an order (Orders): {name} {order} {total} are replaced
  whatsappTemplate: { en: { type: String, maxlength: 600 }, ar: { type: String, maxlength: 600 } },
  // home page first screen (hero product card, Step 39): auto = up to 5 visible in-stock products, best sellers
  // first then newest; manual = the products picked in the admin, in that order (hidden / sold-out ones skipped)
  hero: {
    mode: { type: String, enum: ['auto', 'manual'], default: 'auto' },
    products: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }], validate: [(a) => a.length <= 5, 'At most 5 hero products'] },
    seconds: { type: Number, default: 3, min: 2, max: 10 },
  },
  features: { type: Map, of: Boolean },
  extra: mongoose.Schema.Types.Mixed,
}, { timestamps: true })

export default mongoose.model('Settings', settingsSchema)