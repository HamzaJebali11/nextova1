import { AnimatePresence, motion } from 'framer-motion'
import BestSellerCard from './BestSellerCard'
import ConversionCard from './ConversionCard'
import ChartsPanel from './ChartsPanel'
import BatchSection from './BatchSection'
import BreakEvenWidget from './BreakEvenWidget'
import YearGoalCard from './YearGoalCard'
import NextActionsWidget from './NextActionsWidget'
import {
  FixedPeriods, HowProfit, KpiRow, LowStock, OrdersChart, ProductProfit, RecentOrders, RevenueChart, RevenueSplit,
} from './OverviewWidgets'
import { T } from '../lib/motion'

// ONE renderer for the Dashboard and the Analytics page (Round 16). ctx = { r: the date range, o: useOverview(...) }.
// half = takes one column of two on a wide screen; the others take the whole row.
const HALF = new Set(['revenueChart', 'ordersChart', 'productProfit', 'revenueSplit', 'recentOrders', 'lowStock', 'nextActions'])

export function Widget({ id, ctx: { r, o } }) {
  switch (id) {
    case 'goal': return <YearGoalCard />
    case 'bestSeller': return <BestSellerCard range={r} />
    case 'conversion': return <ConversionCard r={r} />
    case 'kpis': return <KpiRow o={o} query={o.data?.forQuery || r.query} /> // the range of the number shown
    case 'revenueChart': return <RevenueChart o={o} />
    case 'ordersChart': return <OrdersChart o={o} />
    case 'productProfit': return <ProductProfit o={o} />
    case 'revenueSplit': return <RevenueSplit o={o} />
    case 'fixedPeriods': return <FixedPeriods o={o} />
    case 'howProfit': return <HowProfit />
    case 'moreCharts': return <ChartsPanel range={r} />
    case 'batchProfit': return <BatchSection />
    case 'breakEven': return <BreakEvenWidget />
    case 'nextActions': return <NextActionsWidget />
    case 'recentOrders': return <RecentOrders />
    case 'lowStock': return <LowStock />
    default: return null
  }
}

// the widgets of a list, in order, in a two-column grid on wide screens; a widget switched on / off fades and
// slides in / out while the others move to their new place (transform only)
export function WidgetGrid({ ids, ctx, extra }) {
  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2" data-widget-grid>
      <AnimatePresence initial={false}>
        {ids.map((id) => (
          <motion.div key={id} layout="position" transition={T.panel}
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: T.content }}
            className={`min-w-0 ${HALF.has(id) ? '' : 'xl:col-span-2'}`} data-widget={id}>
            {extra ? extra(id) : null}
            <Widget id={id} ctx={ctx} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
