import mongoose from 'mongoose'

// MONTHLY AND YEARLY GOALS (Dashboard "Goal" card). One document per month ("month:2026-12") and one per year
// ("year:2026"): the id IS the period, so the collection needs no index of its own (only MongoDB's default _id index).
// flags: the 50 / 80 / 100 % alerts already handled for this goal version (rev). They are claimed with ONE atomic
// update whose filter says "this flag does not exist yet and the goal is still this version", so two requests can never
// alert twice. Changing the amount or the metric starts a new version (rev + 1) with new flags.
const flagSchema = new mongoose.Schema({
  at: Date, // when the threshold was crossed (or recorded)
  amount: Number, // the goal amount it was for
  total: Number, // the total at that moment
  silent: Boolean, // recorded without an alert (already passed when the goal was set, or that alert is switched off)
  push: String, // 'off' | 'dry-run' | 'sent' | 'failed' (only when an alert was sent)
}, { _id: false })

const goalSchema = new mongoose.Schema({
  _id: { type: String }, // 'month:YYYY-MM' | 'year:YYYY'
  period: { type: String, enum: ['month', 'year'], required: true },
  key: { type: String, required: true }, // 'YYYY-MM' | 'YYYY'
  metric: { type: String, enum: ['revenue', 'profit'], required: true },
  amount: { type: Number, required: true, min: 1, max: 10000000 },
  alerts: {
    t50: { type: Boolean, default: true },
    t80: { type: Boolean, default: true },
    t100: { type: Boolean, default: true },
    push: { type: Boolean, default: false }, // phone push: OFF unless switched on
  },
  rev: { type: Number, default: 0 },
  flags: {
    t50: flagSchema,
    t80: flagSchema,
    t100: flagSchema,
  },
  updatedBy: String,
}, { timestamps: true, versionKey: false, autoIndex: false })

export default mongoose.model('Goal', goalSchema)
