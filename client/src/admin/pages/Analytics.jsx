import { useEffect } from 'react'
import { LiveChip } from '../components/LiveNow'
import { RangeHeader } from '../components/DateRange'
import { MissingCost } from '../components/OverviewWidgets'
import { WidgetGrid } from '../components/DashboardWidgets'
import { WidgetPin } from '../components/CustomizeDashboard'
import { useDateRange } from '../useDateRange'
import { useOverview } from '../lib/useOverview'
import { SECTIONS, WIDGETS, loadWidgetPrefs } from '../lib/widgets'
import { useAdminLang } from '../lib/adminLang'

// ANALYTICS (Round 16): EVERY Dashboard widget, also the ones moved off the Dashboard, in sections with a title. Same
// boxes, same data, the same shared date range. Each widget has a "Show on Dashboard" pin (the same choice as
// Customize dashboard). The greeting, the Weekly routine and Today stay on the Dashboard only (they are not analytics).
const BASIS = 'revenue and profit by delivery date, orders by order date'
const NOTE = 'Revenue, profit, delivered and the best seller count an order on the day it was DELIVERED. "Orders placed" counts it on the day it was PLACED. General ad spend is spread over the days of its entry.'

export default function Analytics() {
  const lang = useAdminLang()
  const r = useDateRange('analytics', { defaultPreset: 'last30' })
  const o = useOverview(r, true)
  useEffect(() => { loadWidgetPrefs() }, [])
  const title = lang === 'ar' ? 'التحليلات' : 'Analytics'
  const sub = lang === 'ar' ? 'كل المخططات والبطاقات. الدبوس يختار ما يظهر في لوحة التحكم.' : 'Every chart and card. The pin chooses what the Dashboard shows.'
  return (
    <div className="space-y-6" data-analytics-page>
      <RangeHeader title={<>{title} <LiveChip /></>} subtitle={sub} r={r} basis={BASIS} note={NOTE} />
      <MissingCost o={o} />
      {SECTIONS.map(([key, name]) => {
        const ids = WIDGETS.filter((w) => w.section === key).map((w) => w.id)
        if (!ids.length) return null
        return (
          <section key={key} className="min-w-0 space-y-3" aria-labelledby={`nx-an-${key}`} data-analytics-section={key}>
            <h2 id={`nx-an-${key}`} className="text-sm font-bold uppercase tracking-wide text-gray-500">{name[lang] || name.en}</h2>
            <WidgetGrid ids={ids} ctx={{ r, o }} extra={(id) => <div className="mb-1 flex justify-end"><WidgetPin id={id} /></div>} />
          </section>
        )
      })}
    </div>
  )
}
