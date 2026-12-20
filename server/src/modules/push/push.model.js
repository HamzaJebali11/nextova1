import mongoose from 'mongoose'

// One browser / phone that asked for admin notifications (Settings › Notifications on this phone).
// The keys are what the browser gave to encrypt messages for it: never returned by any route, never logged.
const pushSchema = new mongoose.Schema({
  admin: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true, index: true },
  endpoint: { type: String, required: true, unique: true }, // the push service address of this device (secret-like: not logged)
  keys: {
    p256dh: { type: String, required: true, select: false },
    auth: { type: String, required: true, select: false },
  },
  userAgent: String, // shortened, to tell your devices apart
  lastSuccess: Date,
  lastStatus: Number, // HTTP status of the last send (201 = delivered to the push service)
}, { timestamps: true, collection: 'pushsubscriptions' })

export default mongoose.model('PushSubscription', pushSchema)
