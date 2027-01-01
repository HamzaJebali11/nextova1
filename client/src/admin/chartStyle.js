import { createElement } from 'react'

// ONE CHART STYLE for the whole admin (Dashboard, Reports, Business health, Insights...).
// Blues for data (#2563EB and lighter / darker), neutral greys for the frame, red ONLY for losses and failures,
// mint (#10B981) only for good news (goal reached, best / growth). Colours follow the entity (revenue is always #2563EB).
// Box style B2: light bars #BFD3FB with the important bar #2563EB, grid lines #EEF2FA, dashed lines for goals.
export const C = {
  revenue: 'var(--a-chart-blue)',
  profit: 'var(--a-chart-navy)', // dashed line
  orders: 'var(--a-bar)',
  visitors: 'var(--a-chart-pale)',
  placed: 'var(--a-bar)',
  delivered: 'var(--a-chart-blue)',
  cogs: 'var(--a-chart-navy)',
  adCost: 'var(--a-chart-blue)',
  shipping: 'var(--a-chart-sky)',
  ads: 'var(--a-chart-pale)',
  profitBar: 'var(--a-chart-blue)',
  loss: 'var(--a-chart-red)',
  success: 'var(--a-mint)', // mint: good news only
  successText: 'var(--a-mint-text)',
  grid: 'var(--a-grid)',
  bar: 'var(--a-bar)', // the other bars (light blue); the important / selected bar is #2563EB
  // the comparison period (Compare on): the same blues, lighter, always dashed / thin
  prevRevenue: 'var(--a-chart-prev)',
  prevProfit: 'var(--a-prev)',
  prevBar: 'var(--a-line-slate)',
  axis: 'var(--a-axis)',
}
// orders by status (donut): blues by how far the order went, grey / red for the ones that stopped
export const STATUS_COLORS = {
  new: 'var(--a-chart-pale)', on_hold: 'var(--a-line-strong)', confirmed: 'var(--a-chart-prev)', processing: 'var(--a-chart-sky)', out_for_delivery: 'var(--a-chart-mid)',
  delivered: 'var(--a-chart-navy)', cancelled: 'var(--a-faint)', returned: 'var(--a-chart-red)',
}
export const axisProps = { tick: { fontSize: 11, fill: C.axis }, tickLine: false, axisLine: { stroke: C.grid } }
export const activeDot = (color) => ({ r: 5, fill: color, stroke: 'var(--a-card)', strokeWidth: 2 })
// the LAST point of a line: a small dot that pops once when the line has drawn itself (index.css .nx-last-dot)
export const lastDot = (n, color) => function LastDot(p) {
  if (p.index !== n - 1 || p.cy == null || p.cx == null) return null
  return createElement('circle', { key: 'last', className: 'nx-last-dot', cx: p.cx, cy: p.cy, r: 4, fill: 'var(--a-card)', stroke: color, strokeWidth: 2, 'data-last-dot': true })
}
// axis numbers: 1.2k, never long decimals
export const compact = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : Math.round(v * 10) / 10)
export const pctChange = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null)
// "8 Dec 2026" for tooltips (day keys are Qatar days)
export const dayLabel = (key, opts = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' })
