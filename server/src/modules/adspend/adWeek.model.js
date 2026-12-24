import mongoose from 'mongoose'

// WEEKLY AD SPEND REMINDER: one document per week once it is saved (the reminder is then satisfied for that week).
// lockUntil is a short claim while a save is running, so two clicks or two tabs can never save the same week at once.
const adWeekSchema = new mongoose.Schema({
  weekStart: { type: Date, required: true, unique: true }, // the moment (Qatar midnight) the week starts
  savedAt: Date,
  savedBy: { type: String, maxlength: 120 },
  total: Number,       // the weekly amounts saved, all products together (QAR)
  products: Number,    // products with an amount above 0
  lockUntil: Date,
}, { timestamps: true })

export default mongoose.model('AdSpendWeek', adWeekSchema)
