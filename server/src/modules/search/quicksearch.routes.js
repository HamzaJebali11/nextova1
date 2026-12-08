import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import Order from '../orders/order.model.js'
import Product from '../products/product.model.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import { protect } from '../../middleware/auth.js'

// ADMIN QUICK SEARCH (Ctrl+K): orders (number, phone, name), customers (from orders), products.
// POST, so what is typed (a phone number) is never in a URL and never in the request log. Admin login required.
const router = Router()
router.use(protect)
const limiter = rateLimit({ windowMs: 60 * 1000, limit: 90, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many searches, wait a moment' } })

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PER = 8

router.post('/', limiter, asyncHandler(async (req, res) => {
  const q = typeof req.body?.q === 'string' ? req.body.q.trim().slice(0, 60) : ''
  if (q.length < 2) return res.json({ orders: [], customers: [], products: [] })
  const rx = new RegExp(esc(q), 'i')
  const digits = q.replace(/\D/g, '')
  const phoneRx = digits.length >= 3 ? new RegExp(esc(digits)) : null
  const or = [{ orderNumber: rx }, { 'customer.name': rx }, ...(phoneRx ? [{ 'customer.phone': phoneRx }] : [])]
  const [orders, customers, products] = await Promise.all([
    Order.find({ $or: or }).sort({ createdAt: -1 }).limit(PER).select('orderNumber customer.name customer.phone total status createdAt').lean(),
    Order.aggregate([
      { $match: { $or: [{ 'customer.name': rx }, ...(phoneRx ? [{ 'customer.phone': phoneRx }] : [])] } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$customer.phone', name: { $first: '$customer.name' }, orders: { $sum: 1 } } },
      { $limit: PER },
    ]),
    Product.find({ $or: [{ 'name.en': rx }, { 'name.ar': rx }, { sku: rx }] }).limit(PER).select('name images price isActive slug').lean(),
  ])
  res.json({
    orders: orders.map((o) => ({ id: o._id, number: o.orderNumber, name: o.customer?.name, phone: o.customer?.phone, total: o.total, status: o.status })),
    customers: customers.map((c) => ({ phone: c._id, name: c.name, orders: c.orders })),
    products: products.map((p) => ({ id: p._id, name: p.name?.en || p.name?.ar, image: p.images?.[0]?.url, price: p.price, active: p.isActive !== false })),
  })
}))

export default router
