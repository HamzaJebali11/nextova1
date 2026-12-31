// Admin menu data (AdminNav.jsx): groups, items and which item is the page on screen.
import {
  LayoutDashboard, Activity, ShoppingBag, Plus, Truck, PhoneCall, Bell, Package, Tags, Star, Megaphone, Eye, FileText,
  Settings as SettingsIcon, Radar, Calculator, CalendarClock, Users, FileBarChart, HeartPulse, Gauge, Lightbulb,
  ClipboardList, Boxes, Wallet, Store, Trophy, BarChart3, ClipboardCheck, Target,
} from 'lucide-react'

// The admin menu in collapsible groups. Every page keeps its own URL. An item can also match a query
// (Delivery performance = /admin/reports?tab=delivery).
export const GROUPS = [
  { key: 'overview', title: 'Overview', icon: Gauge, items: [
    { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/admin/business', label: 'Business health', icon: Activity },
    { to: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
    { to: '/admin/visitors', label: 'Visitors', icon: Eye, live: true },
    { to: '/admin/system', label: 'System status', icon: HeartPulse },
  ] },
  { key: 'insights', title: 'Insights', icon: Lightbulb, items: [
    { to: '/admin/insights', label: 'Insights', icon: Lightbulb },
    // Round 18: the menu has no "Business" group; the scorecard sits right after Insights (ar: the page's Arabic title)
    { to: '/admin/scorecard', label: 'Product scorecard', ar: 'تقييم المنتجات', icon: ClipboardCheck },
    { to: '/admin/best-periods', label: 'Best periods', icon: Trophy },
    { to: '/admin/reports?tab=delivery', label: 'Delivery performance', icon: Truck },
  ] },
  { key: 'orders', title: 'Orders', icon: ClipboardList, items: [
    { to: '/admin/orders', label: 'Orders', icon: ShoppingBag, badge: 'orders' },
    { to: '/admin/new-order', label: 'Register an order', icon: Plus },
    { to: '/admin/delivery', label: 'Delivery sheet', icon: Truck },
    { to: '/admin/leads', label: 'Unfinished orders', icon: PhoneCall, badge: 'leads' },
    { to: '/admin/customers', label: 'Customers', icon: Users },
  ] },
  { key: 'catalog', title: 'Catalog', icon: Boxes, items: [
    { to: '/admin/products', label: 'Products', icon: Package },
    { to: '/admin/categories', label: 'Categories', icon: Tags },
    { to: '/admin/reviews', label: 'Reviews', icon: Star, badge: 'reviews' },
    { to: '/admin/waitlist', label: 'Waiting list', icon: Bell, badge: 'waitlist' },
  ] },
  { key: 'money', title: 'Marketing and money', icon: Wallet, items: [
    { to: '/admin/ads', label: 'Ads & costs', icon: Megaphone },
    { to: '/admin/planner', label: 'Planner', icon: Calculator },
    { to: '/admin/reports', label: 'Reports', icon: FileBarChart },
    // Round 20: the yearly profit goal in detail (also opened from the Dashboard card and Settings > Goals)
    { to: '/admin/goal', label: 'Yearly goal', ar: 'الهدف السنوي', icon: Target },
    { to: '/admin/events', label: 'Sales events', icon: CalendarClock },
    { to: '/admin/pixel', label: 'Meta Pixel', icon: Radar },
  ] },
  { key: 'store', title: 'Store', icon: Store, items: [
    { to: '/admin/pages', label: 'Pages', icon: FileText },
    { to: '/admin/settings', label: 'Settings', icon: SettingsIcon },
  ] },
]

// is this item the page on screen? (the most specific item wins: Delivery performance before Reports)
export function activeItem(pathname, search) {
  const tab = new URLSearchParams(search).get('tab')
  for (const g of GROUPS) {
    for (const it of g.items) {
      const [path, q] = it.to.split('?')
      if (q && pathname === path && tab === new URLSearchParams(q).get('tab')) return it.to
    }
  }
  for (const g of GROUPS) {
    for (const it of g.items) {
      const [path, q] = it.to.split('?')
      if (q) continue
      if (it.end ? pathname === path : pathname === path || pathname.startsWith(`${path}/`)) return it.to
    }
  }
  return null
}

