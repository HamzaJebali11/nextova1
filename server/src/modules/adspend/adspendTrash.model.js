import mongoose from 'mongoose'

// DELETED AD SPEND (Round 16): a deleted entry is MOVED here whole (same _id), so every existing ad spend query stays
// as it is, and it can be restored for 30 days (Ads and costs > product > "Deleted entries"). Nothing is removed by
// the server: after 30 days it is only no longer offered for restore. autoIndex off: no index is created on start
// (see AUDIT_REPORT.md for the recommended ones).
const trashSchema = new mongoose.Schema({
  entry: { type: mongoose.Schema.Types.Mixed, required: true }, // the AdSpend document as it was
  product: mongoose.Schema.Types.ObjectId,
  deletedAt: { type: Date, default: Date.now },
  by: { type: String, maxlength: 120 },
  note: { type: String, maxlength: 300 },
  restoredAt: Date, // set when restored (the copy is kept as history)
}, { versionKey: false, autoIndex: false, collection: 'adspendtrash' })

export default mongoose.model('AdSpendTrash', trashSchema)
