import mongoose from 'mongoose'

const adSpendSchema = new mongoose.Schema({
  startDate: { type: Date, required: true },        // first day this spend covers
  days: { type: Number, default: 7, min: 1, max: 366 }, // 7 = a weekly amount, 1 = a daily amount
  // never below 0, except a 'manual-total' adjustment (Round 16), which may lower a calculated total
  amount: { type: Number, required: true, validate: { validator: function (v) { return Number.isFinite(v) && (v >= 0 || this?.source === 'manual-total' || this?.get?.('source') === 'manual-total') }, message: 'The amount must not be negative' } },
  platform: { type: String, default: 'Facebook' },
  note: String,
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, // optional: spend for one product
  // WEEKLY REMINDER (Dashboard › Weekly routine › Ad spend): the 7 daily parts of a weekly amount are flagged
  // source 'weekly' with the week they belong to. Re-saving a week replaces ONLY these entries (never one you added
  // yourself). No default: older entries and entries you add on this page have neither field.
  source: { type: String, enum: ['weekly', 'manual-total'] },
  week: Date, // the moment (Qatar midnight) the week starts
  // MANUAL TOTAL (Round 16, Ads and costs > product > Set total manually): ONE adjustment entry = the real total you
  // set minus the calculated total, so the existing cost functions include it with no change. Originals are never
  // touched. One per product + cost type + period: a new total for the same period REPLACES it (atomic upsert).
  // costType 'base' = a base cost correction; it is still summed with the ad spend by the cost functions (full cost
  // stays right; only the base / ads split elsewhere shows it under ads).
  costType: { type: String, enum: ['ads', 'base'] },
  periodFrom: String, // YYYY-MM-DD (Qatar)
  periodTo: String,
  reason: { type: String, maxlength: 300 },
  by: { type: String, maxlength: 120 },
  calculated: Number, // the calculated total when it was set
  total: Number,      // the total you set
  // Round 19: "Real ad spend" / "Test only" (no money spent). No default: an entry without the field is REAL, so older
  // entries keep counting exactly as before (utils/realCost.js REAL_ADS). Test entries are listed, never summed as cost.
  countsInCost: Boolean,
}, { timestamps: true })
adSpendSchema.index({ source: 1, week: 1, product: 1 }, { partialFilterExpression: { source: 'weekly' } })

export default mongoose.model('AdSpend', adSpendSchema)