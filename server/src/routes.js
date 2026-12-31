import { Router } from 'express'
import authRoutes from './modules/auth/auth.routes.js'
import categoryRoutes from './modules/categories/category.routes.js'
import productRoutes from './modules/products/product.routes.js'
import orderRoutes from './modules/orders/order.routes.js'
import manualOrderRoutes from './modules/orders/manual.routes.js'
import settingsRoutes from './modules/settings/settings.routes.js'
import uploadRoutes from './modules/uploads/upload.routes.js'
import reviewRoutes from './modules/reviews/review.routes.js'
import adSpendRoutes from './modules/adspend/adspend.routes.js'
import analyticsRoutes from './modules/analytics/analytics.routes.js'
import leadRoutes from './modules/leads/lead.routes.js'
import pageRoutes from './modules/pages/page.routes.js'
import exportRoutes from './modules/exports/exports.routes.js'
import whatsappRoutes from './modules/whatsapp/whatsapp.routes.js'
import statsRoutes from './modules/stats/stats.routes.js'
import alertRoutes from './modules/alerts/alert.routes.js'
import countsRoutes from './modules/counts/counts.routes.js'
import healthRoutes from './modules/health/health.routes.js'
import planRoutes from './modules/plans/plan.routes.js'
import eventRoutes from './modules/events/event.routes.js'
import sitemapRoutes from './modules/sitemap/sitemap.routes.js'
import customerRoutes from './modules/customers/customer.routes.js'
import reportRoutes from './modules/reports/report.routes.js'
import quickSearchRoutes from './modules/search/quicksearch.routes.js'
import insightsRoutes from './modules/insights/insights.routes.js'
import { clearChartsCache } from './modules/analytics/charts.js'
import systemRoutes from './modules/system/system.routes.js'
import pushRoutes from './modules/push/push.routes.js'
import goalRoutes from './modules/goals/goals.routes.js'
import yearGoalRoutes from './modules/goals/yearly.routes.js'
import testProductRoutes from './modules/testproducts/testProducts.routes.js'
import areaRoutes from './modules/areas/areas.routes.js'
import scorecardRoutes from './modules/scorecard/scorecard.routes.js'
const router = Router()

// numbers cache (Dashboard, charts, Insights, Business health: 45 s) is emptied after every successful change to what
// the numbers are made of (an order placed or confirmed, a product or its cost, ad spend, settings), so the admin never
// sees numbers older than its own last action. Visitor traffic (heartbeats, visits, unfinished orders) does not clear it.
const NUMBERS_FROM = /^\/(orders|manual-orders|products|adspend|settings|customers|areas)(\/|$)/
router.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && NUMBERS_FROM.test(req.path)) {
    res.on('finish', () => { if (res.statusCode < 400) clearChartsCache() })
  }
  next()
})

router.use('/auth', authRoutes)
router.use('/categories', categoryRoutes)
router.use('/products', productRoutes)
router.use('/orders', orderRoutes)
router.use('/manual-orders', manualOrderRoutes)
router.use('/settings', settingsRoutes)
router.use('/areas', areaRoutes)
router.use('/uploads', uploadRoutes)
router.use('/reviews', reviewRoutes)
router.use('/adspend', adSpendRoutes)
router.use('/analytics', analyticsRoutes)
router.use('/leads', leadRoutes)
router.use('/pages', pageRoutes)
router.use('/exports', exportRoutes)
router.use('/whatsapp', whatsappRoutes)
router.use('/stats', statsRoutes)
router.use('/alerts', alertRoutes)
router.use('/counts', countsRoutes)
router.use('/business-health', healthRoutes) // admin Business health (/health is the public 'server is up' check in index.js)
router.use('/plans', planRoutes) // admin-only planner (never touches real data)
router.use('/sitemap.xml', sitemapRoutes) // public, for search engines
router.use('/events', eventRoutes) // sales events: display only, never change prices
router.use('/customers', customerRoutes) // admin: customers built from orders + block list
router.use('/reports', reportRoutes)     // admin: delivery performance and profit reports
router.use('/insights', insightsRoutes) // admin: Today panel, Insights tabs, alerts
router.use('/quick-search', quickSearchRoutes) // admin: Ctrl+K search (POST, login, rate limited)
router.use('/system', systemRoutes)       // errors (client reports are public, rate limited) and admin System status
router.use('/test-products', testProductRoutes) // admin: weekly test products card, "Tests 1/3" pill and their actions
router.use('/push', pushRoutes)           // admin: web push on the admin's phone (subscribe, test, store switch)
router.use('/scorecard', scorecardRoutes) // admin: Product scorecard (advice only, GET only)
router.use('/goals', goalRoutes)          // admin: Dashboard monthly / yearly goal (and its alerts)
router.use('/goal', yearGoalRoutes)        // admin: the yearly profit goal (12 equal monthly targets), Round 20

export default router