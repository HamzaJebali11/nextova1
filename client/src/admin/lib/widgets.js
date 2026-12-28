import { useSyncExternalStore } from 'react'
import { api } from '../../lib/api'

// DASHBOARD WIDGETS (Round 16): the ONE list of every Dashboard / Analytics widget, in the Dashboard's default order,
// and the admin's choice of which ones the Dashboard shows.
//  - on: shown on the Dashboard by default. Everything is always on the Analytics page.
//  - locked: always on the Dashboard (a lock icon says why). The Goal card can be switched off only when no goal is set.
//  - section: the Analytics section it is listed under.
//  - data: what it loads. A widget that is switched off is not rendered, so it does not load anything.
// The choice is saved on the server for this admin (GET / PUT /auth/prefs), so it follows the account from phone to
// computer; a copy in localStorage makes the first paint right before the server answers. Only the widgets changed from
// the default are saved; an id that no longer exists here (a widget removed or renamed) is ignored, so the Dashboard
// falls back to the defaults.
export const SECTIONS = [
  ['overview', { en: 'Overview', ar: 'نظرة عامة' }],
  ['sales', { en: 'Sales and visitors', ar: 'المبيعات والزوار' }],
  ['products', { en: 'Products, costs and batches', ar: 'المنتجات والتكاليف والدفعات' }],
  ['periods', { en: 'Fixed periods', ar: 'فترات ثابتة' }],
  ['lists', { en: 'Lists', ar: 'قوائم' }],
]

export const WIDGETS = [
  { id: 'greeting', locked: true, on: true, section: null, en: 'Greeting', ar: 'الترحيب', desc: { en: 'Good morning and the date.', ar: 'التحية والتاريخ.' } },
  { id: 'routine', locked: true, on: true, section: null, en: 'Weekly routine', ar: 'الروتين الأسبوعي', desc: { en: 'Test products and ad spend of the week.', ar: 'منتجات الاختبار والإنفاق الإعلاني للأسبوع.' } },
  { id: 'today', locked: true, on: true, section: null, en: 'Today', ar: 'اليوم', desc: { en: 'To confirm, to ship, unfinished, overdue.', ar: 'للتأكيد، للشحن، غير مكتمل، متأخر.' } },
  { id: 'goal', locked: 'goal', on: true, section: 'overview', en: 'Goal', ar: 'الهدف', desc: { en: 'Monthly and yearly goal.', ar: 'الهدف الشهري والسنوي.' } },
  { id: 'bestSeller', on: true, section: 'sales', en: 'Best seller', ar: 'الأكثر مبيعاً', desc: { en: 'The product that sold the most.', ar: 'المنتج الأكثر مبيعاً.' } },
  { id: 'conversion', on: true, section: 'sales', en: 'Conversion rate', ar: 'معدل التحويل', desc: { en: 'Delivered orders per visitor.', ar: 'الطلبات المسلّمة لكل زائر.' } },
  { id: 'kpis', on: true, section: 'overview', data: 'analytics', en: 'Revenue, profit, orders, margin', ar: 'الإيرادات والربح والطلبات والهامش', desc: { en: 'The four totals of the range, with the comparison.', ar: 'أربعة مجاميع للفترة مع المقارنة.' } },
  { id: 'revenueChart', on: true, section: 'overview', data: 'analytics', en: 'Revenue and profit chart', ar: 'مخطط الإيرادات والربح', desc: { en: 'Revenue and profit per day, week or month.', ar: 'الإيرادات والربح لكل يوم أو أسبوع أو شهر.' } },
  { id: 'ordersChart', on: true, section: 'overview', data: 'analytics', en: 'Orders chart', ar: 'مخطط الطلبات', desc: { en: 'Orders placed and delivered.', ar: 'الطلبات المسجّلة والمسلّمة.' } },
  { id: 'productProfit', on: false, section: 'products', data: 'analytics', en: 'Profit per product', ar: 'الربح لكل منتج', desc: { en: 'Delivered in the range, per product.', ar: 'المسلّم في الفترة لكل منتج.' } },
  { id: 'revenueSplit', on: false, section: 'products', data: 'analytics', en: 'Where your revenue goes', ar: 'أين تذهب إيراداتك', desc: { en: 'Base cost, ads, shipping and profit.', ar: 'التكلفة الأساسية والإعلانات والشحن والربح.' } },
  { id: 'fixedPeriods', on: false, section: 'periods', data: 'analytics', en: 'Today, this week, this month', ar: 'اليوم وهذا الأسبوع وهذا الشهر', desc: { en: 'Profit of fixed periods and orders in progress.', ar: 'ربح الفترات الثابتة والطلبات قيد التنفيذ.' } },
  { id: 'howProfit', on: false, section: 'periods', en: 'How profit is calculated', ar: 'كيف يُحسب الربح', desc: { en: 'The rules behind every number.', ar: 'القواعد وراء كل رقم.' } },
  { id: 'moreCharts', on: false, section: 'sales', en: 'More charts', ar: 'مخططات أخرى', desc: { en: 'Status, funnel, waterfall, campaigns, ROAS, hours, zones, visitors.', ar: 'الحالات، القمع، الشلال، الحملات، العائد، الساعات، المناطق، الزوار.' } },
  { id: 'batchProfit', on: false, section: 'products', en: 'Batch profit (all time)', ar: 'ربح الدفعة (كل الوقت)', desc: { en: 'Full cost and profit of each product batch.', ar: 'التكلفة الكاملة وربح كل دفعة منتج.' } },
  { id: 'breakEven', on: false, section: 'products', en: 'Batches to break even', ar: 'دفعات لم تسترد تكلفتها', desc: { en: 'Products still to sell to cover their cost, closest first.', ar: 'منتجات يجب بيعها لتغطية تكلفتها، الأقرب أولاً.' } },
  // Round 18: the Product scorecard counts (to stop / restock / scale / still testing); each line opens the scorecard filtered
  { id: 'nextActions', on: false, section: 'products', en: 'Next actions', ar: 'الخطوات التالية', desc: { en: 'Products to stop, restock, scale or keep testing (Product scorecard).', ar: 'منتجات لإيقافها أو إعادة تخزينها أو توسيعها أو متابعة اختبارها (تقييم المنتجات).' } },
  { id: 'recentOrders', on: false, section: 'lists', en: 'Recent orders', ar: 'أحدث الطلبات', desc: { en: 'The last 5 orders.', ar: 'آخر 5 طلبات.' } },
  { id: 'lowStock', on: false, section: 'lists', en: 'Low stock', ar: 'مخزون منخفض', desc: { en: 'Products running out.', ar: 'منتجات على وشك النفاد.' } },
]
const BY_ID = new Map(WIDGETS.map((w) => [w.id, w]))
export const widgetOf = (id) => BY_ID.get(id)

