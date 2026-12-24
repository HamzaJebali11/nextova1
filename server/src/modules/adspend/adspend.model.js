import mongoose from 'mongoose'

const adSpendSchema = new mongoose.Schema({
  startDate: { type: Date, required: true },        // first day this spend covers
  days: { type: Number, default: 7, min: 1, max: 366 }, // 7 = a weekly amount, 1 = a daily amount
  amount: { type: Number, required: true, min: 0 },
  platform: { type: String, default: 'Facebook' },
  note: String,
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, // optional: spend for one product
  // WEEKLY REMINDER (Dashboard › Weekly routine › Ad spend): the 7 daily parts of a weekly amount are flagged
  // source 'weekly' with the week they belong to. Re-saving a week replaces ONLY these entries (never one you added
  // yourself). No default: older entries and entries you add on this page have neither field.
  source: { type: String, enum: ['weekly'] },
  week: Date, // the moment (Qatar midnight) the week starts
}, { timestamps: true })
adSpendSchema.index({ source: 1, week: 1, product: 1 }, { partialFilterExpression: { source: 'weekly' } })

export default mongoose.model('AdSpend', adSpendSchema)