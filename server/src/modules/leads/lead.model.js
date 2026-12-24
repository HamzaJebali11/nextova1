import mongoose from 'mongoose'

export const LEAD_STATUSES = ['new', 'contacted', 'ordered', 'ignored', 'converted']
export const CONTACT_OUTCOMES = ['agreed', 'no_answer', 'not_interested', 'other']

const leadSchema = new mongoose.Schema({
  phone: { type: String, required: true, unique: true },
  name: { type: String, trim: true, maxlength: 80 },
  area: String,
  // the delivery area chosen in the checkout (checked against config/areas.js; "Convert to order" keeps it)
  areaKey: String,
  areaOther: String,
  items: [{
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    name: String,
    variantName: String,
    qty: Number, // bundle-only products: the number of bundles
    bundle: Number, // bundle-only products: the bundle size chosen (newer records only)
  }],
  total: Number,
  utm: { source: String, medium: String, campaign: String },
  angle: { slug: String, product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' } }, // ad angle page
  status: { type: String, enum: LEAD_STATUSES, default: 'new', index: true },
  ip: String,
  // "Contacted" mark (optional): when, by whom, the outcome and a short note. Older leads have none.
  contact: {
    type: new mongoose.Schema({ at: Date, by: String, outcome: { type: String, enum: CONTACT_OUTCOMES }, note: String }, { _id: false }),
    default: undefined,
  },
  // "Convert to order": the order made from this lead (kept when the customer comes back later as a new lead)
  converted: {
    type: new mongoose.Schema({ order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' }, orderNumber: String, at: Date, by: String }, { _id: false }),
    default: undefined,
  },
  // a conversion in progress (claimed by one admin; a second click or admin gets "already being converted")
  converting: { type: new mongoose.Schema({ token: String, at: Date }, { _id: false }), default: undefined },
}, { timestamps: true })

// data minimisation: unfinished leads are deleted automatically 30 days after the last activity
leadSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 })
leadSchema.index({ 'contact.outcome': 1, updatedAt: -1 }, { partialFilterExpression: { 'contact.outcome': { $exists: true } } }) // filter by contact outcome

export default mongoose.model('Lead', leadSchema)