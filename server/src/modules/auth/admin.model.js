import mongoose from 'mongoose'

const adminSchema = new mongoose.Schema({
  name: String,
  email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ['owner', 'staff'], default: 'owner' },
  isActive: { type: Boolean, default: true },
  // Round 16: this admin's own choices, so they follow the account from phone to computer. widgets = which Dashboard
  // widgets are on (only the ones changed from the default; an id the app no longer has is ignored when read). No
  // default: older accounts have no prefs and see the default Dashboard.
  prefs: {
    widgets: { type: [{ _id: false, id: { type: String, maxlength: 40 }, on: Boolean }], default: undefined },
    updatedAt: Date,
  },
}, { timestamps: true })

export default mongoose.model('Admin', adminSchema)