import mongoose from 'mongoose'

// AUDIT LOG: who did what to a weekly test product that was deleted, archived or chosen again for a new week (retest),
// and every weekly ad spend save (Dashboard › Weekly routine › Ad spend: the week, the amounts, who). Kept 2 years. The week and whether its ads ran are kept, so the Dashboard history still counts a week whose product
// is gone or has moved to a later week.
const auditSchema = new mongoose.Schema({
  action: { type: String, required: true, enum: ['product.deleted', 'product.archived', 'product.retested', 'adspend.weekly',
    // Round 16 (Ads and costs > product): every cost edit with the old and new values in details
    'cost.purchase', 'adspend.create', 'adspend.edit', 'adspend.delete', 'adspend.restore', 'adspend.manualTotal',
    // Round 19: purchases added / removed, and the "counts in cost" switch (one row or "Mark all"), old and new values
    'cost.purchaseAdd', 'cost.purchaseDelete', 'cost.countsInCost',
    // Round 20: the yearly profit goal set or changed (Settings > Goals): the year, old and new amount and margin
    'goal.yearly',
    // Round 21: a purchase edited / restored (main or batch), the delivery cost settings and one order's delivery cost
    'cost.purchaseEdit', 'cost.purchaseRestore', 'settings.costs', 'order.shippingCost'] },
  by: { type: String, maxlength: 120 },   // the admin who pressed "Not winning" (name or e-mail), or "cleanup"
  confirmedBy: { type: String, maxlength: 120 },
  product: { type: mongoose.Schema.Types.ObjectId, index: true },
  name: { type: String, maxlength: 300 },
  slug: { type: String, maxlength: 200 },
  testWeekStart: Date,
  adsRunning: Boolean,
  result: { type: String, enum: ['win', 'lose'] }, // the result it had in that week (a retested winner)
  counts: { type: mongoose.Schema.Types.Mixed },   // what refers to it: orders, leads, reviews, waiting list, ...
  pictures: { removed: Number, kept: Number, failed: Number },
  week: Date,                                      // adspend.weekly: the week saved (its start, Qatar midnight)
  details: { type: mongoose.Schema.Types.Mixed },  // adspend.weekly: { rows: [{ product, name, amount }], total, noAds, ... }
  at: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 730 },
})
auditSchema.index({ action: 1, testWeekStart: 1 })

export default mongoose.model('AuditLog', auditSchema)
