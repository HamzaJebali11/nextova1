import mongoose from 'mongoose'

// An alert shown in the admin (bell). Created only when a situation happens (the collection is made lazily).
const insightAlertSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true }, // the situation (same key = the same alert, never twice)
  kind: { type: String, enum: ['failrate', 'adsnoorders', 'stock', 'goal'], required: true }, // goal: 50 / 80 / 100 % of a monthly or yearly goal
  text: { type: String, required: true }, // no customer data
  ar: String, // the same text in Arabic (Round 20: yearly goal alerts); the bell shows it in Arabic
  link: String,
  seen: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 90 },
})

export default mongoose.model('InsightAlert', insightAlertSchema)
