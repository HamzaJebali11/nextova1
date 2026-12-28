import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Settings2 } from 'lucide-react'
import { api } from '../../lib/api'
import { LiveChip } from '../components/LiveNow'
import TodayPanel from '../components/TodayPanel'
import { RangeHeader } from '../components/DateRange'
import { useDateRange } from '../useDateRange'
import Greeting from '../components/Greeting'
import WeeklyTestsCard from '../components/WeeklyTestsCard'
import ProductForm from '../components/ProductForm'
import CustomizeDashboard from '../components/CustomizeDashboard'
import { MissingCost } from '../components/OverviewWidgets'
import { useOverview } from '../lib/useOverview'
import { Widget, WidgetGrid } from '../components/DashboardWidgets'
import { testsChanged } from '../lib/testWeek'
import { T } from '../lib/motion'
import { WIDGETS, checkGoalSet, loadWidgetPrefs, useWidgets, widgetOf } from '../lib/widgets'
import { useAdminLang } from '../lib/adminLang'

// one chart style for the admin: chartStyle.js + components/ChartKit.jsx
// Part 1: ONE date range for the whole page (components/DateRange.jsx): KPI cards, charts, best seller and More charts.
// The old Day / Week / Month buttons are the quick presets Today / This week / This month (Day = the default, as before).
// Revenue and profit by DELIVERY date, orders placed by ORDER date. The Today panel always shows today.
// Round 16: the Dashboard shows only the widgets that are switched on (lib/widgets.js; default: the top ones), in the
// default order; everything is on the Analytics page. A widget that is off is not rendered, so it loads nothing.
const BASIS = 'revenue and profit by delivery date, orders by order date'
const NOTE = 'Revenue, profit, delivered and the best seller count an order on the day it was DELIVERED. "Orders placed" counts it on the day it was PLACED. General ad spend is spread over the days of its entry.'
// the widgets that use the date range (the range control shows only when one of them is on)
const RANGED = new Set(['bestSeller', 'conversion', 'kpis', 'revenueChart', 'ordersChart', 'productProfit', 'revenueSplit', 'moreCharts'])
const TOP = new Set(['greeting', 'routine', 'today', 'goal'])

// ---------------- page ----------------

export default function Dashboard() {
  const r = useDateRange('dashboard', { defaultPreset: 'today' })
  // "Add new product" (weekly card, or ?newTest=1 from the "Tests" pill): the product form opens here with
  // "New test product" ON and "Hidden (ads only)"; after saving you are back on the Dashboard with the slot filled
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const [cats, setCats] = useState(null)
  // ?edit=<id>&focus=visibility (a draft row's "Set visibility"): the same form, for that product, on the Visibility box
  const editId = /^[a-f0-9]{24}$/i.test(params.get('edit') || '') ? params.get('edit') : ''
  const [editing, setEditing] = useState(null) // { id, product } once loaded
  const [editError, setEditError] = useState(null) // { id, message }
  const formOpen = adding || params.get('newTest') === '1' || !!editId
  const closeForm = () => {
    setAdding(false)
    setEditing(null)
    if (params.has('newTest') || params.has('edit') || params.has('focus')) {
      const next = new URLSearchParams(params)
      next.delete('newTest')
      next.delete('edit')
      next.delete('focus')
      setParams(next, { replace: true })
    }
  }
  useEffect(() => {
    if (!editId) return undefined
    let off = false
    api(`/products/admin/${editId}`)
      .then((p) => { if (!off) setEditing({ id: editId, product: p }) })
      .catch((e) => { if (!off) setEditError({ id: editId, message: e.message || 'Could not open the product' }) })
    return () => { off = true }
  }, [editId])
  const editReady = !!editId && editing?.id === editId
  useEffect(() => {
    if (!formOpen || cats) return
    api('/categories/admin/all').then(setCats).catch(() => setCats([]))
  }, [formOpen, cats])

  // the widgets on the Dashboard (this admin's choice, saved on the server)
  const lang = useAdminLang()
  const w = useWidgets()
  const [customize, setCustomize] = useState(false)
  useEffect(() => { loadWidgetPrefs() }, [])
  const goalOff = w.overrides.goal === false
  useEffect(() => { if (goalOff && w.goalSet === null) checkGoalSet() }, [goalOff, w.goalSet])
  const shown = WIDGETS.map((x) => x.id).filter((id) => w.isOn(id))
  // no copy of the choice on this device yet: the widgets wait for the server's answer (a switched-off one never loads)
  const rest = w.local || w.loaded ? shown.filter((id) => !TOP.has(id)) : []
  // /analytics is loaded only when a widget that needs it is on
  const o = useOverview(r, (w.local || w.loaded) && rest.some((id) => widgetOf(id).data === 'analytics'))
  const ranged = rest.some((id) => RANGED.has(id))

  return (
    <div className="space-y-4">
      {/* the order (Part 3): greeting, the Weekly routine bar (closed by default), Today, the Goal card, then the rest */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><Greeting /></div>
        <button type="button" onClick={() => setCustomize(true)} aria-haspopup="dialog" aria-expanded={customize}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-[#E7EAF3] bg-white px-3 text-sm font-semibold text-ink shadow-sm hover:bg-[#F1F4FA]" data-customize-open>
          <Settings2 size={17} aria-hidden="true" />
          <span className="max-sm:sr-only">{lang === 'ar' ? 'تخصيص لوحة التحكم' : 'Customize dashboard'}</span>
        </button>
      </div>
      <WeeklyTestsCard onAddNew={() => setAdding(true)} />
      {/* what needs you today (Task 6a): visible without scrolling */}
      <TodayPanel />
      {/* monthly and yearly goal (Part 2); it can be hidden only when no goal is set */}
      <AnimatePresence initial={false}>
        {w.isOn('goal') && (
          <motion.div key="goal" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: T.content }} transition={T.panel} data-widget="goal">
            <Widget id="goal" ctx={{ r, o }} />
          </motion.div>
        )}
      </AnimatePresence>

      {ranged && <RangeHeader title={<>Dashboard <LiveChip /></>} subtitle="Revenue, profit and orders." r={r} basis={BASIS} note={NOTE} />}
      {editId && editError?.id === editId && <p className="nx-card px-4 py-3 text-sm text-[#57534E]" role="status">{editError.message}</p>}
      {/* drawn in document.body: inside this page's space-y list the full-screen backdrop got a 24px bottom margin */}
      {createPortal(<AnimatePresence>
        {formOpen && cats && !editId && (
          <ProductForm key="new-test" product={null} categories={cats}
            onClose={closeForm}
            onSaved={() => { closeForm(); testsChanged() }} />
        )}
        {cats && editReady && (
          <ProductForm key={`edit-${editId}`} product={editing.product} categories={cats} focus={params.get('focus') === 'visibility' ? 'visibility' : ''}
            onClose={closeForm}
            onSaved={() => { closeForm(); testsChanged() }} />
        )}
      </AnimatePresence>, document.body)}

      <MissingCost o={o} />
      <WidgetGrid ids={rest} ctx={{ r, o }} />
      <CustomizeDashboard open={customize} onClose={() => setCustomize(false)} />
    </div>
  )
}
