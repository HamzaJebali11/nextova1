import { createElement } from 'react'

// ONE CHART STYLE for the whole admin (Dashboard, Reports, Business health, Insights...).
// Blues for data (#2563EB and lighter / darker), neutral greys for the frame, red ONLY for losses and failures,
// mint (#10B981) only for good news (goal reached, best / growth). Colours follow the entity (revenue is always #2563EB).
// Box style B2: light bars #BFD3FB with the important bar #2563EB, grid lines #EEF2FA, dashed lines for goals.
export const C = {
  revenue: '#2563EB',
  profit: '#1E3A8A', // dashed line
  orders: '#BFD3FB',
  visitors: '#BFDBFE',
  placed: '#BFD3FB',
  delivered: '#2563EB',
  cogs: '#1E3A8A',
  adCost: '#2563EB',
  shipping: '#60A5FA',
  ads: '#BFDBFE',
  profitBar: '#2563EB',
  loss: '#DC2626',
  success: '#10B981', // mint: good news only
  successText: '#047857',
  grid: '#EEF2FA',
  bar: '#BFD3FB', // the other bars (light blue); the important / selected bar is #2563EB
  // the comparison period (Compare on): the same blues, lighter, always dashed / thin
  prevRevenue: '#93C5FD',
  prevProfit: '#A5B4FC',
  prevBar: '#CBD5E1',
  axis: '#6B6864',
}
// orders by status (donut): blues by how far the order went, grey / red for the ones that stopped
export const STATUS_COLORS = {
  new: '#BFDBFE', on_hold: '#D6D3D1', confirmed: '#93C5FD', processing: '#60A5FA', out_for_delivery: '#3B82F6',
  delivered: '#1E3A8A', cancelled: '#A8A29E', returned: '#DC2626',
}
export const axisProps = { tick: { fontSize: 11, fill: C.axis }, tickLine: false, axisLine: { stroke: C.grid } }
export const activeDot = (color) => ({ r: 5, fill: color, stroke: '#FFFFFF', strokeWidth: 2 })
// the LAST point of a line: a small dot that pops once when the line has drawn itself (index.css .nx-last-dot)
export const lastDot = (n, color) => function LastDot(p) {
  if (p.index !== n - 1 || p.cy == null || p.cx == null) return null
  return createElement('circle', { key: 'last', className: 'nx-last-dot', cx: p.cx, cy: p.cy, r: 4, fill: '#FFFFFF', stroke: color, strokeWidth: 2, 'data-last-dot': true })
}
// axis numbers: 1.2k, never long decimals
export const compact = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : Math.round(v * 10) / 10)
export const pctChange = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null)
// "8 Dec 2026" for tooltips (day keys are Qatar days)
export const dayLabel = (key, opts = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' })
