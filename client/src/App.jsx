import { Suspense, useLayoutEffect } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { isThemedPath, setAdminActive } from './admin/lib/theme'
import { AuthProvider } from './admin/AuthContext'
import StoreShell from './store/StoreShell'
// The product page is what ad visitors land on: it stays in the main bundle so it renders without an extra download.
import Product from './store/pages/Product'
import { lazyWithRetry } from './lib/lazyWithRetry'

// Everything else loads only when it is opened (the admin, with recharts, never reaches the storefront bundle).
// lazyWithRetry: a chunk gone after a deploy is retried once, then the page reloads once (lib/lazyWithRetry.js).
const Home = lazyWithRetry(() => import('./store/pages/Home'))
const Shop = lazyWithRetry(() => import('./store/pages/Shop'))
const Checkout = lazyWithRetry(() => import('./store/pages/Checkout'))
const OrderSuccess = lazyWithRetry(() => import('./store/pages/OrderSuccess'))
const Page = lazyWithRetry(() => import('./store/pages/Page'))
const NotFound = lazyWithRetry(() => import('./store/pages/NotFound'))

const ProtectedRoute = lazyWithRetry(() => import('./admin/ProtectedRoute'))
const AdminLayout = lazyWithRetry(() => import('./admin/AdminLayout'))
const Login = lazyWithRetry(() => import('./admin/pages/Login'))
const Dashboard = lazyWithRetry(() => import('./admin/pages/Dashboard'))
const Insights = lazyWithRetry(() => import('./admin/pages/Insights'))
const Orders = lazyWithRetry(() => import('./admin/pages/Orders'))
const NewOrder = lazyWithRetry(() => import('./admin/pages/NewOrder'))
const DeliverySheet = lazyWithRetry(() => import('./admin/pages/DeliverySheet'))
const Leads = lazyWithRetry(() => import('./admin/pages/Leads'))
const Waitlist = lazyWithRetry(() => import('./admin/pages/Waitlist'))
const Products = lazyWithRetry(() => import('./admin/pages/Products'))
const Categories = lazyWithRetry(() => import('./admin/pages/Categories'))
const Reviews = lazyWithRetry(() => import('./admin/pages/Reviews'))
const AdSpend = lazyWithRetry(() => import('./admin/pages/AdSpend'))
const Visitors = lazyWithRetry(() => import('./admin/pages/Visitors'))
const Pages = lazyWithRetry(() => import('./admin/pages/Pages'))
const Settings = lazyWithRetry(() => import('./admin/pages/Settings'))
const Pixel = lazyWithRetry(() => import('./admin/pages/Pixel'))
const Business = lazyWithRetry(() => import('./admin/pages/Business'))
const Planner = lazyWithRetry(() => import('./admin/pages/Planner'))
const SalesEvents = lazyWithRetry(() => import('./admin/pages/SalesEvents'))
const Customers = lazyWithRetry(() => import('./admin/pages/Customers'))
const Reports = lazyWithRetry(() => import('./admin/pages/Reports'))
const BestPeriods = lazyWithRetry(() => import('./admin/pages/BestPeriods'))
const Goal = lazyWithRetry(() => import('./admin/pages/Goal'))
const Analytics = lazyWithRetry(() => import('./admin/pages/Analytics'))
const Scorecard = lazyWithRetry(() => import('./admin/pages/Scorecard'))
const ProductCosts = lazyWithRetry(() => import('./admin/pages/ProductCosts'))
const SystemStatus = lazyWithRetry(() => import('./admin/pages/SystemStatus'))
const PrintOrders = lazyWithRetry(() => import('./admin/pages/PrintOrders'))

const AdminLoading = () => <div className="grid min-h-screen place-items-center text-sm text-gray-500">Loading…</div>

// Round 22: the admin night mode is on only while an admin page is open (login included); the shop never gets it
function AdminThemeScope() {
  const { pathname } = useLocation()
  useLayoutEffect(() => { setAdminActive(isThemedPath(pathname)) }, [pathname])
  return null
}

export default function App() {
  return (
    <AuthProvider>
      <AdminThemeScope />
      <Suspense fallback={<AdminLoading />}>
        <Routes>
          <Route element={<StoreShell />}>
            <Route path="/" element={<Home />} />
            <Route path="/shop" element={<Shop />} />
            <Route path="/product/:slug" element={<Product />} />
            <Route path="/page/:slug" element={<Page />} />
            <Route path="/checkout" element={<Checkout />} />
            <Route path="/order-success" element={<OrderSuccess />} />
            {/* any other address: a real "page not found" (was a silent jump to the home page) */}
            <Route path="*" element={<NotFound />} />
          </Route>

          <Route path="/admin/login" element={<Login />} />
          {/* printable packing slips / labels: no admin menu around them */}
          <Route path="/admin/print" element={<ProtectedRoute><PrintOrders /></ProtectedRoute>} />
          <Route path="/admin" element={<ProtectedRoute><AdminLayout /></ProtectedRoute>}>
            <Route index element={<Dashboard />} />
            <Route path="orders" element={<Orders />} />
            <Route path="new-order" element={<NewOrder />} />
            {/* the same editor: edit an order (before delivery) / convert an unfinished checkout to an order */}
            <Route path="orders/:orderId/edit" element={<NewOrder />} />
            <Route path="leads/:leadId/convert" element={<NewOrder />} />
            <Route path="delivery" element={<DeliverySheet />} />
            <Route path="leads" element={<Leads />} />
            <Route path="waitlist" element={<Waitlist />} />
            <Route path="products" element={<Products />} />
            <Route path="categories" element={<Categories />} />
            <Route path="reviews" element={<Reviews />} />
            <Route path="ads" element={<AdSpend />} />
            <Route path="visitors" element={<Visitors />} />
            <Route path="pages" element={<Pages />} />
            <Route path="business" element={<Business />} />
            <Route path="settings" element={<Settings />} />
            <Route path="pixel" element={<Pixel />} />
            <Route path="planner" element={<Planner />} />
            <Route path="events" element={<SalesEvents />} />
            <Route path="customers" element={<Customers />} />
            <Route path="reports" element={<Reports />} />
            <Route path="insights" element={<Insights />} />
            <Route path="scorecard" element={<Scorecard />} />
            <Route path="best-periods" element={<BestPeriods />} />
            <Route path="goal" element={<Goal />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="ads-costs/:productId" element={<ProductCosts />} />
            <Route path="system" element={<SystemStatus />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </AuthProvider>
  )
}