// ---- the store (one per tab) ----
const LS = 'nx_widgets'
const read = () => { try { const v = JSON.parse(localStorage.getItem(LS) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null } catch { return null } }
// local: this device has a copy of the choice. Without one (first visit here) the widgets that load data wait for the
// server's answer, so a widget the admin switched off never loads anything, not even for a moment.
const first = read()
let state = { overrides: clean(first || {}), local: first !== null, loaded: false, saving: false, error: '', goalSet: null }
const subs = new Set()
const emit = () => { for (const f of subs) f() }
const subscribe = (f) => { subs.add(f); return () => subs.delete(f) }
const snapshot = () => state
function clean(o) {
  const out = {}
  for (const [k, v] of Object.entries(o || {})) {
    const w = BY_ID.get(k)
    if (w && !w.locked && typeof v === 'boolean' && v !== w.on) out[k] = v
    else if (w && w.locked === 'goal' && v === false) out[k] = false // the Goal card: off only when no goal is set (checked when shown)
  }
  return out
}
function set(patch) { state = { ...state, ...patch }; emit() }

let loading = null
export function loadWidgetPrefs(force = false) {
  if (loading && !force) return loading
  loading = api('/auth/prefs')
    .then((p) => {
      const o = clean(p?.widgets)
      try { localStorage.setItem(LS, JSON.stringify(o)) } catch { /* private mode */ }
      set({ overrides: o, loaded: true, error: '' })
    })
    .catch(() => { loading = null; set({ loaded: true }) }) // offline / older server: the local copy or the defaults
  return loading
}

// saved after every change (the last one wins); the page already shows the new choice
let saveTimer = 0
function save() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    set({ saving: true })
    api('/auth/prefs', { method: 'PUT', body: { widgets: state.overrides } })
      .then(() => set({ saving: false, error: '' }))
      .catch((e) => set({ saving: false, error: e.message || 'Could not save' }))
  }, 400)
}
function apply(o) {
  state = { ...state, overrides: o }
  try { localStorage.setItem(LS, JSON.stringify(o)) } catch { /* private mode */ }
  emit()
  save()
}

// is the widget on the Dashboard?
export function isOn(id, s = state) {
  const w = BY_ID.get(id)
  if (!w) return false
  if (w.locked === true) return true
  // the Goal card: hidden only when it was switched off AND no goal is set (a goal set later shows it again)
  if (w.locked === 'goal') return s.overrides.goal === false ? s.goalSet === true : true
  return id in s.overrides ? s.overrides[id] : w.on
}
// can the admin switch it off? (locked ones never; the Goal card only while no goal is set)
export function canToggle(id, s = state) {
  const w = BY_ID.get(id)
  if (!w) return false
  if (w.locked === true) return false
  if (w.locked === 'goal') return s.goalSet === false
  return true
}
export function setWidget(id, on) {
  if (!canToggle(id)) return
  const w = BY_ID.get(id)
  const o = { ...state.overrides }
  if (on === w.on) delete o[id]
  else o[id] = on
  apply(o)
}
export function resetWidgets() { apply({}) }
// the Goal card says whether a goal is set (month or year); when the card is hidden, the Dashboard asks once
let goalAsk = null
export function checkGoalSet() {
  goalAsk ||= api('/goals').then((x) => setGoalSet(!!(x?.month?.goal || x?.year?.goal))).catch(() => { goalAsk = null })
  return goalAsk
}
export function setGoalSet(v) { if (state.goalSet !== v) set({ goalSet: v }) }

export function useWidgets() {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot)
  return {
    ...s,
    isOn: (id) => isOn(id, s),
    canToggle: (id) => canToggle(id, s),
  }
}
